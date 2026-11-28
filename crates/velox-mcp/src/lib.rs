use std::collections::HashSet;
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use velox_core::chrono::{ChronoGitEngine, SessionBranchTabItem};
use velox_core::db::VeloxDatabase;
use velox_core::memory::hybrid_search_rrf;
use velox_core::privacy::{redact_sensitive_text, sanitize_html_to_clean_text};
use velox_core::types::McpClientGrantRecord;

#[derive(Debug, Clone, Deserialize)]
pub struct McpJsonRpcRequest {
    pub jsonrpc: String,
    pub id: Option<Value>,
    pub method: String,
    #[serde(default)]
    pub params: Option<Value>,
}

#[derive(Debug, Clone, Serialize)]
pub struct McpJsonRpcResponse {
    pub jsonrpc: String,
    pub id: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<McpJsonRpcError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct McpJsonRpcError {
    pub code: i64,
    pub message: String,
}

pub trait LivePageProvider: Send + Sync {
    fn get_html_or_text(&self, tab_id: &str) -> Option<String>;
}

pub struct VeloxMcpServer {
    db: VeloxDatabase,
    page_provider: Option<Box<dyn LivePageProvider>>,
}

impl VeloxMcpServer {
    pub fn new(db: VeloxDatabase, page_provider: Option<Box<dyn LivePageProvider>>) -> Self {
        Self { db, page_provider }
    }

    pub fn grant_client(
        &self,
        client_id: &str,
        client_name: &str,
        allowed_spaces: &[&str],
        allow_shadow_swarm: bool,
    ) -> Result<(), String> {
        let spaces_json = serde_json::to_string(allowed_spaces).map_err(|e| e.to_string())?;
        let token_ref = format!("velox.mcp.{client_id}");
        self.db
            .with_conn(|conn| {
                conn.execute(
                    "INSERT INTO mcp_client_grants (client_id,client_name,allowed_spaces_json,allow_shadow_swarm,token_keychain_ref,last_called_at,revoked_at)
                     VALUES (?1,?2,?3,?4,?5,NULL,NULL)
                     ON CONFLICT(client_id) DO UPDATE SET
                       client_name=excluded.client_name, allowed_spaces_json=excluded.allowed_spaces_json,
                       allow_shadow_swarm=excluded.allow_shadow_swarm, revoked_at=NULL",
                    params![client_id, client_name, spaces_json, i64::from(allow_shadow_swarm), token_ref],
                )
                .map_err(|e| velox_core::error::VeloxError::from_code("DB_ERROR", Some(&e.to_string())))?;
                Ok(())
            })
            .map_err(|e| e.to_string())
    }

    pub fn revoke_client(&self, client_id: &str, revoked_at_ms: i64) -> Result<(), String> {
        self.db
            .with_conn(|conn| {
                conn.execute(
                    "UPDATE mcp_client_grants SET revoked_at=?2 WHERE client_id=?1",
                    params![client_id, revoked_at_ms],
                )
                .map_err(|e| velox_core::error::VeloxError::from_code("DB_ERROR", Some(&e.to_string())))?;
                Ok(())
            })
            .map_err(|e| e.to_string())
    }

    pub fn list_grants(&self) -> Result<Vec<McpClientGrantRecord>, String> {
        self.db
            .with_conn(|conn| {
                let mut stmt = conn
                    .prepare("SELECT client_id,client_name,allowed_spaces_json,allow_shadow_swarm,token_keychain_ref,last_called_at,revoked_at FROM mcp_client_grants ORDER BY client_name ASC")
                    .map_err(|e| velox_core::error::VeloxError::from_code("DB_ERROR", Some(&e.to_string())))?;
                let rows = stmt
                    .query_map([], |r| {
                        Ok(McpClientGrantRecord {
                            client_id: r.get(0)?,
                            client_name: r.get(1)?,
                            allowed_spaces_json: r.get(2)?,
                            allow_shadow_swarm: r.get(3)?,
                            token_keychain_ref: r.get(4)?,
                            last_called_at: r.get(5)?,
                            revoked_at: r.get(6)?,
                        })
                    })
                    .map_err(|e| velox_core::error::VeloxError::from_code("DB_ERROR", Some(&e.to_string())))?;
                rows.collect::<Result<Vec<_>, _>>()
                    .map_err(|e| velox_core::error::VeloxError::from_code("DB_ERROR", Some(&e.to_string())))
            })
            .map_err(|e| e.to_string())
    }

