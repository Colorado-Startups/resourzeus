//! Resourzeus Desktop Tauri library: write-only keyring auth, isolated PR approval, and local Builder MCP listener.

mod builder_mcp;
mod cloudflare;
mod github;
mod oauth;

use std::sync::Mutex;
use tauri::{AppHandle, Manager, State, WindowEvent};

struct DesktopState {
    builder_session_token: Mutex<Option<String>>,
    builder_port: Mutex<Option<u16>>,
    pending_branch: Mutex<Option<String>>,
    last_decision: Mutex<Option<bool>>,
}

impl Default for DesktopState {
    fn default() -> Self {
        Self {
            builder_session_token: Mutex::new(None),
            builder_port: Mutex::new(None),
            pending_branch: Mutex::new(None),
            last_decision: Mutex::new(None),
        }
    }
}

#[tauri::command]
fn atlas_snapshot(pack: String) -> serde_json::Value {
    let (categories, regions, seeded): (&[&str], &[&str], &[(&str, &str, u32)]) = match pack.as_str() {
        "investors" => (
            &["pre-seed-angels", "seed-funds", "growth-equity", "grants-non-dilutive"],
            &["front-range", "statewide"],
            &[
                ("pre-seed-angels", "front-range", 2),
                ("seed-funds", "front-range", 1),
                ("growth-equity", "front-range", 1),
                ("grants-non-dilutive", "statewide", 1),
            ],
        ),
        "sponsors" => (
            &["venues-and-hosting", "food-and-hospitality", "cloud-and-tooling", "advisory-sponsors"],
            &["local", "statewide"],
            &[
                ("venues-and-hosting", "local", 2),
                ("food-and-hospitality", "local", 1),
                ("cloud-and-tooling", "statewide", 1),
                ("advisory-sponsors", "local", 1),
            ],
        ),
        "custom" => (
            &["guides", "tools", "communities"],
            &["statewide"],
            &[("guides", "statewide", 1)],
        ),
        "civic" => (
            &["public-services", "open-data-and-tech", "boards-and-engagement", "legal-and-voter-access"],
            &["city-center", "regional-counties", "statewide"],
            &[
                ("public-services", "city-center", 2),
                ("open-data-and-tech", "statewide", 1),
                ("boards-and-engagement", "regional-counties", 1),
                ("legal-and-voter-access", "city-center", 1),
            ],
        ),
        "nonprofits" => (
            &["fiscal-and-compliance", "capacity-building", "volunteer-and-coalitions", "philanthropy-and-giving"],
            &["metro", "rural", "statewide"],
            &[
                ("fiscal-and-compliance", "metro", 1),
                ("capacity-building", "statewide", 2),
                ("volunteer-and-coalitions", "rural", 1),
                ("philanthropy-and-giving", "metro", 1),
            ],
        ),
        "grants" => (
            &["federal-grants", "state-and-local-grants", "foundation-grants", "grant-readiness"],
            &["local-hubs", "statewide", "national"],
            &[
                ("federal-grants", "national", 2),
                ("state-and-local-grants", "statewide", 1),
                ("foundation-grants", "local-hubs", 1),
                ("grant-readiness", "local-hubs", 1),
            ],
        ),
        _ => (
            &["funding", "programs", "communities-and-spaces", "service-providers"],
            &["metro-central", "metro-north", "statewide"],
            &[
                ("funding", "metro-central", 1),
                ("programs", "metro-north", 2),
                ("communities-and-spaces", "metro-central", 1),
                ("communities-and-spaces", "metro-north", 1),
                ("service-providers", "statewide", 1),
            ],
        ),
    };
    let mut cells = Vec::with_capacity(categories.len() * regions.len());
    let mut bounties = Vec::new();
    let mut covered = 0usize;
    for category in categories {
        for region in regions {
            let count = seeded
                .iter()
                .find(|(c, r, _)| c == category && r == region)
                .map(|(_, _, n)| *n)
                .unwrap_or(0);
            if count > 0 {
                covered += 1;
            } else if bounties.len() < 4 {
                bounties.push(serde_json::json!({
                    "id": format!("gap-{category}-{region}"),
                    "title": format!("Add 1 {category} listing in {region}"),
                    "estimated_seconds": 60
                }));
            }
            let band = if count == 0 {
                "uncharted"
            } else if count < 3 {
                "seeded"
            } else {
                "illuminated"
            };
            cells.push(serde_json::json!({
                "category": category,
                "region": region,
                "count": count,
                "band": band
            }));
        }
    }
    let total_cells = cells.len();
    let pct = 20 + ((covered * 80) / total_cells);
    serde_json::json!({
        "pack": pack,
        "endowed_launch_percent": pct,
        "covered_cells": covered,
        "total_cells": total_cells,
        "shields": [
            { "id": "clean-atlas", "name": "Clean Atlas", "plain_label": "Duplicate audit", "passed": true },
            { "id": "live-beacon", "name": "Live Beacon", "plain_label": "Link freshness", "passed": true },
            { "id": "pure-scroll", "name": "Pure Scroll", "plain_label": "Safety & AI hygiene", "passed": true },
            { "id": "zero-fog", "name": "Zero Fog", "plain_label": "Coverage completeness", "passed": covered == total_cells },
            { "id": "pantheon-sync", "name": "Pantheon Sync", "plain_label": "MCP & Web quality", "passed": false }
        ],
        "coverage_cells": cells,
        "micro_bounties": bounties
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
    let mut token_guard = state
        .builder_session_token
        .lock()
        .map_err(|_| "State mutex poisoned".to_string())?;
    let mut port_guard = state
        .builder_port
        .lock()
        .map_err(|_| "State mutex poisoned".to_string())?;

    if token_guard.is_none() {
        let token = builder_mcp::mint_loopback_session_token()?;
        let port = builder_mcp::spawn_loopback_health_server(token.clone())?;
        *token_guard = Some(token);
        *port_guard = Some(port);
    }

    Ok(builder_mcp::BuilderMcpStatus {
        bind_host: "127.0.0.1",
        port: port_guard.unwrap_or(0),
        auth_required: true,
        running: port_guard.unwrap_or(0) > 0,
        transport: "streamable-http-loopback",
        token_initialized: token_guard.is_some(),
    })
}

const APPROVED_CLIENTS_MANIFEST: &str = include_str!("../../src/approved-clients.json");

#[tauri::command]
fn client_manifest_summary(directory_name: String) -> serde_json::Value {
    let manifest: serde_json::Value = serde_json::from_str(APPROVED_CLIENTS_MANIFEST)
        .unwrap_or_else(|_| serde_json::json!({ "clients": [], "skill_path": ".agents/skills/resourzeus/SKILL.md" }));
    let clients: Vec<String> = manifest["clients"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|item| item["id"].as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    let skill_path = manifest["skill_path"]
        .as_str()
        .unwrap_or(".agents/skills/resourzeus/SKILL.md");
    serde_json::json!({
        "directory": directory_name,
        "clients": clients,
        "skill_path": skill_path
    })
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
fn submit_approve_decision(
    window: tauri::WebviewWindow,
    app: AppHandle,
    state: State<'_, DesktopState>,
    approved: bool,
) -> Result<serde_json::Value, String> {
    if window.label() != "approve" {
        return Err("submit_approve_decision may only be called from the isolated approve window".into());
    }
    let branch = {
        let mut guard = state
            .pending_branch
            .lock()
            .map_err(|_| "State mutex poisoned".to_string())?;
        guard.take()
    };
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
    Ok(serde_json::json!({
        "ok": approved,
        "branch": branch,
        "status": if approved { "approved-preview-ready" } else { "cancelled" }
    }))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(DesktopState::default())
        .plugin(tauri_plugin_opener::init())
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "approve" {
                    api.prevent_close();
                    let _ = window.hide();
                } else if window.label() == "main" {
                    window.app_handle().exit(0);
                }
            }
        })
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn client_manifest_summary_loads_generated_registry_manifest() {
        let summary = client_manifest_summary("Demo Directory".to_string());
        let clients = summary["clients"].as_array().expect("clients array");
        assert!(clients.len() >= 8);
        assert!(clients.iter().any(|c| c == "claude"));
        assert!(clients.iter().any(|c| c == "antigravity"));
        assert_eq!(summary["skill_path"].as_str(), Some(".agents/skills/resourzeus/SKILL.md"));
    }

    #[test]
    fn atlas_snapshot_emits_pack_specific_cells_and_bounties() {
        for (pack, expected_total, expected_cat) in [
            ("startups", 12usize, "funding"),
            ("investors", 8usize, "pre-seed-angels"),
            ("sponsors", 8usize, "venues-and-hosting"),
            ("custom", 3usize, "guides"),
            ("civic", 12usize, "public-services"),
            ("nonprofits", 12usize, "fiscal-and-compliance"),
            ("grants", 12usize, "federal-grants"),
        ] {
            let snap = atlas_snapshot(pack.to_string());
            let cells = snap["coverage_cells"].as_array().expect("cells array");
            assert_eq!(cells.len(), expected_total, "pack {pack} total cells");
            assert_eq!(snap["total_cells"].as_u64(), Some(expected_total as u64));
            assert!(cells.iter().any(|c| c["category"] == expected_cat));
            assert!(cells.iter().any(|c| c["count"] == 0 && c["band"] == "uncharted"));
            assert!(!snap["micro_bounties"].as_array().expect("bounties").is_empty());
        }
    }
}
