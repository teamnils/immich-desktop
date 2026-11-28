//! Checks that a URL really is an Immich server and finds its OAuth provider.

use std::time::Duration;

use reqwest::Client;
use serde::{de::DeserializeOwned, Deserialize};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ProbeError {
    Unreachable(String),
    NotImmich,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServerInfo {
    pub version: String,
    /// Origin of the OAuth provider, if the server has OAuth enabled.
    pub auth_origin: Option<String>,
}

#[derive(Deserialize)]
struct Ping {
    res: String,
}

#[derive(Deserialize)]
struct Version {
    major: u32,
    minor: u32,
    patch: u32,
}

#[derive(Deserialize)]
struct Authorize {
    url: String,
}

/// `origin` must come from `normalize_server_url`.
pub async fn probe(origin: &str) -> Result<ServerInfo, ProbeError> {
    let client = Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(unreachable_error)?;

    let ping: Ping = get_json(&client, &format!("{origin}/api/server/ping")).await?;
    if ping.res != "pong" {
        return Err(ProbeError::NotImmich);
    }
    let v: Version = get_json(&client, &format!("{origin}/api/server/version")).await?;

    Ok(ServerInfo {
        version: format!("{}.{}.{}", v.major, v.minor, v.patch),
        auth_origin: oauth_origin(&client, origin).await,
    })
}

async fn get_json<T: DeserializeOwned>(client: &Client, url: &str) -> Result<T, ProbeError> {
    let response = client.get(url).send().await.map_err(unreachable_error)?;
    if !response.status().is_success() {
        return Err(ProbeError::NotImmich);
    }
    response.json().await.map_err(|_| ProbeError::NotImmich)
}

/// Asks the server where its OAuth login leads. `None` if OAuth is off.
async fn oauth_origin(client: &Client, origin: &str) -> Option<String> {
    let response = client
        .post(format!("{origin}/api/oauth/authorize"))
        .json(&serde_json::json!({ "redirectUri": format!("{origin}/auth/login") }))
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?;
    let authorize: Authorize = response.json().await.ok()?;
    let auth = crate::normalize_server_url(&authorize.url).ok()?;
    (auth != origin).then_some(auth)
}

fn unreachable_error(error: reqwest::Error) -> ProbeError {
    // Include the cause chain (DNS, TLS, refused, ...), not just "error sending request".
    let mut message = error.to_string();
    let mut source = std::error::Error::source(&error);
    while let Some(cause) = source {
        message.push_str(": ");
        message.push_str(&cause.to_string());
        source = cause.source();
    }
    ProbeError::Unreachable(message)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::TcpListener,
        thread,
    };

    /// Minimal HTTP server: answers by "METHOD path", otherwise 404.
    fn mock(routes: &'static [(&'static str, &'static str)]) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let mut request = Vec::new();
                let mut buf = [0u8; 4096];
                loop {
                    let n = stream.read(&mut buf).unwrap_or(0);
                    if n == 0 {
                        break;
                    }
                    request.extend_from_slice(&buf[..n]);
                    let text = String::from_utf8_lossy(&request).to_lowercase();
                    if let Some(end) = text.find("\r\n\r\n") {
                        let length = text
                            .lines()
                            .find_map(|l| l.strip_prefix("content-length:"))
                            .and_then(|v| v.trim().parse::<usize>().ok())
                            .unwrap_or(0);
                        if request.len() >= end + 4 + length {
                            break;
                        }
                    }
                }
                let text = String::from_utf8_lossy(&request);
                let mut parts = text.split_whitespace();
                let key = format!(
                    "{} {}",
                    parts.next().unwrap_or(""),
                    parts.next().unwrap_or("")
                );
                let (status, body) = match routes.iter().find(|(k, _)| *k == key) {
                    Some((_, body)) => ("200 OK", *body),
                    None => ("404 Not Found", "{}"),
                };
                let _ = write!(
                    stream,
                    "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
            }
        });
        origin
    }

    const PING: (&str, &str) = ("GET /api/server/ping", r#"{"res":"pong"}"#);
    const VERSION: (&str, &str) = (
        "GET /api/server/version",
        r#"{"major":2,"minor":3,"patch":1}"#,
    );

    #[tokio::test]
    async fn reads_version_and_oauth_origin() {
        let origin = mock(&[
            PING,
            VERSION,
            (
                "POST /api/oauth/authorize",
                r#"{"url":"https://auth.example.org/api/oidc/authorization?client_id=immich"}"#,
            ),
        ]);
        assert_eq!(
            probe(&origin).await,
            Ok(ServerInfo {
                version: "2.3.1".into(),
                auth_origin: Some("https://auth.example.org".into()),
            })
        );
    }

    #[tokio::test]
    async fn server_without_oauth_has_no_auth_origin() {
        let origin = mock(&[PING, VERSION]);
        assert_eq!(probe(&origin).await.unwrap().auth_origin, None);
    }

    #[tokio::test]
    async fn other_web_server_is_not_immich() {
        let origin = mock(&[]);
        assert_eq!(probe(&origin).await, Err(ProbeError::NotImmich));
        let origin = mock(&[("GET /api/server/ping", "<html></html>")]);
        assert_eq!(probe(&origin).await, Err(ProbeError::NotImmich));
    }

    #[tokio::test]
    async fn closed_port_is_unreachable() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        drop(listener);
        assert!(matches!(
            probe(&origin).await,
            Err(ProbeError::Unreachable(_))
        ));
    }

    /// Run with: IMMICH_URL=https://... cargo test -p immich-core -- --ignored --nocapture
    #[tokio::test]
    #[ignore = "needs a real server"]
    async fn live_server() {
        let origin = std::env::var("IMMICH_URL").expect("IMMICH_URL");
        println!("{:?}", probe(&origin).await.expect("probe failed"));
    }
}
