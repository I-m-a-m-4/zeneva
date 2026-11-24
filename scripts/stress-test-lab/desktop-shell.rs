//! Disposable Windows desktop shell. Never linked into the production builder.
use std::path::{Path, PathBuf};
use tauri::{ipc::{Invoke, InvokeBody}, plugin::{Plugin, TauriPlugin}, Manager};

const IDENTIFIER: &str = "com.zeneva.stresslab.desktop";
const RUN_TOKEN: &str = /* LAB_RUN_TOKEN */;
const CSP: &str = /* LAB_CSP */;

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct LabIdentity {
    identifier: &'static str,
    run_token: &'static str,
    run_root: PathBuf,
    profile: String,
    profile_root: PathBuf,
    app_data: PathBuf,
    local_app_data: PathBuf,
    sql_path: PathBuf,
    sql_url: String,
    webview_data_directory: PathBuf,
    cdp_port: u16,
    process_id: u32,
    // On Windows these use SHGetKnownFolderPath, NOT APPDATA/LOCALAPPDATA.
    // The SQL plugin may mkdir the empty lab-only config directory, but the
    // database URL below is absolute and always inside the synthetic profile.
    tauri_config_directory: Option<PathBuf>,
    tauri_local_data_directory: Option<PathBuf>,
}

fn valid_profile(value: &str) -> bool {
    !value.is_empty() && value.len() <= 48
        && value.as_bytes()[0].is_ascii_alphanumeric()
        && value.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}

// Reject every linked/reparse ancestor, including existing DB/WAL files. This
// prevents an accidental lab junction from reaching installed application data.
fn plain_path(path: &Path, allow_missing: bool) -> Result<(), String> {
    if !path.is_absolute() { return Err("Lab path must be absolute".into()); }
    let mut current = PathBuf::new();
    for component in path.components() {
        if matches!(component, std::path::Component::ParentDir) {
            return Err("Lab path traversal refused".into());
        }
        current.push(component);
        match std::fs::symlink_metadata(&current) {
            Ok(metadata) => {
                if metadata.file_type().is_symlink() { return Err("Linked lab path refused".into()); }
                #[cfg(windows)]
                {
                    use std::os::windows::fs::MetadataExt;
                    if metadata.file_attributes() & 0x400 != 0 {
                        return Err("Reparse lab path refused".into());
                    }
                }
            }
            Err(error) if allow_missing && error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(error.to_string()),
        }
    }
    Ok(())
}

fn same_directory(actual: &Path, expected: &Path) -> Result<(), String> {
    plain_path(actual, false)?;
    plain_path(expected, false)?;
    if !actual.is_dir() || actual.canonicalize().map_err(|e| e.to_string())?
        != expected.canonicalize().map_err(|e| e.to_string())? {
        return Err("Lab directory identity mismatch".into());
    }
    Ok(())
}

