//! Resourzeus Desktop Tauri library: write-only keyring auth, isolated PR approval, and local Builder MCP status.

mod builder_mcp;
mod cloudflare;
mod github;
mod oauth;

use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};

struct DesktopState {
    _github_session_ok: Mutex<bool>,
    _cloudflare_session_ok: Mutex<bool>,
    builder_session_token: Mutex<Option<String>>,
    pending_branch: Mutex<Option<String>>,
    last_decision: Mutex<Option<bool>>,
}

impl Default for DesktopState {
    fn default() -> Self {
        Self {
            _github_session_ok: Mutex::new(false),
            _cloudflare_session_ok: Mutex::new(false),
            builder_session_token: Mutex::new(None),
            pending_branch: Mutex::new(None),
            last_decision: Mutex::new(None),
        }
    }
}

#[tauri::command]
fn atlas_snapshot(pack: String) -> serde_json::Value {
    serde_json::json!({
        "pack": pack,
        "endowed_launch_percent": 53,
        "covered_cells": 5,
        "total_cells": 12,
        "shields": [
            { "id": "clean-atlas", "name": "Clean Atlas", "plain_label": "Duplicate audit", "passed": true },
            { "id": "live-beacon", "name": "Live Beacon", "plain_label": "Link freshness", "passed": true },
            { "id": "pure-scroll", "name": "Pure Scroll", "plain_label": "Safety & AI hygiene", "passed": true },
            { "id": "zero-fog", "name": "Zero Fog", "plain_label": "Coverage completeness", "passed": false },
            { "id": "pantheon-sync", "name": "Pantheon Sync", "plain_label": "MCP & Web quality", "passed": false }
        ]
    })
}

#[tauri::command]
fn github_auth_status() -> github::GitHubAuthStatus {
    let connected = oauth::secret_present("github-token").unwrap_or(false);
    github::GitHubAuthStatus {
        connected,
        mode: "device-flow-keyring",
    }
}

#[tauri::command]
fn cloudflare_auth_status() -> cloudflare::CloudflareAuthStatus {
    let connected = oauth::secret_present("cloudflare-token").unwrap_or(false);
    cloudflare::CloudflareAuthStatus {
        connected,
        free_tier_target: "workers-static-assets-cdn",
    }
}

#[tauri::command]
fn start_builder_mcp(state: State<'_, DesktopState>) -> Result<builder_mcp::BuilderMcpStatus, String> {
    let mut guard = state
        .builder_session_token
        .lock()
        .map_err(|_| "State mutex poisoned".to_string())?;
    if guard.is_none() {
        *guard = Some(builder_mcp::mint_loopback_session_token()?);
    }
    Ok(builder_mcp::BuilderMcpStatus {
        bind_host: "127.0.0.1",
        auth_required: true,
        transport: "streamable-http-loopback",
        token_initialized: guard.is_some(),
    })
}

#[tauri::command]
fn client_manifest_summary(directory_name: String) -> serde_json::Value {
    serde_json::json!({
        "directory": directory_name,
        "clients": [
            "claude-desktop",
            "claude-code",
            "gemini-cli",
            "antigravity",
            "copilot-vscode",
            "copilot-m365",
            "opencode",
            "devin",
            "zed",
            "goose"
        ],
        "skill_path": ".agents/skills/resourzeus/SKILL.md"
    })
}

#[tauri::command]
fn open_approve_window(
    app: AppHandle,
    state: State<'_, DesktopState>,
    branch: String,
) -> Result<(), String> {
    github::validate_feature_branch(&branch)?;
    {
        let mut b = state
            .pending_branch
            .lock()
            .map_err(|_| "State mutex poisoned".to_string())?;
        *b = Some(branch);
    }
    if let Some(win) = app.get_webview_window("approve") {
        win.show().map_err(|e| e.to_string())?;
        win.set_focus().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn validate_ship_target(repo: String, branch: String, worker_name: String) -> Result<serde_json::Value, String> {
    github::validate_target_repository(&repo)?;
    github::validate_feature_branch(&branch)?;
    cloudflare::validate_worker_name(&worker_name)?;
    let endpoint = oauth::validate_oauth_endpoint("https://github.com/login/device/code")?;
    let (_verifier, challenge) = oauth::generate_pkce_pair()?;
    Ok(serde_json::json!({
        "repo": repo,
        "branch": branch,
        "worker": worker_name,
        "oauth_host": endpoint.host_str().unwrap_or_default(),
        "pkce_challenge_ready": !challenge.is_empty(),
    }))
}

#[tauri::command]
fn store_keyring_secret(slot: String, secret_value: String) -> Result<bool, String> {
    oauth::store_secret_write_only(&slot, &secret_value)?;
    Ok(true)
}

#[tauri::command]
fn submit_approve_decision(
    app: AppHandle,
    state: State<'_, DesktopState>,
    approved: bool,
) -> Result<serde_json::Value, String> {
    {
        let mut decision = state
            .last_decision
            .lock()
            .map_err(|_| "State mutex poisoned".to_string())?;
        *decision = Some(approved);
    }
    if let Some(win) = app.get_webview_window("approve") {
        let _ = win.hide();
    }
    Ok(serde_json::json!({ "ok": approved }))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(DesktopState::default())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            atlas_snapshot,
            github_auth_status,
            cloudflare_auth_status,
            start_builder_mcp,
            client_manifest_summary,
            validate_ship_target,
            store_keyring_secret,
            open_approve_window,
            submit_approve_decision
        ])
        .run(tauri::generate_context!())
        .expect("error while running Resourzeus Desktop");
}
