use std::io::{self, BufRead, Write};
use std::path::PathBuf;

use velox_core::db::VeloxDatabase;
use velox_mcp::{McpJsonRpcRequest, VeloxMcpServer};

fn main() {
    let db_path = std::env::var("VELOX_DB_PATH")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("./velox-browser.sqlite"));
    let db = VeloxDatabase::open_file(&db_path).expect("Failed to open Velox SQLite database");
    let client_id = std::env::var("VELOX_MCP_CLIENT").unwrap_or_else(|_| "claude_desktop".to_string());
    let server = VeloxMcpServer::new(db, None);

    let stdin = io::stdin();
    let mut stdout = io::stdout();
    for line in stdin.lock().lines().map_while(Result::ok) {
        if line.trim().is_empty() {
            continue;
        }
        if let Ok(req) = serde_json::from_str::<McpJsonRpcRequest>(&line) {
            let resp = server.handle_json_rpc(&req, &client_id);
            if let Ok(out) = serde_json::to_string(&resp) {
                let _ = writeln!(stdout, "{out}");
                let _ = stdout.flush();
            }
        }
    }
}
