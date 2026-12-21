mod win_grid;
mod stress_test_lab;

use std::sync::Mutex;

static LAST_APP_URL: Mutex<Option<String>> = Mutex::new(None);

#[cfg(desktop)]
use tauri::{menu::{Menu, MenuItem}, tray::{TrayIconBuilder, TrayIconEvent}};

#[tauri::command]
fn calculate_secure_loyalty(amount: f64) -> u32 {
    // Mission-critical secure business logic: 1 point per 1000 of currency
    (amount / 1000.0).floor() as u32
}

#[tauri::command]
fn calculate_royalty(total_sales: f64, rate: f64) -> f64 {
    // Secure royalty calculation to prevent tampering
    total_sales * rate
}

#[tauri::command]
fn validate_subscription(access_level: String, trial_expires_at: i64) -> bool {
    if access_level == "lifetime" {
        return true;
    }
    
    let now = match std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH) {
        Ok(d) => d.as_secs() as i64,
        Err(_) => 0,
    };
        
    trial_expires_at > now
}

/// The Microsoft Store package for the same product. It is a separate install
/// identity from this NSIS/standalone build, so the Store copy never receives
/// updates from the GitHub release feed and both end up side by side.
const STORE_PACKAGE_NAME: &str = "Zeneva.ZenevaPOSInventoryApp";

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct StoreAppInfo {
    package_full_name: String,
    version: String,
}

#[cfg(target_os = "windows")]
fn run_powershell(script: &str) -> Result<String, String> {
    use std::os::windows::process::CommandExt;

    // Without CREATE_NO_WINDOW every check flashes a console window over the app.
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let output = std::process::Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            script,
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("Could not start PowerShell: {e}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let detail = if stderr.is_empty() { stdout } else { stderr };
        return Err(if detail.is_empty() {
            "PowerShell failed".to_string()
        } else {
            detail
        });
    }
    Ok(stdout)
}

/// Reports the Store copy only when it exists for the current user. A missing
/// package and a PowerShell failure both return `None`: this is a convenience
/// check, never a reason to block startup.
///
/// Async on purpose: a synchronous command runs on the main thread, and
/// `Get-AppxPackage` takes seconds on a busy machine, freezing the window on
/// every launch.
#[tauri::command]
async fn store_app_status(app: tauri::AppHandle) -> Option<StoreAppInfo> {
    if !stress_test_lab::production_install_actions_allowed(&app.config().identifier) {
        return None;
    }
    tauri::async_runtime::spawn_blocking(store_app_status_blocking)
        .await
        .ok()
        .flatten()
}

fn store_app_status_blocking() -> Option<StoreAppInfo> {
    #[cfg(target_os = "windows")]
    {
        let script = format!(
            "[Console]::OutputEncoding=[Text.Encoding]::UTF8; \
             $p = Get-AppxPackage -Name '{STORE_PACKAGE_NAME}' | Select-Object -First 1; \
             if ($p) {{ $p.PackageFullName + '|' + $p.Version.ToString() }}"
        );
        let out = run_powershell(&script).ok()?;
        if out.is_empty() {
            return None;
        }
        let mut parts = out.splitn(2, '|');
        let package_full_name = parts.next()?.trim().to_string();
        let version = parts.next().unwrap_or("").trim().to_string();
        return Some(StoreAppInfo {
            package_full_name,
            version,
        });
    }

    #[cfg(not(target_os = "windows"))]
    {
        None
    }
}

/// Removes the Store copy for the current user. The package name comes from the
/// webview, so it is restricted to the exact package we report and to
/// characters that are inert inside a single-quoted PowerShell string.
///
/// The Store copy keeps its own offline queue inside the MSIX container. Before
/// uninstalling we copy the SQLite mirror, IndexedDB and localStorage into
/// `%APPDATA%\com.zeneva.app\store-backup\<package family>`, so a sale that
/// never reached Firestore can still be recovered. The copy is best-effort: it
/// must never block the removal the user asked for.
#[tauri::command]
async fn remove_store_app(app: tauri::AppHandle, package_full_name: String) -> Result<(), String> {
    if !stress_test_lab::production_install_actions_allowed(&app.config().identifier) {
        return Err("Production install actions are disabled for this native identity.".into());
    }
    tauri::async_runtime::spawn_blocking(move || remove_store_app_blocking(package_full_name))
        .await
        .unwrap_or_else(|e| Err(format!("Removal task failed: {e}")))
}

