//! GitHub repository safety validators and Device Flow status helpers.

use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct GitHubAuthStatus {
    pub connected: bool,
    pub mode: &'static str,
}

pub fn validate_target_repository(repo: &str) -> Result<(), String> {
    let trimmed = repo.trim();
    let Some((owner, name)) = trimmed.split_once('/') else {
        return Err("Repository must use owner/name format".into());
    };
    if owner.is_empty() || name.is_empty() || name.contains('/') {
        return Err("Repository must use owner/name format".into());
    }
    if owner.eq_ignore_ascii_case("soulcraft-org") {
        return Err("Publishing to SoulCraft-Org repositories is blocked".into());
    }
    Ok(())
}

pub fn validate_feature_branch(branch: &str) -> Result<(), String> {
    let trimmed = branch.trim();
    if trimmed.is_empty() || trimmed == "main" || trimmed == "master" {
        return Err("Direct pushes to main or master are blocked".into());
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '/' || c == '-' || c == '_')
    {
        return Err("Feature branch contains disallowed characters".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_main_branch_and_restricted_org() {
        assert!(validate_feature_branch("feat/add-resources").is_ok());
        assert!(validate_feature_branch("main").is_err());
        assert!(validate_feature_branch("master").is_err());
        assert!(validate_target_repository("Colorado-Startups/resourzeus").is_ok());
        assert!(validate_target_repository("SoulCraft-Org/bastion").is_err());
    }
}
