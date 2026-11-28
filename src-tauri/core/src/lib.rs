//! Tauri-free logic of the Immich desktop app: URL validation, navigation
//! policy, settings file and server probe.

use std::{io, path::Path};

use serde::{Deserialize, Serialize};
use url::Url;

pub mod probe;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UrlError {
    Empty,
    Invalid,
    Scheme,
    Credentials,
}

/// Turns user input into the origin of the server (`https://host[:port]`).
pub fn normalize_server_url(input: &str) -> Result<String, UrlError> {
    let input = input.trim();
    if input.is_empty() {
        return Err(UrlError::Empty);
    }
    let with_scheme = if input.contains("://") {
        input.to_owned()
    } else {
        format!("https://{input}")
    };
    let url = Url::parse(&with_scheme).map_err(|_| UrlError::Invalid)?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(UrlError::Scheme);
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(UrlError::Credentials);
    }
    Ok(url.origin().ascii_serialization())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Nav {
    InApp,
    External,
    Block,
}

/// Decides where a navigation of the main window goes.
pub fn classify(target: &Url, server: &str, auth: Option<&str>) -> Nav {
    match target.scheme() {
        "http" | "https" => {
            let origin = target.origin().ascii_serialization();
            if origin == server || auth == Some(origin.as_str()) {
                Nav::InApp
            } else {
                Nav::External
            }
        }
        // Used by the web UI itself, e.g. for downloads.
        "blob" | "data" | "about" => Nav::InApp,
        "mailto" | "tel" => Nav::External,
        _ => Nav::Block,
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Settings {
    pub server_url: String,
    #[serde(default)]
    pub auth_url: Option<String>,
}

/// Returns `None` when there is no usable settings file (first start).
pub fn load_settings(path: &Path) -> Option<Settings> {
    let text = std::fs::read_to_string(path).ok()?;
    let settings: Settings = serde_json::from_str(&text).ok()?;
    Some(Settings {
        server_url: normalize_server_url(&settings.server_url).ok()?,
        auth_url: settings
            .auth_url
            .and_then(|url| normalize_server_url(&url).ok()),
    })
}

pub fn save_settings(path: &Path, settings: &Settings) -> io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(path, serde_json::to_string_pretty(settings)?)
}

/// A manually entered login server wins over the detected one.
pub fn resolve_auth(manual: &str, detected: Option<String>) -> Result<Option<String>, UrlError> {
    if manual.trim().is_empty() {
        Ok(detected)
    } else {
        normalize_server_url(manual).map(Some)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SERVER: &str = "https://fotos.example.org";
    const AUTH: &str = "https://auth.example.org";

    #[test]
    fn auth_origin_manual_beats_detected() {
        let detected = Some("https://detected.example.org".to_string());
        assert_eq!(resolve_auth("  ", detected.clone()), Ok(detected.clone()));
        assert_eq!(resolve_auth("", None), Ok(None));
        assert_eq!(
            resolve_auth("auth.example.org/login", detected),
            Ok(Some(AUTH.into()))
        );
        assert_eq!(resolve_auth("ftp://x", None), Err(UrlError::Scheme));
    }

    fn nav(target: &str) -> Nav {
        classify(&Url::parse(target).unwrap(), SERVER, Some(AUTH))
    }

    #[test]
    fn normalize_accepts_common_inputs() {
        for input in [
            "https://fotos.example.org",
            "  https://fotos.example.org/  ",
            "fotos.example.org",
            "HTTPS://Fotos.Example.org/auth/login?autoLaunch=0#x",
            "https://fotos.example.org:443/api",
        ] {
            assert_eq!(normalize_server_url(input), Ok(SERVER.into()), "{input}");
        }
    }

    #[test]
    fn normalize_keeps_http_and_custom_port() {
        assert_eq!(
            normalize_server_url("http://192.168.1.10:2283/"),
            Ok("http://192.168.1.10:2283".into())
        );
        assert_eq!(
            normalize_server_url("nas.local:2283"),
            Ok("https://nas.local:2283".into())
        );
    }

    #[test]
    fn normalize_rejects_bad_input() {
        assert_eq!(normalize_server_url("   "), Err(UrlError::Empty));
        assert_eq!(normalize_server_url("https://"), Err(UrlError::Invalid));
        assert_eq!(normalize_server_url("foo bar"), Err(UrlError::Invalid));
        assert_eq!(normalize_server_url("ftp://host"), Err(UrlError::Scheme));
        assert_eq!(normalize_server_url("file:///c:/x"), Err(UrlError::Scheme));
        assert_eq!(
            normalize_server_url("https://user:pw@host"),
            Err(UrlError::Credentials)
        );
    }

    #[test]
    fn server_and_auth_origin_stay_in_app() {
        assert_eq!(nav("https://fotos.example.org/photos/1"), Nav::InApp);
        assert_eq!(nav("https://fotos.example.org/api/download/archive"), Nav::InApp);
        assert_eq!(nav("https://auth.example.org/?rd=x"), Nav::InApp);
    }

    #[test]
    fn download_helper_schemes_stay_in_app() {
        assert_eq!(nav("blob:https://fotos.example.org/1234"), Nav::InApp);
        assert_eq!(nav("data:text/plain,hi"), Nav::InApp);
        assert_eq!(nav("about:blank"), Nav::InApp);
    }

    #[test]
    fn other_origins_open_externally() {
        assert_eq!(nav("https://immich.app/docs"), Nav::External);
        assert_eq!(nav("http://fotos.example.org/"), Nav::External);
        assert_eq!(nav("https://fotos.example.org:8443/"), Nav::External);
        assert_eq!(nav("https://fotos.example.org.evil.test/"), Nav::External);
        assert_eq!(nav("mailto:a@example.org"), Nav::External);
    }

    #[test]
    fn dangerous_schemes_are_blocked() {
        assert_eq!(nav("file:///c:/windows/win.ini"), Nav::Block);
        assert_eq!(nav("javascript:alert(1)"), Nav::Block);
        assert_eq!(nav("ms-settings:privacy"), Nav::Block);
    }

    #[test]
    fn without_auth_origin_the_idp_is_external() {
        let url = Url::parse("https://auth.example.org/").unwrap();
        assert_eq!(classify(&url, SERVER, None), Nav::External);
    }

    #[test]
    fn temp_dir_is_removed_even_when_a_test_fails() {
        let mut created = None;
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let dir = TempDir::new("panic");
            std::fs::create_dir_all(dir.settings_path().parent().unwrap()).unwrap();
            created = Some(dir.0.clone());
            panic!("failing test");
        }));
        assert!(result.is_err());
        assert!(!created.unwrap().exists());
    }

    /// Folder below %TEMP% that is removed on drop, also when a test fails.
    struct TempDir(std::path::PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            let dir =
                std::env::temp_dir().join(format!("immich-core-{}-{name}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            TempDir(dir)
        }

        /// In a subfolder that does not exist yet.
        fn settings_path(&self) -> std::path::PathBuf {
            self.0.join("sub").join("settings.json")
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn settings_round_trip_creates_directories() {
        let dir = TempDir::new("roundtrip");
        let path = dir.settings_path();
        let settings = Settings {
            server_url: SERVER.into(),
            auth_url: Some(AUTH.into()),
        };
        save_settings(&path, &settings).unwrap();
        assert_eq!(load_settings(&path), Some(settings));
    }

    #[test]
    fn settings_missing_or_broken_file_means_first_start() {
        let dir = TempDir::new("broken");
        let path = dir.settings_path();
        assert_eq!(load_settings(&path), None);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "{ nope").unwrap();
        assert_eq!(load_settings(&path), None);
        std::fs::write(&path, r#"{"server_url":"javascript:alert(1)"}"#).unwrap();
        assert_eq!(load_settings(&path), None);
    }
}
