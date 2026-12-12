//! Cloudflare $0 Static Assets + Workers deployment readiness helpers.

use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct CloudflareAuthStatus {
    pub connected: bool,
    pub free_tier_target: &'static str,
}

pub fn validate_worker_name(name: &str) -> Result<(), String> {
    let trimmed = name.trim();
    if trimmed.len() < 3 || trimmed.len() > 63 {
        return Err("Worker name must be 3 to 63 characters".into());
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    {
        return Err("Worker name may contain lowercase letters, digits, and hyphens only".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_worker_naming() {
        assert!(validate_worker_name("resourzeus-demo").is_ok());
        assert!(validate_worker_name("Bad Worker").is_err());
    }
}
