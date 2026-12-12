//! Loopback-only (127.0.0.1) Builder MCP listener and per-session token manager.

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::Serialize;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::time::Duration;

#[derive(Debug, Serialize)]
pub struct BuilderMcpStatus {
    pub bind_host: &'static str,
    pub port: u16,
    pub auth_required: bool,
    pub running: bool,
    pub transport: &'static str,
    pub token_initialized: bool,
}

pub fn mint_loopback_session_token() -> Result<String, String> {
    let mut buf = [0u8; 32];
    getrandom::fill(&mut buf).map_err(|e| format!("RNG error: {e}"))?;
    Ok(URL_SAFE_NO_PAD.encode(buf))
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub fn spawn_loopback_health_server(token: String) -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| format!("Bind 127.0.0.1 failed: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Read local_addr failed: {e}"))?
        .port();

    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let mut s = stream;
            let _ = s.set_read_timeout(Some(Duration::from_secs(2)));
            let mut buf = [0u8; 2048];
            let n = s.read(&mut buf).unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]);
            let head = req.split("\r\n\r\n").next().unwrap_or_else(|| req.split("\n\n").next().unwrap_or(&req));
            let authed = head.lines().skip(1).any(|line| {
                let Some((name, value)) = line.split_once(':') else {
                    return false;
                };
                if !name.trim().eq_ignore_ascii_case("authorization") {
                    return false;
                }
                let mut parts = value.trim().splitn(2, char::is_whitespace);
                let Some(scheme) = parts.next() else {
                    return false;
                };
                let Some(supplied) = parts.next() else {
                    return false;
                };
                scheme.eq_ignore_ascii_case("bearer")
                    && constant_time_eq(supplied.trim().as_bytes(), token.as_bytes())
            });
            let (status, body) = if authed {
                ("200 OK", "{\"ok\":true,\"server\":\"resourzeus-builder\",\"bind\":\"127.0.0.1\"}")
            } else {
                ("401 Unauthorized", "{\"error\":\"Bearer token required\"}")
            };
            let reply = format!(
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = s.write_all(reply.as_bytes());
        }
    });

    Ok(port)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpStream;

    fn send_http(port: u16, auth_header: Option<&str>) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).expect("connect loopback");
        stream.set_read_timeout(Some(Duration::from_secs(2))).expect("timeout");
        let auth_line = auth_header.map(|h| format!("Authorization: {h}\r\n")).unwrap_or_default();
        let req = format!("GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\n{auth_line}\r\n");
        stream.write_all(req.as_bytes()).expect("write");
        let mut resp = String::new();
        let _ = stream.read_to_string(&mut resp);
        resp
    }

    #[test]
    fn mints_unique_tokens_and_enforces_case_sensitive_bearer_auth() {
        let a = mint_loopback_session_token().expect("token a");
        let b = mint_loopback_session_token().expect("token b");
        assert!(a.len() >= 43);
        assert_ne!(a, b);
        let port = spawn_loopback_health_server(a.clone()).expect("loopback listener");
        assert!(port > 0);

        let missing = send_http(port, None);
        assert!(missing.starts_with("HTTP/1.1 401 Unauthorized"), "got: {missing}");

        let wrong_case = format!("Bearer {}", a.to_ascii_lowercase());
        if wrong_case != format!("Bearer {a}") {
            let flipped = send_http(port, Some(&wrong_case));
            assert!(flipped.starts_with("HTTP/1.1 401 Unauthorized"), "got: {flipped}");
        }

        let valid = send_http(port, Some(&format!("Bearer {a}")));
        assert!(valid.starts_with("HTTP/1.1 200 OK"), "got: {valid}");
        assert!(valid.contains("resourzeus-builder"));
    }
}