fn remove_store_app_blocking(package_full_name: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let is_expected_package = package_full_name
            .starts_with(&format!("{STORE_PACKAGE_NAME}_"))
            && package_full_name
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));

        if !is_expected_package {
            return Err("Unexpected package name.".to_string());
        }

        let script = format!(
            "[Console]::OutputEncoding=[Text.Encoding]::UTF8; \
             try {{ \
               $p = Get-AppxPackage -Name '{STORE_PACKAGE_NAME}' | \
                    Where-Object {{ $_.PackageFullName -eq '{package_full_name}' }} | \
                    Select-Object -First 1; \
               if (-not $p) {{ exit 0 }}; \
               $root = Join-Path $env:LOCALAPPDATA ('Packages\\' + $p.PackageFamilyName); \
               $backup = Join-Path $env:APPDATA ('com.zeneva.app\\store-backup\\' + $p.PackageFamilyName); \
               $items = @( \
                 (Join-Path $root 'LocalCache\\Local\\com.zeneva.app\\EBWebView\\Default\\IndexedDB'), \
                 (Join-Path $root 'LocalCache\\Local\\com.zeneva.app\\EBWebView\\Default\\Local Storage'), \
                 (Join-Path $root 'LocalCache\\Roaming\\com.zeneva.app\\zeneva.db') \
               ); \
               foreach ($item in $items) {{ \
                 if (Test-Path $item) {{ \
                   New-Item -ItemType Directory -Force -Path $backup | Out-Null; \
                   Copy-Item $item -Destination $backup -Recurse -Force -ErrorAction SilentlyContinue; \
                 }} \
               }}; \
               Remove-AppxPackage -Package $p.PackageFullName -ErrorAction Stop; \
               exit 0 \
             }} catch {{ Write-Output $_.Exception.Message; exit 1 }}"
        );

        run_powershell(&script).map(|_| ())
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = package_full_name;
        Err("Only supported on Windows.".to_string())
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct StandaloneInstall {
    path: String,
    version: String,
}

/// Finds the auto-updating NSIS install of this same product. The Store package
/// uses it to hand the user over instead of letting them keep working in a
/// copy that only Microsoft can update.
///
/// Async for the same reason as `store_app_status`: this shells out to
/// PowerShell and must never run on the main thread.
#[tauri::command]
async fn standalone_install_status(app: tauri::AppHandle) -> Option<StandaloneInstall> {
    if !stress_test_lab::production_install_actions_allowed(&app.config().identifier) {
        return None;
    }
    tauri::async_runtime::spawn_blocking(standalone_install_status_blocking)
        .await
        .ok()
        .flatten()
}

fn standalone_install_status_blocking() -> Option<StandaloneInstall> {
    #[cfg(target_os = "windows")]
    {
        let script = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; \
             $entry = Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue | \
                 Where-Object { $_.DisplayName -eq 'zeneva' -and $_.InstallLocation } | \
                 Select-Object -First 1; \
             if ($entry) { \
                 $exe = Join-Path $entry.InstallLocation.Trim('\"') 'app.exe'; \
                 if (Test-Path $exe) { $exe + '|' + $entry.DisplayVersion } \
             }";
        let out = run_powershell(script).ok()?;
        if out.is_empty() {
            return None;
        }
        let mut parts = out.splitn(2, '|');
        let path = parts.next()?.trim().to_string();
        let version = parts.next().unwrap_or("").trim().to_string();
        return Some(StandaloneInstall { path, version });
    }

    #[cfg(not(target_os = "windows"))]
    {
        None
    }
}

