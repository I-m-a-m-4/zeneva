//! The offline lab must never initialise the production plugin graph.
use tauri::Manager;

pub const IDENTIFIER: &str = "com.zeneva.stresslab";

// Allowlist, not a frontend flag: unknown native identities fail closed too.
pub fn production_install_actions_allowed(identifier: &str) -> bool {
    identifier == "com.zeneva.app"
}

fn allows_navigation(url: &tauri::Url, development: bool) -> bool {
    if !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || !matches!(url.path(), "/" | "/index.html")
    {
        return false;
    }
    match (url.scheme(), url.host_str(), url.port()) {
        ("tauri", Some("localhost"), None) => true,
        ("http" | "https", Some("tauri.localhost"), None) => true,
        ("http", Some("127.0.0.1"), Some(9007)) => development,
        _ => false,
    }
}

pub fn run(context: tauri::Context<tauri::Wry>) {
    // No production plugins, tray, auth navigation, desktop scraper or coordinator.
    // Keep the install commands registered so even a direct IPC call returns safely.
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            super::store_app_status,
            super::remove_store_app,
            super::standalone_install_status,
            super::launch_standalone_app
        ])
        .setup(|app| {
            if app.config().identifier != IDENTIFIER {
                return Err("Stress Test Lab requires its own native identifier".into());
            }
            let window_config = app.config().app.windows.first()
                .ok_or("Stress Test Lab window config is missing")?;
            if app.config().app.windows.len() != 1
                || window_config.create
                || window_config.label != "stress-test-lab"
            {
                return Err("Stress Test Lab requires one manually created lab window".into());
            }
            let builder = tauri::WebviewWindowBuilder::from_config(app, window_config)?
                .title("Stress Test Lab")
                .data_directory(app.path().app_local_data_dir()?.join("webview"))
                .on_navigation(|url| allows_navigation(url, cfg!(dev)))
                .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
                .on_download(|_, _| false);
            // Older WKWebView versions cannot enforce a custom data-store UUID.
            // Nonpersistent mode prevents sharing the production store on macOS.
            #[cfg(target_os = "macos")]
            let builder = builder.incognito(true);
            builder.build()?;
            Ok(())
        })
        .run(context)
        .expect("error while running Stress Test Lab");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn install_commands_are_production_only() {
        assert!(production_install_actions_allowed("com.zeneva.app"));
        for id in [IDENTIFIER, "", "com.zeneva.app.staging", "COM.ZENEVA.APP"] {
            assert!(!production_install_actions_allowed(id));
        }
    }

    #[test]
    fn navigation_is_local_document_only() {
        for url in ["tauri://localhost/index.html", "http://tauri.localhost/", "https://tauri.localhost/index.html"] {
            assert!(allows_navigation(&url.parse().unwrap(), false));
        }
        let dev = "http://127.0.0.1:9007/".parse().unwrap();
        assert!(allows_navigation(&dev, true));
        assert!(!allows_navigation(&dev, false));
        for url in [
            "https://zeneva.space/", "https://accounts.google.com/",
            "http://127.0.0.1:9007/api/chat", "http://localhost:9007/",
            "http://127.0.0.1:8080/", "http://127.0.0.1:9007/?redirect=remote",
            "http://user@127.0.0.1:9007/", "https://tauri.localhost.evil.test/",
            "https://tauri.localhost:444/", "file:///index.html", "about:blank",
        ] {
            assert!(!allows_navigation(&url.parse().unwrap(), true), "{url}");
        }
    }
}
