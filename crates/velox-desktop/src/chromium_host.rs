use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::sync::atomic::{AtomicUsize, Ordering};

use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message;
use velox_core::shield::VeloxShieldEngine;

#[derive(Debug, Clone)]
pub struct ChromiumLaunchConfig {
    pub binary_path: PathBuf,
    pub profile_dir: PathBuf,
    pub app_url: String,
    pub debug_port: u16,
}

pub fn discover_chromium_binary() -> Option<PathBuf> {
    if let Ok(env_bin) = std::env::var("VELOX_CHROMIUM_BIN") {
        let p = PathBuf::from(env_bin);
        if p.exists() {
            return Some(p);
        }
    }
    let candidates = [
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Chromium.app/Contents/MacOS/Chromium",
        "/usr/bin/google-chrome",
        "/usr/bin/chromium",
    ];
    for c in candidates {
        let p = PathBuf::from(c);
        if p.exists() {
            return Some(p);
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        let pw_root = PathBuf::from(home).join("Library/Caches/ms-playwright");
        if let Ok(entries) = std::fs::read_dir(pw_root) {
            for e in entries.flatten() {
                let p = e.path().join("chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing");
                if p.exists() {
                    return Some(p);
                }
            }
        }
    }
    None
}

/// Spawns Native Chromium with isolated Space profile and attaches over CDP WebSocket
/// to intercept & prune ad/tracker requests using `VeloxShieldEngine` (<= 40us Rust L2 Bloom).
pub fn spawn_chromium_app_window(cfg: &ChromiumLaunchConfig) -> std::io::Result<Child> {
    std::fs::create_dir_all(&cfg.profile_dir)?;
    Command::new(&cfg.binary_path)
        .arg(format!("--user-data-dir={}", cfg.profile_dir.display()))
        .arg(format!("--remote-debugging-port={}", cfg.debug_port))
        .arg(format!("--app={}", cfg.app_url))
        .arg("--no-first-run")
        .arg("--no-default-browser-check")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
}

pub async fn attach_cdp_shield_interceptor(
    ws_url: &str,
    shield: Arc<VeloxShieldEngine>,
    blocked_counter: Arc<AtomicUsize>,
    _active_urls: Arc<Mutex<Vec<String>>>,
) -> Result<(), String> {
    let (mut ws, _) = connect_async(ws_url).await.map_err(|e| e.to_string())?;
    ws.send(Message::Text(
        json!({ "id": 1, "method": "Fetch.enable", "params": { "patterns": [{ "urlPattern": "*" }] } })
            .to_string()
            .into(),
    ))
    .await
    .map_err(|e| e.to_string())?;

    let mut next_id = 2u64;
    while let Some(msg) = ws.next().await {
        let Ok(Message::Text(txt)) = msg else { continue };
        let Ok(val) = serde_json::from_str::<Value>(&txt) else { continue };
        if val["method"] == "Fetch.requestPaused" {
            let req_id = val["params"]["requestId"].as_str().unwrap_or("");
            let url = val["params"]["request"]["url"].as_str().unwrap_or("");
            let matched = shield.match_request(url, None);
            next_id += 1;
            let cmd = if matched.blocked {
                blocked_counter.fetch_add(1, Ordering::Relaxed);
                json!({
                    "id": next_id,
                    "method": "Fetch.failRequest",
                    "params": { "requestId": req_id, "errorReason": "BlockedByClient" }
                })
            } else {
                json!({
                    "id": next_id,
                    "method": "Fetch.continueRequest",
                    "params": { "requestId": req_id }
                })
            };
            let _ = ws.send(Message::Text(cmd.to_string().into())).await;
        }
    }
    Ok(())
}

/// Optional CEF Chrome-Runtime scaffolding (`--features cef-runtime`) for full C-API embedding
/// of `CEF_RUNTIME_STYLE_CHROME` with extensions support.
#[cfg(feature = "cef-runtime")]
pub mod cef_runtime_host {
    use cef::sys::cef_runtime_style_t;
    pub fn preferred_runtime_style() -> cef_runtime_style_t {
        cef_runtime_style_t::CEF_RUNTIME_STYLE_CHROME
    }
}

pub fn default_profile_path(base: &Path, space_id: &str) -> PathBuf {
    base.join("profiles").join(space_id)
}