/// Starts the standalone install. The Store webview exits itself once the child
/// process is up, so the two copies never run side by side.
#[tauri::command]
fn launch_standalone_app(app: tauri::AppHandle, path: String) -> Result<(), String> {
    if !stress_test_lab::production_install_actions_allowed(&app.config().identifier) {
        return Err("Production install actions are disabled for this native identity.".into());
    }
    #[cfg(target_os = "windows")]
    {
        let local_app_data =
            std::env::var("LOCALAPPDATA").map_err(|_| "LOCALAPPDATA is not set.".to_string())?;
        let expected_dir = std::path::Path::new(&local_app_data).join("zeneva");
        let exe = std::path::PathBuf::from(&path);

        let is_expected_exe = exe
            .file_name()
            .map(|name| name.to_string_lossy().eq_ignore_ascii_case("app.exe"))
            .unwrap_or(false);
        let in_expected_dir = exe
            .parent()
            .map(|parent| {
                parent
                    .to_string_lossy()
                    .eq_ignore_ascii_case(&expected_dir.to_string_lossy())
            })
            .unwrap_or(false);

        if !is_expected_exe || !in_expected_dir || !exe.is_file() {
            return Err("Unexpected Zeneva install path.".to_string());
        }

        std::process::Command::new(&exe)
            .spawn()
            .map_err(|e| format!("Could not start Zeneva: {e}"))?;
        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = path;
        Err("Only supported on Windows.".to_string())
    }
}