    pub fn handle_json_rpc(&self, req: &McpJsonRpcRequest, client_id: &str) -> McpJsonRpcResponse {
        let req_id = req.id.clone().unwrap_or(Value::Null);
        if req.method == "initialize" {
            return McpJsonRpcResponse {
                jsonrpc: "2.0".to_string(),
                id: req_id,
                result: Some(json!({
                    "protocolVersion": "2025-03-26",
                    "serverInfo": { "name": "velox-mcp", "version": "0.1.0" },
                    "capabilities": { "tools": {} }
                })),
                error: None,
            };
        }

        let grant: Option<McpClientGrantRecord> = self
            .db
            .with_conn(|conn| {
                conn.query_row(
                    "SELECT client_id,client_name,allowed_spaces_json,allow_shadow_swarm,token_keychain_ref,last_called_at,revoked_at FROM mcp_client_grants WHERE client_id=?1",
                    params![client_id],
                    |r| {
                        Ok(McpClientGrantRecord {
                            client_id: r.get(0)?,
                            client_name: r.get(1)?,
                            allowed_spaces_json: r.get(2)?,
                            allow_shadow_swarm: r.get(3)?,
                            token_keychain_ref: r.get(4)?,
                            last_called_at: r.get(5)?,
                            revoked_at: r.get(6)?,
                        })
                    },
                )
                .optional()
                .map_err(|e| velox_core::error::VeloxError::from_code("DB_ERROR", Some(&e.to_string())))
            })
            .ok()
            .flatten();

        let Some(grant) = grant else {
            return err_resp(req_id, -32001, "MCP client unauthorized or missing grant.");
        };
        if grant.revoked_at.is_some() {
            return err_resp(req_id, -32001, "MCP client grant has been revoked.");
        }

        let allowed_spaces: HashSet<String> = serde_json::from_str::<Vec<String>>(&grant.allowed_spaces_json)
            .unwrap_or_default()
            .into_iter()
            .collect();

        if req.method == "tools/list" {
            return McpJsonRpcResponse {
                jsonrpc: "2.0".to_string(),
                id: req_id,
                result: Some(json!({
                    "tools": [
                        { "name": "velox.list_tabs", "description": "Liệt kê các tab trong Space được cấp quyền." },
                        { "name": "velox.read_clean_page", "description": "Đọc nội dung sạch của tab (đã lọc DOM ẩn và che PII)." },
                        { "name": "velox.search_memory", "description": "Tìm kiếm lai FTS5 + Int8 Vector trong không gian được cấp quyền." },
                        { "name": "velox.diff_snapshots", "description": "Chạy Myers Diff so sánh 2 bản chụp ChronoGit." },
                        { "name": "velox.create_branch", "description": "Tạo nhánh phiên làm việc Session Branching DAG." },
                        { "name": "velox.shadow_research", "description": "Tổng hợp đọc sạch nhiều tab trong Space (yêu cầu quyền allow_shadow_swarm)." }
                    ]
                })),
                error: None,
            };
        }

        if req.method == "tools/call" {
            let params_val = req.params.as_ref().unwrap_or(&Value::Null);
            let tool = params_val["name"].as_str().unwrap_or("");
            let args = &params_val["arguments"];
            match self.execute_tool(tool, args, &allowed_spaces, grant.allow_shadow_swarm == 1) {
                Ok(payload) => {
                    let called_at = SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .map(|d| d.as_millis() as i64)
                        .unwrap_or(0);
                    let _ = self.db.with_conn(|conn| {
                        conn.execute(
                            "UPDATE mcp_client_grants SET last_called_at=?2 WHERE client_id=?1",
                            params![client_id, called_at],
                        )
                        .map_err(|e| velox_core::error::VeloxError::from_code("DB_ERROR", Some(&e.to_string())))
                    });
                    McpJsonRpcResponse {
                        jsonrpc: "2.0".to_string(),
                        id: req_id,
                        result: Some(json!({
                            "content": [{ "type": "text", "text": serde_json::to_string(&payload).unwrap_or_default() }]
                        })),
                        error: None,
                    }
                }
                Err(msg) => err_resp(req_id, -32002, &msg),
            }
        } else {
            err_resp(req_id, -32601, &format!("Method not found: {}", req.method))
        }
    }

