#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;

use std::{path::PathBuf, sync::Mutex};

use immich_core::{classify, load_settings, Nav, Settings};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    webview::NewWindowResponse,
    AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};

const MAIN: &str = "main";
const SETTINGS: &str = "settings";
const MINIMIZED: &str = "--minimized";

/// The current settings; `None` until the first start was completed.
#[derive(Default)]
pub struct State(Mutex<Option<Settings>>);

impl State {
    pub fn get(&self) -> Option<Settings> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    pub fn set(&self, settings: Settings) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(settings);
    }
}

pub fn settings_path(app: &AppHandle) -> tauri::Result<PathBuf> {
    Ok(app.path().app_config_dir()?.join("settings.json"))
}

fn is_german() -> bool {
    sys_locale::get_locale().is_some_and(|l| l.starts_with("de"))
}

fn open_external(url: &Url) {
    if let Err(e) = tauri_plugin_opener::open_url(url.as_str(), None::<&str>) {
        eprintln!("could not open {url}: {e}");
    }
}

/// Applies the navigation policy. Returns whether `url` may load in the app.
fn allow_navigation(app: &AppHandle, url: &Url) -> bool {
    let Some(settings) = app.state::<State>().get() else {
        return false;
    };
    match classify(url, &settings.server_url, settings.auth_url.as_deref()) {
        Nav::InApp => true,
        Nav::External => {
            open_external(url);
            false
        }
        Nav::Block => false,
    }
}

fn reveal(app: &AppHandle, label: &str) -> bool {
    let Some(window) = app.get_webview_window(label) else {
        return false;
    };
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
    true
}

fn create_main_window(app: &AppHandle, url: Url) -> tauri::Result<()> {
    let navigation = app.clone();
    let popup = app.clone();
    // Created hidden, maximized, then shown: `.maximized(true)` on the builder
    // leaves WebView2 stuck at its initial size.
    let window = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::External(url))
        .title("Immich")
        .inner_size(1280.0, 800.0)
        .min_inner_size(480.0, 360.0)
        .center()
        .visible(false)
        // Tauri's own drop handler would swallow files dragged into the web UI.
        .disable_drag_drop_handler()
        .zoom_hotkeys_enabled(true)
        .initialization_script(include_str!("downloads.js"))
        .initialization_script(include_str!("contextmenu.js"))
        .on_navigation(move |url| allow_navigation(&navigation, url))
        // There is only one window: own pages open in it, the rest externally.
        .on_new_window(move |url, _features| {
            if matches!(url.scheme(), "http" | "https") && allow_navigation(&popup, &url) {
                if let Some(window) = popup.get_webview_window(MAIN) {
                    let _ = window.navigate(url);
                }
            } else if url.scheme() == "mailto" {
                open_external(&url);
            }
            NewWindowResponse::Deny
        })
        .build()?;
    window.maximize()?;
    window.show()?;
    window.set_focus()
}

/// Opens the configured server in the main window.
pub fn show_server(app: &AppHandle) -> Result<(), String> {
    let settings = app.state::<State>().get().ok_or("no settings")?;
    let url = Url::parse(&settings.server_url).map_err(|e| e.to_string())?;
    match app.get_webview_window(MAIN) {
        Some(window) => {
            if window.url().map_or(true, |current| current.origin() != url.origin()) {
                window.navigate(url).map_err(|e| e.to_string())?;
            }
            reveal(app, MAIN);
            Ok(())
        }
        None => create_main_window(app, url).map_err(|e| e.to_string()),
    }
}

fn create_settings_window(app: &AppHandle) -> tauri::Result<()> {
    let title = if is_german() {
        "Immich – Einstellungen"
    } else {
        "Immich – Settings"
    };
    WebviewWindowBuilder::new(app, SETTINGS, WebviewUrl::App("index.html".into()))
        .title(title)
        .inner_size(520.0, 470.0)
        .resizable(true)
        .maximizable(false)
        .center()
        .build()?;
    Ok(())
}

// Window creation runs on its own thread: doing it inside tray or
// single-instance callbacks can deadlock WebView2 on Windows.
fn open_settings(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        if !reveal(&app, SETTINGS) {
            if let Err(e) = create_settings_window(&app) {
                eprintln!("settings window: {e}");
            }
        }
    });
}

/// Brings the app to the front; shows the settings on first start.
fn open_app(app: &AppHandle) {
    if reveal(app, MAIN) {
        return;
    }
    if app.state::<State>().get().is_none() {
        return open_settings(app);
    }
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(e) = show_server(&app) {
            eprintln!("main window: {e}");
        }
    });
}

fn create_tray(app: &AppHandle) -> tauri::Result<()> {
    let (open, settings, quit) = if is_german() {
        ("Öffnen", "Einstellungen", "Beenden")
    } else {
        ("Open", "Settings", "Quit")
    };
    let menu = Menu::with_items(
        app,
        &[
            &MenuItem::with_id(app, "open", open, true, None::<&str>)?,
            &MenuItem::with_id(app, SETTINGS, settings, true, None::<&str>)?,
            &MenuItem::with_id(app, "quit", quit, true, None::<&str>)?,
        ],
    )?;
    let mut tray = TrayIconBuilder::new()
        .tooltip("Immich")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => open_app(app),
            SETTINGS => open_settings(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                open_app(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

fn main() {
    tauri::Builder::default()
        // Must be the first plugin.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            open_app(app)
        }))
        .plugin(tauri_plugin_autostart::Builder::new().arg(MINIMIZED).build())
        .manage(State::default())
        .invoke_handler(tauri::generate_handler![
            commands::get_settings,
            commands::test_connection,
            commands::save
        ])
        .setup(|app| {
            let handle = app.handle();
            if let Some(settings) = load_settings(&settings_path(handle)?) {
                app.state::<State>().set(settings);
            }
            create_tray(handle)?;
            // Autostart stays in the tray; the window is created on demand.
            let minimized = std::env::args().any(|a| a == MINIMIZED);
            if app.state::<State>().get().is_none() {
                create_settings_window(handle)?;
            } else if !minimized {
                show_server(handle)?;
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the main window only hides it; "Quit" is in the tray.
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == MAIN {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while starting Immich")
        .run(|_app, event| {
            // Keep running in the tray when the last window closes.
            if let RunEvent::ExitRequested {
                code: None, api, ..
            } = event
            {
                api.prevent_exit();
            }
        });
}
