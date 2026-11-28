//! Commands of the settings window.

use immich_core::{
    normalize_server_url,
    probe::{probe, ProbeError},
    resolve_auth, save_settings, Settings, UrlError,
};
use serde::Serialize;
use tauri::{AppHandle, Manager};
use tauri_plugin_autostart::ManagerExt;

use crate::{settings_path, show_server, State};

#[derive(Serialize)]
pub struct FormData {
    server_url: String,
    auth_url: String,
    autostart: bool,
}

#[derive(Serialize)]
pub struct Connection {
    server_url: String,
    version: String,
    auth_url: Option<String>,
}

/// `code` is translated by the settings page.
#[derive(Serialize)]
pub struct CommandError {
    code: &'static str,
    detail: String,
}

fn error(code: &'static str, detail: impl ToString) -> CommandError {
    CommandError {
        code,
        detail: detail.to_string(),
    }
}

fn url_error(e: UrlError) -> CommandError {
    let code = match e {
        UrlError::Empty => "empty",
        UrlError::Invalid => "invalid",
        UrlError::Scheme => "scheme",
        UrlError::Credentials => "credentials",
    };
    error(code, "")
}

async fn connect(server_url: &str) -> Result<Connection, CommandError> {
    let server_url = normalize_server_url(server_url).map_err(url_error)?;
    let info = probe(&server_url).await.map_err(|e| match e {
        ProbeError::Unreachable(detail) => error("unreachable", detail),
        ProbeError::NotImmich => error("not_immich", ""),
    })?;
    Ok(Connection {
        server_url,
        version: info.version,
        auth_url: info.auth_origin,
    })
}

#[tauri::command]
pub fn get_settings(app: AppHandle) -> FormData {
    let settings = app.state::<State>().get();
    FormData {
        server_url: settings.as_ref().map(|s| s.server_url.clone()).unwrap_or_default(),
        auth_url: settings.and_then(|s| s.auth_url).unwrap_or_default(),
        autostart: app.autolaunch().is_enabled().unwrap_or(false),
    }
}

#[tauri::command]
pub async fn test_connection(url: String) -> Result<Connection, CommandError> {
    connect(&url).await
}

/// Tests the connection, stores the settings and opens the server.
// Must be async: creating a window from a sync command deadlocks on Windows.
#[tauri::command]
pub async fn save(
    app: AppHandle,
    url: String,
    auth: String,
    autostart: bool,
) -> Result<(), CommandError> {
    let connection = connect(&url).await?;
    let settings = Settings {
        server_url: connection.server_url,
        auth_url: resolve_auth(&auth, connection.auth_url).map_err(url_error)?,
    };

    let launcher = app.autolaunch();
    if launcher.is_enabled().unwrap_or(false) != autostart {
        let result = if autostart {
            launcher.enable()
        } else {
            launcher.disable()
        };
        result.map_err(|e| error("autostart", e))?;
    }

    let path = settings_path(&app).map_err(|e| error("save", e))?;
    save_settings(&path, &settings).map_err(|e| error("save", e))?;
    app.state::<State>().set(settings);

    show_server(&app).map_err(|e| error("window", e))?;
    if let Some(window) = app.get_webview_window("settings") {
        let _ = window.close();
    }
    Ok(())
}