    fn execute_tool(
        &self,
        tool: &str,
        args: &Value,
        allowed_spaces: &HashSet<String>,
        allow_shadow_swarm: bool,
    ) -> Result<Value, String> {
        match tool {
            "velox.list_tabs" => {
                let space_id = args["spaceId"].as_str();
                if let Some(sid) = space_id {
                    if !allowed_spaces.contains(sid) {
                        return Err(format!("MCP_SPACE_DENIED: Space {sid} không có quyền."));
                    }
                }
                let tabs = self.db.list_tabs_by_space(space_id).map_err(|e| e.to_string())?;
                let filtered: Vec<_> = tabs
                    .into_iter()
                    .filter(|t| allowed_spaces.contains(&t.space_id))
                    .collect();
                serde_json::to_value(filtered).map_err(|e| e.to_string())
            }
            "velox.read_clean_page" => {
                let tab_id = args["tabId"].as_str().unwrap_or("");
                let tabs = self.db.list_tabs_by_space(None).map_err(|e| e.to_string())?;
                let tab = tabs
                    .into_iter()
                    .find(|t| t.id == tab_id)
                    .ok_or_else(|| format!("Tab not found: {tab_id}"))?;
                if !allowed_spaces.contains(&tab.space_id) {
                    return Err(format!("MCP_SPACE_DENIED: Tab thuộc Space {} bị khoá.", tab.space_id));
                }
                if self.db.is_domain_ai_excluded(&tab.url).map_err(|e| e.to_string())? {
                    return Err(format!("AI_DOMAIN_EXCLUDED: {}", tab.url));
                }
                let raw = self
                    .page_provider
                    .as_ref()
                    .and_then(|p| p.get_html_or_text(&tab.id))
                    .or(tab.cached_summary.clone())
                    .unwrap_or_else(|| tab.title.clone());
                let clean = sanitize_html_to_clean_text(&raw);
                let red = redact_sensitive_text(&clean, true);
                Ok(json!({
                    "tabId": tab.id,
                    "url": tab.url,
                    "title": tab.title,
                    "cleanText": red.redacted_text,
                    "redactedCount": red.redacted_count
                }))
            }
            "velox.search_memory" => {
                let query = args["query"].as_str().unwrap_or("");
                let limit = args["limit"].as_u64().unwrap_or(8) as usize;
                let allowed_vec: Vec<String> = allowed_spaces.iter().cloned().collect();
                if allowed_vec.is_empty() {
                    return Ok(json!([]));
                }
                let allowed_pages: HashSet<String> = self
                    .db
                    .with_conn(|conn| {
                        let placeholders = (1..=allowed_vec.len())
                            .map(|i| format!("?{i}"))
                            .collect::<Vec<_>>()
                            .join(",");
                        let sql = format!("SELECT DISTINCT page_id FROM history_visits WHERE space_id IN ({placeholders})");
                        let mut stmt = conn.prepare(&sql).map_err(|e| {
                            velox_core::error::VeloxError::from_code("DB_ERROR", Some(&e.to_string()))
                        })?;
                        let rows = stmt
                            .query_map(rusqlite::params_from_iter(allowed_vec.iter()), |r| r.get::<_, String>(0))
                            .map_err(|e| {
                                velox_core::error::VeloxError::from_code("DB_ERROR", Some(&e.to_string()))
                            })?;
                        let mut out = HashSet::new();
                        for pid in rows {
                            out.insert(pid.map_err(|e| {
                                velox_core::error::VeloxError::from_code("DB_ERROR", Some(&e.to_string()))
                            })?);
                        }
                        Ok(out)
                    })
                    .map_err(|e| e.to_string())?;

                let hits = hybrid_search_rrf(&self.db, query, limit * 3).map_err(|e| e.to_string())?;
                let safe_hits: Vec<_> = hits
                    .into_iter()
                    .filter(|h| {
                        allowed_pages.contains(&h.page_id)
                            && !self.db.is_domain_ai_excluded(&h.url).unwrap_or(true)
                    })
                    .take(limit)
                    .collect();
                serde_json::to_value(safe_hits).map_err(|e| e.to_string())
            }
            "velox.diff_snapshots" => {
                let older = args["olderSnapshotId"].as_str().unwrap_or("");
                let newer = args["newerSnapshotId"].as_str().unwrap_or("");
                let snaps = self
                    .db
                    .with_conn(|conn| {
                        let mut stmt = conn
                            .prepare("SELECT id, page_id, url FROM chrono_snapshots WHERE id IN (?1,?2)")
                            .map_err(|e| {
                                velox_core::error::VeloxError::from_code("DB_ERROR", Some(&e.to_string()))
                            })?;
                        let rows = stmt
                            .query_map(params![older, newer], |r| {
                                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))
                            })
                            .map_err(|e| {
                                velox_core::error::VeloxError::from_code("DB_ERROR", Some(&e.to_string()))
                            })?;
                        rows.collect::<Result<Vec<_>, _>>().map_err(|e| {
                            velox_core::error::VeloxError::from_code("DB_ERROR", Some(&e.to_string()))
                        })
                    })
                    .map_err(|e| e.to_string())?;

                for (sid, pid, url) in snaps {
                    if self.db.is_domain_ai_excluded(&url).map_err(|e| e.to_string())? {
                        return Err(format!("AI_DOMAIN_EXCLUDED: {url}"));
                    }
                    let spaces: Vec<Option<String>> = self
                        .db
                        .with_conn(|conn| {
                            let mut stmt = conn
                                .prepare("SELECT space_id FROM history_visits WHERE page_id=?1")
                                .map_err(|e| {
                                    velox_core::error::VeloxError::from_code("DB_ERROR", Some(&e.to_string()))
                                })?;
                            let rows = stmt
                                .query_map(params![pid], |r| r.get::<_, Option<String>>(0))
                                .map_err(|e| {
                                    velox_core::error::VeloxError::from_code("DB_ERROR", Some(&e.to_string()))
                                })?;
                            rows.collect::<Result<Vec<_>, _>>().map_err(|e| {
                                velox_core::error::VeloxError::from_code("DB_ERROR", Some(&e.to_string()))
                            })
                        })
                        .map_err(|e| e.to_string())?;
                    if !spaces.iter().any(|sp| sp.as_ref().is_some_and(|s| allowed_spaces.contains(s))) {
                        return Err(format!("MCP_SPACE_DENIED: Snapshot {sid} thuộc Space bị khoá."));
                    }
                }
                let diff = ChronoGitEngine::new(&self.db)
                    .diff_snapshots(older, newer)
                    .map_err(|e| e.to_string())?;
                serde_json::to_value(diff).map_err(|e| e.to_string())
            }
            "velox.create_branch" => {
                let space_id = args["spaceId"].as_str().unwrap_or("");
                let branch_name = args["branchName"].as_str().unwrap_or("mcp-branch");
                if !allowed_spaces.contains(space_id) {
                    return Err(format!("MCP_SPACE_DENIED: Space {space_id} bị khoá."));
                }
                let tabs = self
                    .db
                    .list_tabs_by_space(Some(space_id))
                    .map_err(|e| e.to_string())?
                    .into_iter()
                    .map(|t| SessionBranchTabItem {
                        url: t.url,
                        title: t.title,
                        scroll_y: t.scroll_y,
                    })
                    .collect::<Vec<_>>();
                let br = ChronoGitEngine::new(&self.db)
                    .create_branch(space_id, branch_name, None, &tabs, 0)
                    .map_err(|e| e.to_string())?;
                serde_json::to_value(br).map_err(|e| e.to_string())
            }
            "velox.shadow_research" => {
                if !allow_shadow_swarm {
                    return Err("MCP_SHADOW_DENIED: Client chưa được cấp quyền shadow_research.".into());
                }
                let space_id = args["spaceId"].as_str().unwrap_or("");
                if !allowed_spaces.contains(space_id) {
                    return Err(format!("MCP_SPACE_DENIED: Space {space_id} bị khoá."));
                }
                let tabs = self.db.list_tabs_by_space(Some(space_id)).map_err(|e| e.to_string())?;
                let mut digests = Vec::new();
                for t in tabs.into_iter().filter(|t| t.is_frozen == 0).take(5) {
                    if self.db.is_domain_ai_excluded(&t.url).unwrap_or(true) {
                        continue;
                    }
                    let raw = self
                        .page_provider
                        .as_ref()
                        .and_then(|p| p.get_html_or_text(&t.id))
                        .or(t.cached_summary.clone())
                        .unwrap_or_else(|| t.title.clone());
                    let clean = sanitize_html_to_clean_text(&raw);
                    let red = redact_sensitive_text(&clean, true);
                    digests.push(json!({
                        "tabId": t.id,
                        "url": t.url,
                        "title": t.title,
                        "cleanExcerpt": red.redacted_text.chars().take(400).collect::<String>(),
                        "redactedCount": red.redacted_count
                    }));
                }
                Ok(json!({ "spaceId": space_id, "digests": digests }))
            }
            _ => Err(format!("Unknown tool: {tool}")),
        }
    }
}

fn err_resp(id: Value, code: i64, message: &str) -> McpJsonRpcResponse {
    McpJsonRpcResponse {
        jsonrpc: "2.0".to_string(),
        id,
        result: None,
        error: Some(McpJsonRpcError {
            code,
            message: message.to_string(),
        }),
    }
}
