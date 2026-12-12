//! Loopback-only (127.0.0.1) Builder MCP session token and status manager.

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct BuilderMcpStatus {
    pub bind_host: &'static str,
    pub auth_required: bool,
    pub transport: &'static str,
    pub token_initialized: bool,
}

pub fn mint_loopback_session_token() -> Result<String, String> {
    let mut buf = [0u8; 32];
    getrandom::fill(&mut buf).map_err(|e| format!("RNG error: {e}"))?;
    Ok(URL_SAFE_NO_PAD.encode(buf))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mints_unique_high_entropy_loopback_tokens() {
        let a = mint_loopback_session_token().expect("token a");
        let b = mint_loopback_session_token().expect("token b");
        assert!(a.len() >= 43);
        assert_ne!(a, b);
    }
}
