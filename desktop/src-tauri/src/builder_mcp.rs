//! Loopback-only (127.0.0.1) Builder MCP listener and per-session token manager.

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::Serialize;
use std::io::{Read, Write};
use std::net::TcpListener;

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
            let mut buf = [0u8; 2048];
            let n = s.read(&mut buf).unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]);
            let expected = format!("authorization: bearer {token}");
            let authed = req
                .lines()
                .any(|line| constant_time_eq(line.trim().to_ascii_lowercase().as_bytes(), expected.to_ascii_lowercase().as_bytes()));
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

    #[test]
    fn mints_unique_tokens_and_binds_loopback_listener() {
        let a = mint_loopback_session_token().expect("token a");
        let b = mint_loopback_session_token().expect("token b");
        assert!(a.len() >= 43);
        assert_ne!(a, b);
        let port = spawn_loopback_health_server(a).expect("loopback listener");
        assert!(port > 0);
    }
}