fn environment_identity() -> Result<LabIdentity, String> {
    let get = |key| std::env::var(key).map_err(|_| format!("Missing lab environment: {key}"));
    if get("ZENEVA_LAB_RUN_TOKEN")? != RUN_TOKEN { return Err("Lab run token mismatch".into()); }
    let run_root = PathBuf::from(get("ZENEVA_LAB_RUN_ROOT")?);
    // Compiled-in workspace, not an arbitrary caller-supplied storage root.
    let compiled_root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().ok_or("Missing workspace")?;
    same_directory(&run_root, compiled_root)?;
    let owner_path = run_root.join("owner.json");
    plain_path(&owner_path, false)?;
    let owner: serde_json::Value = serde_json::from_slice(&std::fs::read(owner_path).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    if owner["identifier"] != IDENTIFIER || owner["runToken"] != RUN_TOKEN {
        return Err("Not an owned desktop workspace".into());
    }
    let profile = get("ZENEVA_LAB_PROFILE")?;
    if !valid_profile(&profile) { return Err("Invalid lab profile".into()); }
    let profile_root = run_root.join("profiles").join(&profile);
    let app_data = profile_root.join("appdata");
    let local_app_data = profile_root.join("localappdata");
    same_directory(&PathBuf::from(get("APPDATA")?), &app_data)?;
    same_directory(&PathBuf::from(get("LOCALAPPDATA")?), &local_app_data)?;
    same_directory(&PathBuf::from(get("USERPROFILE")?), &profile_root)?;
    let cdp_port: u16 = get("ZENEVA_LAB_CDP_PORT")?.parse().map_err(|_| "Invalid CDP port")?;
    if cdp_port < 1024 || [9007, 18080, 19099].contains(&cdp_port) {
        return Err("Reserved or invalid CDP port".into());
    }
    // Do not accept WebView2 overrides, proxies or debug flag passthrough even
    // when this binary is manually launched outside our JS helper.
    for (key, _) in std::env::vars_os() {
        let key = key.to_string_lossy().to_ascii_uppercase();
        if key.starts_with("WEBVIEW2_") || key == "TAURI_CONFIG" || key.ends_with("_PROXY") {
            return Err("External browser/config override refused".into());
        }
    }
    let sql_path = app_data.join(IDENTIFIER).join("zeneva.db");
    let webview_data_directory = local_app_data.join(IDENTIFIER).join("webview");
    same_directory(sql_path.parent().unwrap(), sql_path.parent().unwrap())?;
    same_directory(&webview_data_directory, &webview_data_directory)?;
    let identity = LabIdentity {
        identifier: IDENTIFIER, run_token: RUN_TOKEN, run_root, profile, profile_root,
        app_data, local_app_data, sql_url: format!("sqlite:{}", sql_path.display()), sql_path,
        webview_data_directory, cdp_port, process_id: std::process::id(),
        tauri_config_directory: None, tauri_local_data_directory: None,
    };
    storage_guard(&identity)?;
    Ok(identity)
}

fn storage_guard(identity: &LabIdentity) -> Result<(), String> {
    plain_path(&identity.profile_root, false)?;
    plain_path(&identity.webview_data_directory, false)?;
    for suffix in ["", "-wal", "-shm", "-journal"] {
        let path = PathBuf::from(format!("{}{suffix}", identity.sql_path.display()));
        plain_path(&path, true)?;
        if path.exists() && !path.is_file() { return Err("Non-file SQL path refused".into()); }
    }
    Ok(())
}

fn allows_navigation(url: &tauri::Url) -> bool {
    if !url.username().is_empty() || url.password().is_some() { return false; }
    // Any embedded route, query and fragment; never a dev server, emulator
    // document, OAuth navigation, arbitrary HTTPS host or file URL.
    matches!((url.scheme(), url.host_str(), url.port()),
        ("tauri", Some("localhost"), None) | ("http" | "https", Some("tauri.localhost"), None))
}

fn native_guard(webview: &tauri::Webview) -> Result<(), String> {
    if webview.app_handle().config().identifier != IDENTIFIER
        || webview.label() != "main" || webview.window().label() != "main"
        || !webview.url().map(|url| allows_navigation(&url)).unwrap_or(false) {
        return Err("Desktop lab local main identity required".into());
    }
    Ok(())
}

#[tauri::command]
fn lab_identity(webview: tauri::Webview, identity: tauri::State<'_, LabIdentity>) -> Result<LabIdentity, String> {
    native_guard(&webview)?;
    storage_guard(&identity)?;
    Ok(identity.inner().clone())
}

/* LAB_CALCULATIONS */

// SQL 2.4.0 has command ACLs but no database-path scope. Guard the native
// boundary, then delegate unchanged to the real pinned plugin and its SQLx pool.
// No SQLite mocks, replacement driver, or custom filesystem commands.
struct GuardedSql {
    inner: TauriPlugin<tauri::Wry, Option<tauri_plugin_sql::PluginConfig>>,
    identity: LabIdentity,
}

fn safe_sql(query: &str) -> bool {
    // SQLite supports file effects even in SELECT (load_extension) and can open
    // arbitrary paths using ATTACH / VACUUM INTO. The app needs none of these.
    // Intentionally conservative: these words in quoted literals are refused too.
    !query.split(|c: char| !c.is_ascii_alphanumeric() && c != '_').any(|word| {
        matches!(word.to_ascii_lowercase().as_str(), "attach" | "detach" | "vacuum"
            | "load_extension" | "readfile" | "writefile" | "temp_store_directory"
            | "data_store_directory" | "writable_schema")
    })
}

fn sql_payload_allowed(command: &str, payload: &serde_json::Value, url: &str) -> bool {
    if !matches!(command, "load" | "select" | "execute" | "close") { return false; }
    let db = payload.get("db");
    if !(db.and_then(|v| v.as_str()) == Some(url)
        || (command == "close" && db.map_or(true, |v| v.is_null()))) { return false; }
    !matches!(command, "select" | "execute")
        || payload.get("query").and_then(|v| v.as_str()).map(safe_sql).unwrap_or(false)
}

fn known_lab_paths(app: &tauri::AppHandle) -> Result<(PathBuf, PathBuf), String> {
    if app.config().identifier != IDENTIFIER { return Err("Native identifier mismatch".into()); }
    let config = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let local = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    for path in [&config, &local] {
        if path.file_name().and_then(|name| name.to_str()) != Some(IDENTIFIER) {
            return Err("Unexpected Tauri resolved directory".into());
        }
        plain_path(path, true)?;
    }
    Ok((config, local))
}

impl Plugin<tauri::Wry> for GuardedSql {
    fn name(&self) -> &'static str { "sql" }

    fn initialize(&mut self, app: &tauri::AppHandle, config: serde_json::Value)
        -> Result<(), Box<dyn std::error::Error>> {
        known_lab_paths(app)?;
        storage_guard(&self.identity)?;
        if config != serde_json::json!({ "preload": [] }) { return Err("SQL preloads forbidden".into()); }
        self.inner.initialize(app, config)
    }

    fn extend_api(&mut self, invoke: Invoke) -> bool {
        let guard = native_guard(invoke.message.webview_ref())
            .and_then(|_| storage_guard(&self.identity))
            .and_then(|_| known_lab_paths(invoke.message.webview_ref().app_handle()).map(|_| ()));
        let allowed = match invoke.message.payload() {
            InvokeBody::Json(payload) => sql_payload_allowed(invoke.message.command(), payload, &self.identity.sql_url),
            _ => false,
        };
        if guard.is_err() || !allowed {
            invoke.resolver.reject("SQL is restricted to this desktop lab profile and local main window");
            return true;
        }
        self.inner.extend_api(invoke)
    }

    fn on_event(&mut self, app: &tauri::AppHandle, event: &tauri::RunEvent) {
        // Preserve the actual plugin's pool shutdown on application exit.
        self.inner.on_event(app, event);
    }
}

fn sql_transport(sql_url: &str) -> String {
    // Tauri 2.11.5 exposes Builder::invoke_system. Its normal invoke function is
    // non-configurable, so do not monkey-patch it. Use the supported JSON
    // postMessage transport with the genuine runtime invoke key/callbacks.
    // This sole compatibility mapping preserves Database.load('sqlite:zeneva.db')
    // from the real frontend. Native GuardedSql still rejects every other path,
    // including attempts to bypass this bridge via direct IPC.
    r#";(function () {
        const key = __INVOKE_KEY__;
        const sqlUrl = __LAB_SQL_URL__;
        Object.defineProperty(window.__TAURI_INTERNALS__, 'postMessage', {
            value: function (message) {
                const { cmd, callback, error, options } = message;
                let payload = message.payload;
                if (/^plugin:sql\|(load|select|execute|close)$/.test(cmd)
                    && payload && payload.db === 'sqlite:zeneva.db') {
                    payload = { ...payload, db: sqlUrl };
                }
                try {
                    window.ipc.postMessage(JSON.stringify({ cmd, callback, error, payload,
                        options: options || {}, __TAURI_INVOKE_KEY__: key }));
                } catch (e) { window.__TAURI_INTERNALS__.runCallback(error, String(e)); }
            }
        });
    })();"#.replace("__LAB_SQL_URL__", &serde_json::to_string(sql_url).unwrap())
}

