//! Write-only OS keyring and PKCE helpers. Raw bearer tokens never return to the WebView.

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use sha2::{Digest, Sha256};

pub const KEYRING_SERVICE: &str = "org.coloradostartups.resourzeus";
const ALLOWED_SECRET_NAMES: [&str; 2] = ["github-token", "cloudflare-token"];
const ALLOWED_OAUTH_HOSTS: [&str; 4] = [
    "github.com",
    "api.github.com",
    "dash.cloudflare.com",
    "api.cloudflare.com",
];

pub fn validate_secret_name(name: &str) -> Result<(), String> {
    if ALLOWED_SECRET_NAMES.contains(&name) {
        Ok(())
    } else {
        Err(format!("Unsupported secret slot: {name}"))
    }
}

pub fn store_secret_write_only(name: &str, value: &str) -> Result<(), String> {
    validate_secret_name(name)?;
    if value.trim().is_empty() {
        return Err("Secret value cannot be empty".into());
    }
    let entry = keyring::Entry::new(KEYRING_SERVICE, name).map_err(|e| e.to_string())?;
    entry.set_password(value).map_err(|e| e.to_string())
}

pub fn secret_present(name: &str) -> Result<bool, String> {
    validate_secret_name(name)?;
    let entry = keyring::Entry::new(KEYRING_SERVICE, name).map_err(|e| e.to_string())?;
    Ok(entry.get_password().is_ok())
}

pub fn validate_oauth_endpoint(raw: &str) -> Result<url::Url, String> {
    let parsed = url::Url::parse(raw).map_err(|e| format!("Invalid URL: {e}"))?;
    if parsed.scheme() != "https" {
        return Err("OAuth endpoints must use https".into());
    }
    let host = parsed.host_str().unwrap_or_default().to_ascii_lowercase();
    if !ALLOWED_OAUTH_HOSTS.contains(&host.as_str()) {
        return Err(format!("Blocked non-allowlisted OAuth host: {host}"));
    }
    Ok(parsed)
}

pub fn generate_pkce_pair() -> Result<(String, String), String> {
    let mut entropy = [0u8; 32];
    getrandom::fill(&mut entropy).map_err(|e| format!("RNG error: {e}"))?;
    let verifier = URL_SAFE_NO_PAD.encode(entropy);
    let digest = Sha256::digest(verifier.as_bytes());
    let challenge = URL_SAFE_NO_PAD.encode(digest);
    Ok((verifier, challenge))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_allowlisted_secret_slots_and_https_hosts() {
        assert!(validate_secret_name("github-token").is_ok());
        assert!(validate_secret_name("arbitrary-key").is_err());
        assert!(validate_oauth_endpoint("https://github.com/login/device/code").is_ok());
        assert!(validate_oauth_endpoint("http://github.com/login/device/code").is_err());
        assert!(validate_oauth_endpoint("https://127.0.0.1/steal").is_err());
    }

    #[test]
    fn generates_valid_s256_pkce_pair() {
        let (verifier, challenge) = generate_pkce_pair().expect("pkce pair");
        assert!(verifier.len() >= 43);
        assert_ne!(verifier, challenge);
    }
}