/// Opens the Microsoft Store "Downloads & Updates" (Library) page directly so
/// Store users can hit "Get updates" without getting stuck on the cached
/// product listing page (which often displays "Open" for hours after Partner
/// Center publishes a new build).
///
/// The URI is hardcoded (no caller input) because `shell:default` only scopes
/// `http(s):` URLs.
#[tauri::command]
fn open_microsoft_store_updates() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("cmd")
            .args(["/C", "start", "", "ms-windows-store://downloadsandupdates"])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Could not open Microsoft Store updates: {e}"))?;
        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    {
        Err("Only supported on Windows.".to_string())
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DisplayMonitorInfo {
    index: usize,
    name: String,
    width: u32,
    height: u32,
    x: i32,
    y: i32,
    scale_factor: f64,
    is_primary: bool,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct CustomerDisplayStatus {
    open: bool,
    monitor_count: usize,
}

const CUSTOMER_DISPLAY_LABEL: &str = "customer-display";

/// Enumerates connected physical displays on Desktop so dual-screen POS terminals
/// can target the customer-facing rear display automatically or manually.
#[tauri::command]
fn list_display_monitors(app: tauri::AppHandle) -> Vec<DisplayMonitorInfo> {
    #[cfg(desktop)]
    {
        let primary = app.primary_monitor().ok().flatten();
        let primary_pos = primary.as_ref().map(|m| (m.position().x, m.position().y));
        let primary_size = primary.as_ref().map(|m| (m.size().width, m.size().height));

        let monitors = app.available_monitors().unwrap_or_default();
        monitors
            .into_iter()
            .enumerate()
            .map(|(index, m)| {
                let pos = m.position();
                let size = m.size();
                let is_primary = primary_pos == Some((pos.x, pos.y))
                    && primary_size == Some((size.width, size.height));
                let raw_name = m
                    .name()
                    .map(|n| n.to_string())
                    .filter(|n| !n.trim().is_empty())
                    .unwrap_or_else(|| {
                        if is_primary {
                            "Primary Display".to_string()
                        } else {
                            format!("Secondary Display {}", index + 1)
                        }
                    });
                DisplayMonitorInfo {
                    index,
                    name: raw_name,
                    width: size.width,
                    height: size.height,
                    x: pos.x,
                    y: pos.y,
                    scale_factor: m.scale_factor(),
                    is_primary,
                }
            })
            .collect()
    }

    #[cfg(not(desktop))]
    {
        let _ = app;
        Vec::new()
    }
}

/// Opens (or repositions) the dedicated Customer-Facing Display webview window.
/// When a secondary monitor is present (typical dual-screen supermarket terminal),
/// it snaps directly onto that screen without stealing barcode-scanner focus from
/// the cashier's main window.
#[tauri::command]
async fn open_customer_display_window(
    app: tauri::AppHandle,
    monitor_index: Option<usize>,
    fullscreen: Option<bool>,
) -> Result<(), String> {
    #[cfg(desktop)]
    {
        use tauri::{Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};

        let monitors = app.available_monitors().unwrap_or_default();
        let primary = app.primary_monitor().ok().flatten();
        let primary_pos = primary.as_ref().map(|m| (m.position().x, m.position().y));

        // Auto-select the first secondary monitor if none specified; fall back to primary.
        let target_monitor = match monitor_index {
            Some(idx) => monitors.get(idx).cloned(),
            None => monitors
                .iter()
                .find(|m| primary_pos != Some((m.position().x, m.position().y)))
                .cloned()
                .or_else(|| monitors.first().cloned()),
        };

        let is_secondary = target_monitor
            .as_ref()
            .map(|m| primary_pos != Some((m.position().x, m.position().y)))
            .unwrap_or(false);

        // Only auto-fullscreen when placed on a secondary monitor OR when the user explicitly
        // picked a monitor with fullscreen=true; on a single-screen laptop, keep it windowed
        // so the cashier isn't trapped behind the preview.
        let want_fullscreen = fullscreen.unwrap_or(true) && (is_secondary || monitors.len() > 1);

        if let Some(existing) = app.get_webview_window(CUSTOMER_DISPLAY_LABEL) {
            let _ = existing.set_fullscreen(false);
            if let Some(m) = target_monitor.as_ref() {
                let pos = m.position();
                let size = m.size();
                if want_fullscreen {
                    let _ = existing.set_decorations(false);
                    let _ = existing.set_position(PhysicalPosition::new(pos.x, pos.y));
                    let _ = existing.set_size(PhysicalSize::new(size.width, size.height));
                    let _ = existing.set_fullscreen(true);
                } else {
                    let _ = existing.set_decorations(true);
                    let _ = existing.set_position(PhysicalPosition::new(pos.x + 60, pos.y + 40));
                }
            }
            let _ = existing.unminimize();
            let _ = existing.show();
            // Keep barcode-scanner focus on the cashier main window!
            if let Some(main_win) = app.get_webview_window("main") {
                let _ = main_win.set_focus();
            }
            return Ok(());
        }

        let mut builder = WebviewWindowBuilder::new(
            &app,
            CUSTOMER_DISPLAY_LABEL,
            WebviewUrl::App("customer-display".into()),
        )
        .title("Zeneva Customer Display")
        .resizable(true)
        .focused(false)
        .decorations(!want_fullscreen)
        .visible(false);

        if let Some(m) = target_monitor.as_ref() {
            let scale = m.scale_factor().max(1.0);
            let logical_w = (m.size().width as f64) / scale;
            let logical_h = (m.size().height as f64) / scale;
            if want_fullscreen {
                builder = builder.inner_size(logical_w, logical_h);
            } else {
                builder = builder.inner_size(logical_w.min(1120.0).max(760.0), logical_h.min(720.0).max(520.0));
            }
        } else {
            builder = builder.inner_size(1100.0, 680.0);
        }

        let win = builder
            .build()
            .map_err(|e| format!("Failed to create Customer Display window: {e}"))?;

        if let Some(m) = target_monitor.as_ref() {
            let pos = m.position();
            let size = m.size();
            if want_fullscreen {
                let _ = win.set_position(PhysicalPosition::new(pos.x, pos.y));
                let _ = win.set_size(PhysicalSize::new(size.width, size.height));
                let _ = win.set_fullscreen(true);
            } else {
                let _ = win.set_position(PhysicalPosition::new(pos.x + 60, pos.y + 40));
            }
        }

        let _ = win.show();
        if let Some(main_win) = app.get_webview_window("main") {
            let _ = main_win.set_focus();
        }
        Ok(())
    }

    #[cfg(not(desktop))]
    {
        let _ = (app, monitor_index, fullscreen);
        Err("Dual-screen native window is only available on Desktop.".to_string())
    }
}

#[tauri::command]
fn close_customer_display_window(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(desktop)]
    {
        use tauri::Manager;
        if let Some(win) = app.get_webview_window(CUSTOMER_DISPLAY_LABEL) {
            let _ = win.close();
        }
        Ok(())
    }

    #[cfg(not(desktop))]
    {
        let _ = app;
        Ok(())
    }
}

#[tauri::command]
fn customer_display_status(app: tauri::AppHandle) -> CustomerDisplayStatus {
    #[cfg(desktop)]
    {
        use tauri::Manager;
        let open = app.get_webview_window(CUSTOMER_DISPLAY_LABEL).is_some();
        let monitor_count = app.available_monitors().map(|m| m.len()).unwrap_or(1);
        CustomerDisplayStatus { open, monitor_count }
    }

    #[cfg(not(desktop))]
    {
        let _ = app;
        CustomerDisplayStatus {
            open: false,
            monitor_count: 1,
        }
    }
}

#[tauri::command]
fn emit_customer_display_state(app: tauri::AppHandle, payload: String) -> Result<(), String> {
    #[cfg(desktop)]
    {
        use tauri::{Emitter, Manager};
        if app.get_webview_window(CUSTOMER_DISPLAY_LABEL).is_some() {
            let _ = app.emit_to(CUSTOMER_DISPLAY_LABEL, "zeneva://cfd-state", payload);
        }
        Ok(())
    }

    #[cfg(not(desktop))]
    {
        let _ = (app, payload);
        Ok(())
    }
}

/// Sends a customer touch command (add product, adjust quantity, remove item) from
/// the rear Customer-Facing Display back to the cashier's `"main"` POS window.
#[tauri::command]
fn emit_customer_display_command(app: tauri::AppHandle, payload: String) -> Result<(), String> {
    #[cfg(desktop)]
    {
        use tauri::{Emitter, Manager};
        if app.get_webview_window("main").is_some() {
            let _ = app.emit_to("main", "zeneva://cfd-command", payload);
        }
        Ok(())
    }

    #[cfg(not(desktop))]
    {
        let _ = (app, payload);
        Ok(())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  let context = tauri::generate_context!();
  if context.config().identifier == stress_test_lab::IDENTIFIER {
    stress_test_lab::run(context);
    return;
  }

  #[cfg(target_os = "android")]
  let _ = rustls::crypto::ring::default_provider().install_default();

  println!("Zeneva: Initializing Builder...");
  
  #[allow(unused_mut)]
  let mut builder = tauri::Builder::default()
    .plugin(tauri_plugin_log::Builder::default()
      .level(log::LevelFilter::Info)
      .build())
    .invoke_handler(tauri::generate_handler![
        calculate_secure_loyalty, 
        calculate_royalty, 
        validate_subscription,
        store_app_status,
        remove_store_app,
        standalone_install_status,
        launch_standalone_app,
        open_microsoft_store_updates,
        list_display_monitors,
        open_customer_display_window,
        close_customer_display_window,
        customer_display_status,
        emit_customer_display_state,
        emit_customer_display_command,
        win_grid::list_desktop_windows,
        win_grid::read_desktop_grid,
        win_grid::read_desktop_snapshot,
        win_grid::get_cursor_position,
        win_grid::supervised_scroll_page,
        win_grid::poll_watched_process,
        win_grid::start_shadow_daemon,
        win_grid::stop_shadow_daemon,
        win_grid::drain_shadow_buffer,
        win_grid::clear_shadow_spool
    ])
    .plugin(tauri_plugin_sql::Builder::default().build())
    .plugin(tauri_plugin_fs::init())
    .plugin(tauri_plugin_dialog::init())
    // .plugin(tauri_plugin_stronghold::Builder::new(|_password| {
    //     "zeneva-secure-key-2024".as_bytes().to_vec()
    // }).build())
    .plugin(tauri_plugin_updater::Builder::new().build())
    .plugin(tauri_plugin_process::init())
    .plugin(tauri_plugin_http::init())
    .plugin(tauri_plugin_notification::init())
    .plugin(tauri_plugin_shell::init())
    .plugin(
        tauri::plugin::Builder::<tauri::Wry>::new("auth-navigation")
            .on_page_load(|webview, payload| {
                let url = payload.url().as_str();
                let is_auth_url = url.contains("accounts.google.com")
                    || url.contains("google.com/o/oauth2")
                    || url.contains("firebaseapp.com")
                    || url.contains("accounts.youtube.com");

                #[cfg(desktop)]
                {
                    let window = webview.window();
                    if window.label() != CUSTOMER_DISPLAY_LABEL {
                        if is_auth_url {
                            let _ = window.set_decorations(true);
                        } else if url.contains("localhost") || url.contains("tauri") {
                            let _ = window.set_decorations(false);
                        }
                    }
                }

                if !is_auth_url && (url.contains("localhost") || url.contains("tauri")) {
                    if let Ok(mut last) = LAST_APP_URL.lock() {
                        *last = Some(url.to_string());
                    }
                }

                if is_auth_url {
                    let return_url = LAST_APP_URL
                        .lock()
                        .ok()
                        .and_then(|guard| guard.clone())
                        .unwrap_or_else(|| {
                            if cfg!(debug_assertions) {
                                "http://localhost:9007/login".to_string()
                            } else {
                                "https://tauri.localhost/login".to_string()
                            }
                        });

                    let return_url_json = serde_json::to_string(&return_url)
                        .unwrap_or_else(|_| "\"http://localhost:9007/login\"".to_string());

                    let js = format!(
                        r#"
                        (function() {{
                            var RETURN_URL = {return_url_json};
                            
                            function doGoBack(e) {{
                                if (e) {{
                                    e.preventDefault();
                                    e.stopPropagation();
                                }}
                                var btn = document.getElementById('zeneva-back-btn');
                                if (btn) {{
                                    btn.textContent = 'Returning to Zeneva...';
                                    btn.style.opacity = '0.7';
                                    btn.style.pointerEvents = 'none';
                                }}
                                window.location.replace(RETURN_URL);
                            }}

                            function injectNav() {{
                                if (document.getElementById('zeneva-auth-nav-bar')) return;

                                var bar = document.createElement('div');
                                bar.id = 'zeneva-auth-nav-bar';
                                bar.style.cssText = 'position:fixed;top:0;left:0;right:0;height:48px;background:#141416;border-bottom:1px solid rgba(255,255,255,0.12);display:flex;align-items:center;justify-content:space-between;padding:0 16px;z-index:2147483647;box-shadow:0 4px 16px rgba(0,0,0,0.5);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;user-select:none;box-sizing:border-box;';

                                var btn = document.createElement('button');
                                btn.type = 'button';
                                btn.id = 'zeneva-back-btn';
                                btn.style.cssText = 'background:#202024;color:#f47125;border:1px solid rgba(244,113,37,0.5);padding:6px 14px;border-radius:9999px;font-size:12px;font-weight:600;cursor:pointer;display:flex;align-items:center;gap:6px;transition:all 0.15s ease;outline:none;';

                                var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
                                svg.setAttribute('width', '15');
                                svg.setAttribute('height', '15');
                                svg.setAttribute('viewBox', '0 0 24 24');
                                svg.setAttribute('fill', 'none');
                                svg.setAttribute('stroke', 'currentColor');
                                svg.setAttribute('stroke-width', '2.5');
                                svg.setAttribute('stroke-linecap', 'round');
                                svg.setAttribute('stroke-linejoin', 'round');

                                var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                                path.setAttribute('d', 'M19 12H5M12 19l-7-7 7-7');
                                svg.appendChild(path);
                                btn.appendChild(svg);

                                var label = document.createElement('span');
                                label.textContent = 'Cancel & Back to Zeneva';
                                btn.appendChild(label);

                                var kbd = document.createElement('span');
                                kbd.textContent = 'Esc';
                                kbd.style.cssText = 'background:rgba(255,255,255,0.08);color:#a1a1aa;font-size:10px;padding:2px 5px;border-radius:4px;border:1px solid rgba(255,255,255,0.12);margin-left:4px;font-weight:500;';
                                btn.appendChild(kbd);

                                btn.onmouseover = function() {{
                                    btn.style.background = '#f47125';
                                    btn.style.color = '#ffffff';
                                    btn.style.borderColor = '#f47125';
                                    btn.style.boxShadow = '0 4px 12px rgba(244,113,37,0.35)';
                                    kbd.style.color = '#ffffff';
                                    kbd.style.borderColor = 'rgba(255,255,255,0.4)';
                                }};
                                btn.onmouseout = function() {{
                                    btn.style.background = '#202024';
                                    btn.style.color = '#f47125';
                                    btn.style.borderColor = 'rgba(244,113,37,0.5)';
                                    btn.style.boxShadow = 'none';
                                    kbd.style.color = '#a1a1aa';
                                    kbd.style.borderColor = 'rgba(255,255,255,0.12)';
                                }};

                                btn.onclick = doGoBack;

                                var right = document.createElement('div');
                                right.style.cssText = 'display:flex;align-items:center;gap:8px;color:#a1a1aa;font-size:12px;font-weight:500;';

                                var dot = document.createElement('span');
                                dot.style.cssText = 'width:8px;height:8px;border-radius:50%;background:#f47125;display:inline-block;box-shadow:0 0 6px #f47125;';
                                right.appendChild(dot);

                                var text = document.createElement('span');
                                text.textContent = 'Signing in to Zeneva';
                                right.appendChild(text);

                                bar.appendChild(btn);
                                bar.appendChild(right);

                                function attach() {{
                                    if (document.body) {{
                                        document.body.style.setProperty('padding-top', '52px', 'important');
                                        document.body.appendChild(bar);
                                    }}
                                }}

                                if (document.body) {{
                                    attach();
                                }} else {{
                                    document.addEventListener('DOMContentLoaded', attach);
                                }}

                                window.addEventListener('keydown', function(e) {{
                                    if (e.key === 'Escape') {{
                                        doGoBack(e);
                                    }}
                                }});
                            }}

                            injectNav();
                            var timer = setInterval(injectNav, 300);
                            setTimeout(function() {{ clearInterval(timer); }}, 15000);
                        }})();
                        "#
                    );
                    let _ = webview.eval(&js);
                }
            })
            .build()
    );

  // Single-instance: if a second instance is launched, show the existing window
  #[cfg(desktop)]
  {
    use tauri::Manager;
    builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        println!("Zeneva: Second instance detected — focusing existing window.");
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }));
  }

  builder
    .on_window_event(|window, event| {
        #[cfg(desktop)]
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            use tauri::{Emitter, Manager};
            // Only keep Zeneva alive in the system tray when 48-Hour Shadow Watch is actively
            // running — otherwise clicking X closes Zeneva normally as existing users expect.
            if window.label() == "main" {
                if stress_test_lab::production_install_actions_allowed(&window.app_handle().config().identifier)
                    && win_grid::is_shadow_daemon_active()
                {
                    api.prevent_close();
                    let _ = window.hide();
                    let _ = window.app_handle().emit("zeneva://shadow-hidden-to-tray", ());
                } else if let Some(cfd) = window.app_handle().get_webview_window(CUSTOMER_DISPLAY_LABEL) {
                    // Close rear Customer-Facing Display automatically when main POS quits
                    let _ = cfd.close();
                }
            }
        }
    })
    .setup(|app| {
        println!("Zeneva: Entering setup...");

        #[cfg(desktop)]
        {
            use tauri::Manager;
            // FIX: Explicitly show and focus the main window on startup.
            // This is the primary fix — without this, the window can start hidden.
            if let Some(window) = app.get_webview_window("main") {
                println!("Zeneva: Showing and focusing main window...");
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            } else {
                println!("Zeneva: WARNING — could not find 'main' window in setup!");
            }

            // Build tray menu
            let quit_i = MenuItem::with_id(app, "quit", "Quit Zeneva", true, None::<&str>)?;
            let show_i = MenuItem::with_id(app, "show", "Show Zeneva Dashboard", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_i, &quit_i])?;

            // Build tray icon (non-fatal if icon is missing)
            if let Some(tray_icon) = app.default_window_icon().cloned() {
                println!("Zeneva: Building tray icon...");
                let tray_result = TrayIconBuilder::new()
                    .icon(tray_icon)
                    .menu(&menu)
                    .on_menu_event(|app, event| {
                        match event.id.as_ref() {
                            "quit" => {
                                println!("Zeneva: Quit requested from tray.");
                                std::process::exit(0);
                            }
                            "show" => {
                                if let Some(win) = app.get_webview_window("main") {
                                    let _ = win.show();
                                    let _ = win.unminimize();
                                    let _ = win.set_focus();
                                }
                            }
                            _ => {}
                        }
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click { button: tauri::tray::MouseButton::Left, .. } = event {
                            let app = tray.app_handle();
                            if let Some(win) = app.get_webview_window("main") {
                                let _ = win.show();
                                let _ = win.unminimize();
                                let _ = win.set_focus();
                            }
                        }
                    })
                    .build(app);

                match tray_result {
                    Ok(_) => println!("Zeneva: Tray icon built successfully."),
                    Err(e) => println!("Zeneva: WARNING — Tray icon failed to build: {:?}", e),
                }
            } else {
                println!("Zeneva: WARNING — No default window icon found, skipping tray.");
            }
        }
        
        #[cfg(mobile)]
        {
            let _ = app;
        }

        println!("Zeneva: Setup completed successfully.");
        Ok(())
    })
    .run(context)
    .expect("error while running tauri application");
}