pub fn run() {
    // All checks precede plugin initialization, window creation and storage writes.
    assert!(cfg!(all(windows, debug_assertions)), "Desktop lab is Windows debug-only");
    let context = tauri::generate_context!();
    assert_eq!(context.config().identifier, IDENTIFIER, "Not the desktop lab identity");
    assert!(context.config().app.windows.is_empty(), "Lab creates only its own main window");
    assert!(context.config().build.dev_url.is_none(), "No dev server in desktop lab");
    assert_eq!(context.config().app.security.csp.as_ref().map(ToString::to_string).as_deref(), Some(CSP));
    let identity = environment_identity().expect("Desktop lab environment attestation failed");
    let transport = sql_transport(&identity.sql_url);
    let sql = GuardedSql { inner: tauri_plugin_sql::Builder::default().build(), identity: identity.clone() };
    let handlers = tauri::generate_handler![lab_identity, /* LAB_HANDLERS */];
    tauri::Builder::default()
        .invoke_system(transport)
        .invoke_handler(move |invoke| {
            if let Err(error) = native_guard(invoke.message.webview_ref()) {
                invoke.resolver.reject(error);
                return true;
            }
            handlers(invoke)
        })
        .plugin(sql)
        .setup(move |app| {
            let mut identity = identity.clone();
            let (config, local) = known_lab_paths(app.handle())?;
            identity.tauri_config_directory = Some(config);
            identity.tauri_local_data_directory = Some(local);
            storage_guard(&identity)?;
            app.manage(identity.clone());
            let browser_args = format!("--remote-debugging-address=127.0.0.1 --remote-debugging-port={} --disable-background-networking --disable-component-update --no-first-run --no-default-browser-check --disable-features=msSmartScreenProtection", identity.cdp_port);
            tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::App("index.html".into()))
                .title("Zeneva Stress Lab Desktop")
                .inner_size(1024.0, 768.0)
                .decorations(false)
                .disable_drag_drop_handler()
                .devtools(true)
                .data_directory(identity.webview_data_directory)
                .additional_browser_args(&browser_args)
                .on_navigation(allows_navigation)
                .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
                .on_download(|_, _| false)
                .build()?;
            Ok(())
        })
        .run(context)
        .expect("Desktop lab failed");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embedded_navigation_includes_real_routes_and_queries_only() {
        for url in ["tauri://localhost/login?next=%2Fsales", "http://tauri.localhost/inventory/",
            "https://tauri.localhost/sales?tab=review#payment"] {
            assert!(allows_navigation(&url.parse().unwrap()), "{url}");
        }
        for url in ["http://127.0.0.1:19099/", "http://127.0.0.1:18080/", "http://127.0.0.1:9007/",
            "https://tauri.localhost.evil.test/", "https://tauri.localhost:444/", "tauri://user@localhost/",
            "https://accounts.google.com/", "https://zeneva.space/", "file:///index.html", "about:blank"] {
            assert!(!allows_navigation(&url.parse().unwrap()), "{url}");
        }
    }

    #[test]
    fn sql_scope_cannot_reach_another_database_or_file_effect() {
        let url = "sqlite:C:\\lab\\profiles\\test\\appdata\\com.zeneva.stresslab.desktop\\zeneva.db";
        for command in ["load", "select", "execute", "close"] {
            assert!(sql_payload_allowed(command, &serde_json::json!({"db": url, "query": "SELECT 1"}), url));
            for other in ["sqlite:zeneva.db", "sqlite:../com.zeneva.app/zeneva.db", "sqlite:C:/production.db", "postgres://localhost/db"] {
                assert!(!sql_payload_allowed(command, &serde_json::json!({"db": other, "query": "SELECT 1"}), url));
            }
        }
        for query in ["ATTACH DATABASE ? AS prod", "VACUUM INTO ?", "SELECT load_extension(?)",
            "PRAGMA temp_store_directory = 'C:/outside'", "SELECT writefile(?, ?)"] {
            assert!(!safe_sql(query), "{query}");
        }
        assert!(safe_sql("CREATE TABLE IF NOT EXISTS products(id TEXT); PRAGMA user_version = 1; PRAGMA wal_checkpoint(TRUNCATE);"));
        assert!(!sql_payload_allowed("arbitrary", &serde_json::json!({"db": url}), url));
    }

    #[test]
    fn profile_names_and_json_transport_are_narrow() {
        for profile in ["default", "cashier-A_1", "restart"] { assert!(valid_profile(profile)); }
        for profile in ["", "..", "a/b", "a\\b", "a b", ".hidden"] { assert!(!valid_profile(profile)); }
        let transport = sql_transport("sqlite:C:\\lab path\\zeneva.db");
        assert!(transport.contains("__INVOKE_KEY__"));
        assert!(transport.contains("sqlite:C:\\\\lab path\\\\zeneva.db"));
        assert!(!transport.contains("__LAB_SQL_URL__"));
    }
}
