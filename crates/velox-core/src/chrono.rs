use std::collections::HashSet;

use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use similar::{ChangeTag, TextDiff};
use uuid::Uuid;

use crate::db::VeloxDatabase;
use crate::error::VeloxError;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiffHunkLine {
    pub kind: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionBranchTabItem {
    pub url: String,
    pub title: String,
    pub scroll_y: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionBranchRecord {
    pub id: String,
    pub space_id: String,
    pub parent_branch_id: Option<String>,
    pub branch_name: String,
    pub status: String,
    pub tabs: Vec<SessionBranchTabItem>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotSummary {
    pub id: String,
    pub url: String,
    pub content_blake3: String,
    pub byte_size: i64,
    pub captured_at: i64,
}

const SHARED_HTML_DICT_TRAINING_SAMPLE: &[u8] =
    b"<html><head><title></title></head><body><h1></h1><h2></h2><p></p><div></div><span></span><a></a><table><thead><tr><th></th></tr></thead><tbody><tr><td></td></tr></tbody></table></body></html>\n";

/// FastCDC Gear Rolling Hash chunker (min 2 KB, avg 8 KB, max 32 KB) using BLAKE3 digests.
pub fn fastcdc_chunk(data: &[u8]) -> Vec<(String, &[u8])> {
    const MIN_SIZE: usize = 2048;
    const AVG_MASK: u32 = 0x1fff;
    const MAX_SIZE: usize = 32768;

    let mut gear = [0u32; 256];
    let mut seed = 0x243f_6a88u32;
    for slot in &mut gear {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        *slot = seed;
    }

    let mut chunks = Vec::new();
    let mut start = 0usize;
    while start < data.len() {
        let mut end = (start + MIN_SIZE).min(data.len());
        let mut rolling = 0u32;
        while end < data.len() && end - start < MAX_SIZE {
            rolling = (rolling << 1).wrapping_add(gear[usize::from(data[end])]);
            end += 1;
            if (rolling & AVG_MASK) == 0 {
                break;
            }
        }
        let slice = &data[start..end];
        let digest = blake3::hash(slice).to_hex().to_string();
        chunks.push((digest, slice));
        start = end;
    }
    chunks
}

pub fn myers_diff_lines(old_text: &str, new_text: &str) -> Vec<DiffHunkLine> {
    let diff = TextDiff::from_lines(old_text, new_text);
    diff.iter_all_changes()
        .map(|chg| {
            let kind = match chg.tag() {
                ChangeTag::Equal => "equal",
                ChangeTag::Insert => "add",
                ChangeTag::Delete => "remove",
            };
            DiffHunkLine {
                kind: kind.to_string(),
                text: chg.value().trim_end_matches(&['\r', '\n'][..]).to_string(),
            }
        })
        .collect()
}

pub struct ChronoGitEngine<'a> {
    db: &'a VeloxDatabase,
}

impl<'a> ChronoGitEngine<'a> {
    pub fn new(db: &'a VeloxDatabase) -> Self {
        Self { db }
    }

    pub fn capture_snapshot(
        &self,
        page_id: &str,
        url: &str,
        text_content: &str,
        kind: &str,
        captured_at: i64,
    ) -> Result<(String, String, bool, usize), VeloxError> {
        let raw_bytes = text_content.as_bytes();
        let chunks = fastcdc_chunk(raw_bytes);
        let mut chunk_hasher = blake3::Hasher::new();
        chunk_hasher.update(&(chunks.len() as u64).to_le_bytes());
        for (chunk_hash, chunk_bytes) in &chunks {
            chunk_hasher.update(chunk_hash.as_bytes());
            chunk_hasher.update(chunk_bytes);
        }
        let digest = chunk_hasher.finalize().to_hex().to_string();
        let snap_id = format!("snap_{}", Uuid::new_v4());

        let exists: Option<i64> = self.db.with_conn(|conn| {
            conn.query_row(
                "SELECT byte_size FROM chrono_snapshots WHERE content_blake3=?1 LIMIT 1",
                params![digest],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| VeloxError::from_code("DB_ERROR", Some(&e.to_string())))
        })?;

        if exists.is_some() {
            self.db.with_conn(|conn| {
                conn.execute(
                    "INSERT INTO chrono_snapshots (id,page_id,url,snapshot_kind,content_blake3,compressed_blob,byte_size,captured_at) VALUES (?1,?2,?3,?4,?5,?6,0,?7)",
                    params![snap_id, page_id, url, kind, digest, &[] as &[u8], captured_at],
                )
                .map_err(|e| VeloxError::from_code("DB_ERROR", Some(&e.to_string())))?;
                Ok(())
            })?;
            return Ok((snap_id, digest, true, 0));
        }

        let mut encoder = zstd::stream::Encoder::with_dictionary(Vec::new(), 6, SHARED_HTML_DICT_TRAINING_SAMPLE)
            .map_err(|e| VeloxError::from_code("CHRONO_ZSTD_ERROR", Some(&e.to_string())))?;
        std::io::Write::write_all(&mut encoder, text_content.as_bytes())
            .map_err(|e| VeloxError::from_code("CHRONO_ZSTD_ERROR", Some(&e.to_string())))?;
        let compressed = encoder
            .finish()
            .map_err(|e| VeloxError::from_code("CHRONO_ZSTD_ERROR", Some(&e.to_string())))?;
        let stored_len = compressed.len();

        self.db.with_conn(|conn| {
            conn.execute(
                "INSERT INTO chrono_snapshots (id,page_id,url,snapshot_kind,content_blake3,compressed_blob,byte_size,captured_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
                params![snap_id, page_id, url, kind, digest, compressed, stored_len as i64, captured_at],
            )
            .map_err(|e| VeloxError::from_code("DB_ERROR", Some(&e.to_string())))?;
            Ok(())
        })?;
        Ok((snap_id, digest, false, stored_len))
    }

    pub fn read_snapshot_text(&self, snapshot_id: &str) -> Result<String, VeloxError> {
        let (digest, blob, byte_size): (String, Vec<u8>, i64) = self.db.with_conn(|conn| {
            conn.query_row(
                "SELECT content_blake3, compressed_blob, byte_size FROM chrono_snapshots WHERE id=?1",
                params![snapshot_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .map_err(|e| VeloxError::from_code("SNAPSHOT_NOT_FOUND", Some(&e.to_string())))
        })?;

        let raw_blob = if byte_size > 0 && !blob.is_empty() {
            blob
        } else {
            self.db.with_conn(|conn| {
                conn.query_row(
                    "SELECT compressed_blob FROM chrono_snapshots WHERE content_blake3=?1 AND byte_size>0 LIMIT 1",
                    params![digest],
                    |r| r.get(0),
                )
                .map_err(|e| VeloxError::from_code("SNAPSHOT_CAS_MISSING", Some(&e.to_string())))
            })?
        };

        let mut decoder = zstd::stream::Decoder::with_dictionary(&raw_blob[..], SHARED_HTML_DICT_TRAINING_SAMPLE)
            .map_err(|e| VeloxError::from_code("CHRONO_ZSTD_ERROR", Some(&e.to_string())))?;
        let mut plain = Vec::new();
        std::io::Read::read_to_end(&mut decoder, &mut plain)
            .map_err(|e| VeloxError::from_code("CHRONO_ZSTD_ERROR", Some(&e.to_string())))?;
        String::from_utf8(plain)
            .map_err(|e| VeloxError::from_code("CHRONO_ZSTD_ERROR", Some(&e.to_string())))
    }

    pub fn list_snapshots_by_url(&self, url: &str) -> Result<Vec<SnapshotSummary>, VeloxError> {
        self.db.with_conn(|conn| {
            let mut stmt = conn
                .prepare("SELECT id,url,content_blake3,byte_size,captured_at FROM chrono_snapshots WHERE url=?1 ORDER BY captured_at DESC")
                .map_err(|e| VeloxError::from_code("DB_ERROR", Some(&e.to_string())))?;
            let rows = stmt
                .query_map(params![url], |r| {
                    Ok(SnapshotSummary {
                        id: r.get(0)?,
                        url: r.get(1)?,
                        content_blake3: r.get(2)?,
                        byte_size: r.get(3)?,
                        captured_at: r.get(4)?,
                    })
                })
                .map_err(|e| VeloxError::from_code("DB_ERROR", Some(&e.to_string())))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| VeloxError::from_code("DB_ERROR", Some(&e.to_string())))
        })
    }

    pub fn diff_snapshots(&self, older_id: &str, newer_id: &str) -> Result<Vec<DiffHunkLine>, VeloxError> {
        let older = self.read_snapshot_text(older_id)?;
        let newer = self.read_snapshot_text(newer_id)?;
        Ok(myers_diff_lines(&older, &newer))
    }

    pub fn create_branch(
        &self,
        space_id: &str,
        branch_name: &str,
        parent_branch_id: Option<&str>,
        tabs: &[SessionBranchTabItem],
        now_ms: i64,
    ) -> Result<SessionBranchRecord, VeloxError> {
        let id = format!("br_{}", Uuid::new_v4());
        let manifest = serde_json::to_string(tabs)
            .map_err(|e| VeloxError::from_code("SERDE_ERROR", Some(&e.to_string())))?;
        self.db.with_conn(|conn| {
            conn.execute(
                "INSERT INTO session_branches (id,space_id,parent_branch_id,branch_name,status,tabs_manifest_json,created_at,updated_at) VALUES (?1,?2,?3,?4,'active',?5,?6,?6)",
                params![id, space_id, parent_branch_id, branch_name, manifest, now_ms],
            )
            .map_err(|e| VeloxError::from_code("DB_ERROR", Some(&e.to_string())))?;
            Ok(())
        })?;
        Ok(SessionBranchRecord {
            id,
            space_id: space_id.to_string(),
            parent_branch_id: parent_branch_id.map(str::to_string),
            branch_name: branch_name.to_string(),
            status: "active".to_string(),
            tabs: tabs.to_vec(),
            created_at: now_ms,
            updated_at: now_ms,
        })
    }

    pub fn list_branches(&self, space_id: &str) -> Result<Vec<SessionBranchRecord>, VeloxError> {
        self.db.with_conn(|conn| {
            let mut stmt = conn
                .prepare("SELECT id,space_id,parent_branch_id,branch_name,status,tabs_manifest_json,created_at,updated_at FROM session_branches WHERE space_id=?1 ORDER BY updated_at DESC")
                .map_err(|e| VeloxError::from_code("DB_ERROR", Some(&e.to_string())))?;
            let rows = stmt
                .query_map(params![space_id], |r| {
                    let json_str: String = r.get(5)?;
                    let tabs = serde_json::from_str(&json_str).map_err(|e| {
                        rusqlite::Error::FromSqlConversionFailure(
                            5,
                            rusqlite::types::Type::Text,
                            Box::new(e),
                        )
                    })?;
                    Ok(SessionBranchRecord {
                        id: r.get(0)?,
                        space_id: r.get(1)?,
                        parent_branch_id: r.get(2)?,
                        branch_name: r.get(3)?,
                        status: r.get(4)?,
                        tabs,
                        created_at: r.get(6)?,
                        updated_at: r.get(7)?,
                    })
                })
                .map_err(|e| VeloxError::from_code("DB_ERROR", Some(&e.to_string())))?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| VeloxError::from_code("DB_ERROR", Some(&e.to_string())))
        })
    }

    pub fn merge_branch(&self, branch_id: &str, now_ms: i64) -> Result<Vec<SessionBranchTabItem>, VeloxError> {
        let (parent_id, manifest_json): (Option<String>, String) = self.db.with_conn(|conn| {
            conn.query_row(
                "SELECT parent_branch_id, tabs_manifest_json FROM session_branches WHERE id=?1",
                params![branch_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(|e| VeloxError::from_code("BRANCH_NOT_FOUND", Some(&e.to_string())))
        })?;
        let branch_tabs: Vec<SessionBranchTabItem> = serde_json::from_str(&manifest_json)
            .map_err(|e| VeloxError::from_code("DB_ERROR", Some(&e.to_string())))?;

        self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE session_branches SET status='merged', updated_at=?2 WHERE id=?1",
                params![branch_id, now_ms],
            )
            .map_err(|e| VeloxError::from_code("DB_ERROR", Some(&e.to_string())))?;
            Ok(())
        })?;

        if let Some(pid) = parent_id {
            let parent_json: Option<String> = self.db.with_conn(|conn| {
                conn.query_row(
                    "SELECT tabs_manifest_json FROM session_branches WHERE id=?1",
                    params![pid],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|e| VeloxError::from_code("DB_ERROR", Some(&e.to_string())))
            })?;
            if let Some(pj) = parent_json {
                let mut merged: Vec<SessionBranchTabItem> = serde_json::from_str(&pj)
                    .map_err(|e| VeloxError::from_code("DB_ERROR", Some(&e.to_string())))?;
                let seen: HashSet<String> = merged.iter().map(|t| t.url.clone()).collect();
                for t in branch_tabs {
                    if !seen.contains(&t.url) {
                        merged.push(t);
                    }
                }
                let updated_json = serde_json::to_string(&merged).unwrap_or_else(|_| "[]".to_string());
                self.db.with_conn(|conn| {
                    conn.execute(
                        "UPDATE session_branches SET tabs_manifest_json=?2, updated_at=?3 WHERE id=?1",
                        params![pid, updated_json, now_ms],
                    )
                    .map_err(|e| VeloxError::from_code("DB_ERROR", Some(&e.to_string())))?;
                    Ok(())
                })?;
                return Ok(merged);
            }
        }

        Ok(branch_tabs)
    }

    pub fn discard_branch(&self, branch_id: &str, now_ms: i64) -> Result<(), VeloxError> {
        self.db.with_conn(|conn| {
            conn.execute(
                "UPDATE session_branches SET status='discarded', updated_at=?2 WHERE id=?1",
                params![branch_id, now_ms],
            )
            .map_err(|e| VeloxError::from_code("DB_ERROR", Some(&e.to_string())))?;
            Ok(())
        })
    }
}
