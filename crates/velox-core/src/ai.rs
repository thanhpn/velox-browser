use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, Instant};

use rand_core::{OsRng, RngCore};
use regex::Regex;
use reqwest::Client;
use serde::{Deserialize, Serialize};

use crate::db::VeloxDatabase;
use crate::error::VeloxError;
use crate::keychain::KeychainVault;
use crate::privacy::{redact_sensitive_text, wrap_untrusted_context};
use crate::types::AiProviderConfigRecord;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum OmniboxIntent {
    Url,
    Command,
    CrossTabAi,
    AiAnswer,
    Search,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OmniboxIntentResult {
    pub intent: OmniboxIntent,
    pub normalized_target: String,
    pub instant_answer: Option<String>,
    pub confidence: f64,
    pub latency_ms: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TabContextSlice {
    pub tab_id: String,
    pub url: String,
    pub title: String,
    pub clean_text: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrunedContextResult {
    pub pruned_text: String,
    pub original_bytes: usize,
    pub pruned_bytes: usize,
    pub reduction_ratio: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CanonicalPrefixResult {
    pub system_prefix: String,
    pub ordered_tab_ids: Vec<String>,
    pub prefix_hash_hex: String,
}

pub fn classify_omnibox_input(raw_input: &str) -> OmniboxIntentResult {
    let t0 = Instant::now();
    let trimmed = raw_input.trim();
    let finish = |intent, target: String, answer: Option<String>, conf: f64| OmniboxIntentResult {
        intent,
        normalized_target: target,
        instant_answer: answer,
        confidence: conf,
        latency_ms: (t0.elapsed().as_secs_f64() * 1000.0 * 1000.0).round() / 1000.0,
    };

    if trimmed.is_empty() {
        return finish(OmniboxIntent::Search, String::new(), None, 1.0);
    }
    if let Some(cmd) = trimmed.strip_prefix('>') {
        return finish(OmniboxIntent::Command, cmd.trim().to_string(), None, 0.99);
    }
    let lower = trimmed.to_lowercase();
    if lower.starts_with("@tabs") || lower.starts_with("@split") || lower.starts_with("@memory") {
        return finish(OmniboxIntent::CrossTabAi, trimmed.to_string(), None, 0.98);
    }
    if trimmed.len() <= 40
        && trimmed
            .chars()
            .all(|c| c.is_ascii_digit() || "+-*/(). ".contains(c))
        && trimmed.chars().any(|c| "+-*/".contains(c))
    {
        if let Some(val) = eval_safe_arithmetic(trimmed) {
            let formatted = if (val - val.round()).abs() < 1e-9 {
                format!("= {}", val.round() as i64)
            } else {
                format!("= {:.4}", val)
                    .trim_end_matches('0')
                    .trim_end_matches('.')
                    .to_string()
            };
            return finish(OmniboxIntent::AiAnswer, trimmed.to_string(), Some(formatted), 0.97);
        }
    }
    if lower.starts_with("https://")
        || lower.starts_with("http://")
        || lower.starts_with("velox://")
        || lower.starts_with("about:")
    {
        return finish(OmniboxIntent::Url, trimmed.to_string(), None, 1.0);
    }
    if !trimmed.contains(' ') && trimmed.contains('.') && trimmed.len() >= 4 {
        let proto = if lower.starts_with("localhost") || lower.starts_with("127.0.0.1") {
            "http://"
        } else {
            "https://"
        };
        return finish(OmniboxIntent::Url, format!("{proto}{trimmed}"), None, 0.96);
    }
    if trimmed.ends_with('?')
        || ["so sánh", "tóm tắt", "giải thích", "dịch", "viết", "summarize", "compare", "explain"]
            .iter()
            .any(|p| lower.starts_with(p))
    {
        return finish(OmniboxIntent::AiAnswer, trimmed.to_string(), None, 0.9);
    }

    finish(OmniboxIntent::Search, trimmed.to_string(), None, 0.85)
}

fn eval_safe_arithmetic(expr: &str) -> Option<f64> {
    let bytes = expr.as_bytes();
    let mut tokens: Vec<String> = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if b.is_ascii_whitespace() {
            i += 1;
        } else if b.is_ascii_digit() || b == b'.' {
            let start = i;
            while i < bytes.len() && (bytes[i].is_ascii_digit() || bytes[i] == b'.') {
                i += 1;
            }
            tokens.push(expr[start..i].to_string());
        } else if "+-*/()".as_bytes().contains(&b) {
            tokens.push((b as char).to_string());
            i += 1;
        } else {
            return None;
        }
    }
    fn parse_expr(toks: &[String], pos: &mut usize) -> Option<f64> {
        let mut lhs = parse_term(toks, pos)?;
        while *pos < toks.len() && (toks[*pos] == "+" || toks[*pos] == "-") {
            let op = toks[*pos].as_str();
            *pos += 1;
            let rhs = parse_term(toks, pos)?;
            lhs = if op == "+" { lhs + rhs } else { lhs - rhs };
        }
        Some(lhs)
    }
    fn parse_term(toks: &[String], pos: &mut usize) -> Option<f64> {
        let mut lhs = parse_factor(toks, pos)?;
        while *pos < toks.len() && (toks[*pos] == "*" || toks[*pos] == "/") {
            let op = toks[*pos].as_str();
            *pos += 1;
            let rhs = parse_factor(toks, pos)?;
            if op == "/" && rhs == 0.0 {
                return None;
            }
            lhs = if op == "*" { lhs * rhs } else { lhs / rhs };
        }
        Some(lhs)
    }
    fn parse_factor(toks: &[String], pos: &mut usize) -> Option<f64> {
        if *pos >= toks.len() {
            return None;
        }
        if toks[*pos] == "(" {
            *pos += 1;
            let val = parse_expr(toks, pos)?;
            if *pos >= toks.len() || toks[*pos] != ")" {
                return None;
            }
            *pos += 1;
            return Some(val);
        }
        if toks[*pos] == "-" {
            *pos += 1;
            return parse_factor(toks, pos).map(|v| -v);
        }
        let val = toks[*pos].parse::<f64>().ok()?;
        *pos += 1;
        Some(val)
    }

    let mut pos = 0;
    let val = parse_expr(&tokens, &mut pos)?;
    if pos == tokens.len() && val.is_finite() {
        Some(val)
    } else {
        None
    }
}

pub fn prune_context_heading_bm25(
    clean_markdown: &str,
    query: &str,
    max_output_chars: usize,
    top_k_sections: usize,
) -> PrunedContextResult {
    let original_bytes = clean_markdown.len();
    let mut sections: Vec<(String, Vec<String>)> = Vec::new();
    let mut current = ("Tổng quan".to_string(), Vec::<String>::new());

    for raw_line in clean_markdown.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with("# ") || line.starts_with("## ") || line.starts_with("### ") {
            if !current.1.is_empty() || !sections.is_empty() {
                sections.push(current);
            }
            current = (line.to_string(), Vec::new());
        } else {
            current.1.push(line.to_string());
        }
    }
    if !current.1.is_empty() || sections.is_empty() {
        sections.push(current);
    }

    let tok_fn = |s: &str| -> Vec<String> {
        s.to_lowercase()
            .split(|c: char| !c.is_alphanumeric())
            .filter(|w| w.chars().count() >= 2)
            .map(str::to_string)
            .collect()
    };

    let q_terms: HashSet<String> = tok_fn(query).into_iter().collect();
    let doc_toks: Vec<Vec<String>> = sections
        .iter()
        .map(|(h, b)| tok_fn(&format!("{h} {}", b.join(" "))))
        .collect();
    let avg_len = (doc_toks.iter().map(|d| d.len()).sum::<usize>() as f64 / doc_toks.len().max(1) as f64).max(1.0);

    let mut scores: Vec<(usize, f64)> = doc_toks
        .iter()
        .enumerate()
        .map(|(idx, toks)| {
            if q_terms.is_empty() {
                return (idx, 0.0);
            }
            let mut tf: HashMap<&str, usize> = HashMap::new();
            for t in toks {
                *tf.entry(t.as_str()).or_insert(0) += 1;
            }
            let mut s = 0.0;
            for q in &q_terms {
                let f = *tf.get(q.as_str()).unwrap_or(&0) as f64;
                if f == 0.0 {
                    continue;
                }
                let df = doc_toks.iter().filter(|d| d.contains(q)).count() as f64;
                let idf = (1.0 + (sections.len() as f64 - df + 0.5) / (df + 0.5)).ln();
                let num = f * 2.5;
                let den = f + 1.5 * (1.0 - 0.75 + 0.75 * (toks.len() as f64 / avg_len));
                s += idf * (num / den);
            }
            (idx, s)
        })
        .collect();

    scores.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    let kept: HashSet<usize> = scores.into_iter().take(top_k_sections).map(|(i, _)| i).collect();

    let mut blocks = Vec::new();
    let mut len_so_far = 0usize;
    for (idx, (heading, body)) in sections.iter().enumerate() {
        let block = if kept.contains(&idx) {
            format!("{heading}\n{}", body.join("\n"))
        } else {
            let lead: String = body.first().map(|l| l.chars().take(120).collect()).unwrap_or_default();
            format!("{heading} — [Tóm tắt: {lead}]")
        };
        if len_so_far + block.len() + 2 > max_output_chars && !blocks.is_empty() {
            let compact = format!("{heading} — [Đã rút gọn]");
            if len_so_far + compact.len() + 2 <= max_output_chars {
                len_so_far += compact.len() + 2;
                blocks.push(compact);
            }
            continue;
        }
        len_so_far += block.len() + 2;
        blocks.push(block);
    }

    let pruned_text: String = blocks.join("\n\n").chars().take(max_output_chars).collect();
    let pruned_bytes = pruned_text.len();
    let reduction_ratio = if original_bytes > 0 {
        (1.0 - (pruned_bytes as f64 / original_bytes as f64)).max(0.0)
    } else {
        0.0
    };
    PrunedContextResult {
        pruned_text,
        original_bytes,
        pruned_bytes,
        reduction_ratio,
    }
}

/// Query-invariant Canonical Prefix Cache Builder (docs/09 §4.2):
/// [System + Persona] -> [Sorted Tabs by tab_id] so follow-up turns produce byte-identical prefixes.
pub fn build_canonical_cached_prefix(
    persona_system_prompt: &str,
    tabs: &[TabContextSlice],
) -> CanonicalPrefixResult {
    let mut sorted = tabs.to_vec();
    sorted.sort_by(|a, b| a.tab_id.cmp(&b.tab_id));
    let tab_blocks: Vec<String> = sorted
        .iter()
        .map(|t| {
            let pruned = prune_context_heading_bm25(&t.clean_text, "", 2400, 2);
            format!(
                "[TAB id=\"{}\" url=\"{}\" title=\"{}\"]\n{}\n[/TAB]",
                t.tab_id, t.url, t.title, pruned.pruned_text
            )
        })
        .collect();

    let system_prefix = if tab_blocks.is_empty() {
        persona_system_prompt.trim().to_string()
    } else {
        format!(
            "{}\n\n### NGỮ CẢNH TAB CỐ ĐỊNH (PREFIX CACHE)\n{}",
            persona_system_prompt.trim(),
            tab_blocks.join("\n\n")
        )
    };
    let hash_hex = blake3::hash(system_prefix.as_bytes()).to_hex()[..8].to_string();

    CanonicalPrefixResult {
        system_prefix,
        ordered_tab_ids: sorted.into_iter().map(|t| t.tab_id).collect(),
        prefix_hash_hex: hash_hex,
    }
}

// --- Declarative 0-eval Lego UI Schema Validator --------------------------
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum LegoUiBlock {
    MetricRow {
        items: Vec<LegoMetricItem>,
    },
    BarChart {
        title: String,
        unit: String,
        min_y: f64,
        bars: Vec<LegoBarPoint>,
    },
    FormulaSlider {
        title: String,
        slider_label: String,
        min: f64,
        max: f64,
        step: f64,
        default_multiplier: f64,
        metrics: Vec<LegoFormulaMetric>,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LegoMetricItem {
    pub label: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LegoBarPoint {
    pub label: String,
    pub value: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LegoFormulaMetric {
    pub name: String,
    pub base_value: f64,
    pub scale_factor: f64,
    pub unit: String,
    pub precision: usize,
}

pub fn validate_lego_ui_json(raw_json: &str) -> Result<Vec<LegoUiBlock>, String> {
    let unsafe_re = Regex::new(r"(?i)<\s*script|javascript:|onerror\s*=|onload\s*=|\beval\s*\(|new\s+Function").unwrap();
    if unsafe_re.is_match(raw_json) {
        return Err("Phát hiện mã HTML/JavaScript bị cấm trong dữ liệu Lego UI.".to_string());
    }
    let blocks: Vec<LegoUiBlock> = serde_json::from_str(raw_json)
        .or_else(|_| serde_json::from_str::<LegoUiBlock>(raw_json).map(|b| vec![b]))
        .map_err(|e| format!("Schema Lego UI không hợp lệ: {e}"))?;

    for b in &blocks {
        match b {
            LegoUiBlock::BarChart { min_y, bars, .. } => {
                if (*min_y - 0.0).abs() > f64::EPSILON {
                    return Err("Biểu đồ cột bắt buộc trục Y bắt đầu từ 0.".to_string());
                }
                if bars.iter().any(|p| !p.value.is_finite() || p.value < 0.0) {
                    return Err("Giá trị cột không hợp lệ hoặc âm.".to_string());
                }
            }
            LegoUiBlock::FormulaSlider { min, max, metrics, .. } => {
                if max <= min || metrics.is_empty() {
                    return Err("Tham số FormulaSlider không hợp lệ.".to_string());
                }
            }
            LegoUiBlock::MetricRow { items } => {
                if items.is_empty() {
                    return Err("MetricRow rỗng.".to_string());
                }
            }
        }
    }
    Ok(blocks)
}

pub fn select_model_for_role(cfg: &AiProviderConfigRecord, role: &str) -> String {
    match role {
        "fast" => cfg.role_fast_model.clone(),
        "balanced" => cfg.role_balanced_model.clone(),
        "reasoning" => cfg.role_reasoning_model.clone(),
        "vision" => cfg.role_vision_model.clone(),
        _ => None,
    }
    .unwrap_or_else(|| cfg.default_model.clone())
}

pub fn estimate_cost_micro_usd(
    provider_type: &str,
    input_tokens: i64,
    cached_input_tokens: i64,
    output_tokens: i64,
) -> i64 {
    if provider_type == "ollama" || provider_type == "on_device" {
        return 0;
    }
    let uncached = (input_tokens - cached_input_tokens).max(0);
    let in_rate = match provider_type {
        "deepseek" => 270,
        "groq" => 150,
        _ => 1000,
    };
    let cached_rate = in_rate / 4;
    let out_rate = match provider_type {
        "deepseek" => 1100,
        "groq" => 400,
        _ => 3000,
    };
    (uncached * in_rate + cached_input_tokens * cached_rate + output_tokens * out_rate) / 1000
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatExecutionReply {
    pub answer_text: String,
    pub model_used: String,
    pub provider_id: String,
    pub redacted_count: usize,
    pub prefix_hash_hex: String,
    pub fallback_notice: Option<String>,
}

pub struct VeloxAiRouter {
    db: VeloxDatabase,
    vault: Arc<dyn KeychainVault>,
    http: Client,
}

impl VeloxAiRouter {
    pub fn new(db: VeloxDatabase, vault: Arc<dyn KeychainVault>) -> Self {
        let http = Client::builder()
            .timeout(Duration::from_secs(25))
            .build()
            .unwrap_or_else(|_| Client::new());
        Self { db, vault, http }
    }

    pub async fn detect_ollama_models(&self, base_url: &str) -> (bool, Vec<String>) {
        let url = format!("{}/api/tags", base_url.trim_end_matches('/'));
        let resp = match tokio::time::timeout(Duration::from_millis(900), self.http.get(&url).send()).await {
            Ok(Ok(r)) if r.status().is_success() => r,
            _ => return (false, Vec::new()),
        };
        #[derive(Deserialize)]
        struct Tag {
            name: String,
        }
        #[derive(Deserialize)]
        struct TagsResp {
            models: Option<Vec<Tag>>,
        }
        match resp.json::<TagsResp>().await {
            Ok(parsed) => (
                true,
                parsed
                    .models
                    .unwrap_or_default()
                    .into_iter()
                    .map(|m| m.name)
                    .collect(),
            ),
            Err(_) => (false, Vec::new()),
        }
    }

    pub async fn execute_chat(
        &self,
        usage_date: &str,
        role: &str,
        system_prompt: &str,
        user_query: &str,
        contexts: &[TabContextSlice],
        daily_budget_micro_usd: i64,
        allow_excluded_override: bool,
    ) -> Result<ChatExecutionReply, VeloxError> {
        for ctx in contexts {
            if !allow_excluded_override && self.db.is_domain_ai_excluded(&ctx.url)? {
                return Err(VeloxError::from_code("AI_DOMAIN_EXCLUDED", Some(&ctx.url)));
            }
        }

        let enabled = self.db.list_provider_configs(true)?;
        if enabled.is_empty() {
            return Err(VeloxError::from_code("AI_KEY_MISSING", Some("Chưa bật nhà cung cấp AI.")));
        }

        let spend = self.db.get_daily_spend_micro_usd(usage_date)?;
        let candidates: Vec<_> = if spend >= daily_budget_micro_usd {
            enabled
                .into_iter()
                .filter(|p| p.provider_type == "ollama" || p.provider_type == "on_device")
                .collect()
        } else {
            enabled
        };

        if candidates.is_empty() {
            return Err(VeloxError::from_code("AI_BUDGET_EXCEEDED", None));
        }

        let mut nonce_bytes = [0u8; 6];
        OsRng.fill_bytes(&mut nonce_bytes);
        let nonce_hex: String = nonce_bytes.iter().map(|b| format!("{b:02x}")).collect();

        let mut last_err = VeloxError::from_code("AI_LOCAL_DAEMON_OFFLINE", None);
        for (idx, prov) in candidates.iter().enumerate() {
            let model_id = select_model_for_role(prov, role);
            if prov.provider_type == "on_device" {
                last_err = VeloxError::from_code("AI_LOCAL_DAEMON_OFFLINE", Some("On-device model chỉ có trên Native Mobile."));
                continue;
            }
            let is_local = prov.provider_type == "ollama";
            let api_key = if is_local {
                String::new()
            } else {
                match self.vault.get_secret(&prov.keychain_ref_id)? {
                    Some(k) => k,
                    None => {
                        last_err = VeloxError::from_code("AI_KEY_MISSING", Some(&prov.display_name));
                        continue;
                    }
                }
            };

            let mut redacted_total = 0usize;
            let mut wrapped_tabs = Vec::with_capacity(contexts.len());
            for ctx in contexts {
                let body = if is_local {
                    ctx.clean_text.clone()
                } else {
                    let res = redact_sensitive_text(&ctx.clean_text, true);
                    redacted_total += res.redacted_count;
                    res.redacted_text
                };
                wrapped_tabs.push(TabContextSlice {
                    tab_id: ctx.tab_id.clone(),
                    url: ctx.url.clone(),
                    title: ctx.title.clone(),
                    clean_text: wrap_untrusted_context(&ctx.tab_id, &ctx.url, &body, &nonce_hex),
                });
            }

            let prefix = build_canonical_cached_prefix(system_prompt, &wrapped_tabs);
            let safe_query = if is_local {
                user_query.to_string()
            } else {
                let r = redact_sensitive_text(user_query, true);
                redacted_total += r.redacted_count;
                r.redacted_text
            };

            let fallback_notice = if idx > 0 {
                Some(format!("Đã tự chuyển dự phòng sang {} ({model_id}).", prov.display_name))
            } else {
                None
            };

            let backoffs = [500u64, 1500];
            for attempt in 0..=backoffs.len() {
                match self
                    .call_provider_once(prov, &model_id, &api_key, &prefix.system_prefix, &safe_query)
                    .await
                {
                    Ok((answer, in_tok, cached_tok, out_tok)) => {
                        let cost = estimate_cost_micro_usd(&prov.provider_type, in_tok, cached_tok, out_tok);
                        self.db.record_token_usage_atomic(
                            usage_date,
                            &prov.id,
                            &model_id,
                            in_tok,
                            cached_tok,
                            out_tok,
                            cost,
                        )?;
                        return Ok(ChatExecutionReply {
                            answer_text: answer,
                            model_used: model_id,
                            provider_id: prov.id.clone(),
                            redacted_count: redacted_total,
                            prefix_hash_hex: prefix.prefix_hash_hex,
                            fallback_notice,
                        });
                    }
                    Err(e) if e.code == "AI_RATE_LIMITED" && attempt < backoffs.len() => {
                        tokio::time::sleep(Duration::from_millis(backoffs[attempt])).await;
                    }
                    Err(e) => {
                        last_err = e;
                        break;
                    }
                }
            }
        }
        Err(last_err)
    }

    async fn call_provider_once(
        &self,
        prov: &AiProviderConfigRecord,
        model_id: &str,
        api_key: &str,
        system_prefix: &str,
        user_query: &str,
    ) -> Result<(String, i64, i64, i64), VeloxError> {
        let base = prov.base_url.trim_end_matches('/');
        if prov.provider_type == "ollama" {
            let res = self
                .http
                .post(format!("{base}/api/chat"))
                .json(&serde_json::json!({
                    "model": model_id,
                    "stream": false,
                    "keep_alive": "15m",
                    "messages": [
                        { "role": "system", "content": system_prefix },
                        { "role": "user", "content": user_query }
                    ]
                }))
                .send()
                .await
                .map_err(|_| VeloxError::from_code("AI_LOCAL_DAEMON_OFFLINE", None))?;
            if !res.status().is_success() {
                return Err(VeloxError::from_code("AI_LOCAL_DAEMON_OFFLINE", None));
            }
            let val: serde_json::Value = res
                .json()
                .await
                .map_err(|e| VeloxError::from_code("AI_PROVIDER_ERROR", Some(&e.to_string())))?;
            let text = val["message"]["content"].as_str().unwrap_or("").to_string();
            let in_tok = val["prompt_eval_count"].as_i64().unwrap_or(0);
            let out_tok = val["eval_count"].as_i64().unwrap_or(0);
            return Ok((text, in_tok, 0, out_tok));
        }

        if prov.provider_type == "anthropic" {
            let res = self
                .http
                .post(format!("{base}/v1/messages"))
                .header("x-api-key", api_key)
                .header("anthropic-version", "2023-06-01")
                .json(&serde_json::json!({
                    "model": model_id,
                    "max_tokens": 768,
                    "system": [{ "type": "text", "text": system_prefix, "cache_control": { "type": "ephemeral" } }],
                    "messages": [{ "role": "user", "content": user_query }]
                }))
                .send()
                .await
                .map_err(|e| VeloxError::from_code("AI_PROVIDER_ERROR", Some(&e.to_string())))?;
            map_http_status(res.status().as_u16())?;
            let val: serde_json::Value = res
                .json()
                .await
                .map_err(|e| VeloxError::from_code("AI_PROVIDER_ERROR", Some(&e.to_string())))?;
            let text = val["content"][0]["text"].as_str().unwrap_or("").to_string();
            let in_tok = val["usage"]["input_tokens"].as_i64().unwrap_or(0);
            let cached_tok = val["usage"]["cache_read_input_tokens"].as_i64().unwrap_or(0);
            let out_tok = val["usage"]["output_tokens"].as_i64().unwrap_or(0);
            return Ok((text, in_tok, cached_tok, out_tok));
        }

        if prov.provider_type == "gemini" {
            let endpoint = format!("{base}/v1beta/models/{model_id}:generateContent?key={api_key}");
            let res = self
                .http
                .post(endpoint)
                .json(&serde_json::json!({
                    "systemInstruction": { "parts": [{ "text": system_prefix }] },
                    "contents": [{ "role": "user", "parts": [{ "text": user_query }] }]
                }))
                .send()
                .await
                .map_err(|e| VeloxError::from_code("AI_PROVIDER_ERROR", Some(&e.to_string())))?;
            map_http_status(res.status().as_u16())?;
            let val: serde_json::Value = res
                .json()
                .await
                .map_err(|e| VeloxError::from_code("AI_PROVIDER_ERROR", Some(&e.to_string())))?;
            let text = val["candidates"][0]["content"]["parts"][0]["text"]
                .as_str()
                .unwrap_or("")
                .to_string();
            let in_tok = val["usageMetadata"]["promptTokenCount"].as_i64().unwrap_or(0);
            let cached_tok = val["usageMetadata"]["cachedContentTokenCount"].as_i64().unwrap_or(0);
            let out_tok = val["usageMetadata"]["candidatesTokenCount"].as_i64().unwrap_or(0);
            return Ok((text, in_tok, cached_tok, out_tok));
        }

        // OpenAI-compatible (OpenAI, DeepSeek, Groq, OpenRouter, Custom)
        let chat_url = if base.ends_with("/chat/completions") {
            base.to_string()
        } else {
            format!("{base}/chat/completions")
        };
        let res = self
            .http
            .post(chat_url)
            .bearer_auth(api_key)
            .json(&serde_json::json!({
                "model": model_id,
                "max_tokens": 768,
                "messages": [
                    { "role": "system", "content": system_prefix },
                    { "role": "user", "content": user_query }
                ]
            }))
            .send()
            .await
            .map_err(|e| VeloxError::from_code("AI_PROVIDER_ERROR", Some(&e.to_string())))?;
        map_http_status(res.status().as_u16())?;
        let val: serde_json::Value = res
            .json()
            .await
            .map_err(|e| VeloxError::from_code("AI_PROVIDER_ERROR", Some(&e.to_string())))?;
        let text = val["choices"][0]["message"]["content"]
            .as_str()
            .unwrap_or("")
            .to_string();
        let in_tok = val["usage"]["prompt_tokens"].as_i64().unwrap_or(0);
        let cached_tok = val["usage"]["prompt_tokens_details"]["cached_tokens"]
            .as_i64()
            .unwrap_or(0);
        let out_tok = val["usage"]["completion_tokens"].as_i64().unwrap_or(0);
        Ok((text, in_tok, cached_tok, out_tok))
    }
}

fn map_http_status(status: u16) -> Result<(), VeloxError> {
    match status {
        200..=299 => Ok(()),
        401 | 403 => Err(VeloxError::from_code("AI_KEY_INVALID", Some(&format!("HTTP {status}")))),
        429 | 503 | 504 => Err(VeloxError::from_code("AI_RATE_LIMITED", Some(&format!("HTTP {status}")))),
        413 => Err(VeloxError::from_code("AI_CONTEXT_TOO_LARGE", Some(&format!("HTTP {status}")))),
        _ => Err(VeloxError::from_code("AI_PROVIDER_ERROR", Some(&format!("HTTP {status}")))),
    }
}
