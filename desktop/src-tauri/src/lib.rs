//! ZAP PRO | CONNECT desktop shell (docs/DESKTOP.md).
//!
//! The window shows the same web app, bundled in the installer, against the same Supabase
//! backend. This shell adds only what a browser cannot do:
//!  * one instance: a second launch (or a zappro:// link) focuses the running window;
//!  * zappro:// deep links (auth and recovery links), handed to the web app;
//!  * native notifications, "start with Windows" (off by default, per device),
//!  * signed updates (public key and endpoint come from the build, never from the repo);
//!  * "Abrir formulário": the public QR form in the default browser (only that address).
//! No user data is stored by the shell: sessions and preferences live in the WebView profile
//! (%LOCALAPPDATA%\<identifier>), which installs, updates and uninstalls leave in place.

#[cfg(desktop)]
use tauri::Manager;

mod public_form;

/// Opens the public QR form in the user's default browser (outside the app window).
/// Refuses every address that is not the official public form (see public_form.rs).
#[tauri::command]
fn open_public_form(url: String) -> Result<(), String> {
    if !public_form::is_public_form_url(&url) {
        return Err("refused".into());
    }
    tauri_plugin_opener::open_url(&url, None::<&str>).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        // Must be the first plugin. With the "deep-link" feature a zappro:// URL passed to a
        // second instance is forwarded to the running one (deep-link plugin `onOpenUrl`).
        builder = builder
            .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }))
            .plugin(tauri_plugin_autostart::init(
                tauri_plugin_autostart::MacosLauncher::LaunchAgent,
                Some(vec!["--autostart"]),
            ));
    }

    builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![open_public_form])
        .setup(|_app| {
            // Signed updates only when the build provides plugins.updater (public key +
            // endpoint, from CI variables; docs/DESKTOP.md § Updates). Without it the app runs
            // normally and "Check for updates" reports nothing to install.
            #[cfg(desktop)]
            if _app.config().plugins.0.contains_key("updater") {
                _app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            // The installer registers the zappro:// scheme; this also covers development runs.
            #[cfg(any(windows, target_os = "linux"))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                let _ = _app.deep_link().register_all();
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running ZAP PRO | CONNECT");
}
