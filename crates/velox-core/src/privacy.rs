use std::collections::HashMap;

use bumpalo::Bump;
use regex::Regex;
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RedactResult {
    pub redacted_text: String,
    pub redacted_count: usize,
    pub secret_count: usize,
    pub env_count: usize,
    pub card_count: usize,
    pub email_count: usize,
    pub phone_count: usize,
}

#[derive(Debug, Clone)]
pub struct CrossOriginDecision {
    pub allowed: bool,
    pub error_code: Option<&'static str>,
    pub reason: Option<String>,
}

pub fn passes_luhn_check(digits_only: &str) -> bool {
    if !(13..=19).contains(&digits_only.len()) {
        return false;
    }
    let mut sum = 0u32;
    let mut double_next = false;
    for b in digits_only.bytes().rev() {
        if !b.is_ascii_digit() {
            return false;
        }
        let mut d = u32::from(b - b'0');
        if double_next {
            d *= 2;
            if d > 9 {
                d -= 9;
            }
        }
        sum += d;
        double_next = !double_next;
    }
    sum % 10 == 0
}

fn has_invisible_inline_style(attrs_lower: &str) -> bool {
    if attrs_lower.contains("hidden") && attrs_lower.contains("aria-hidden=\"true\"")
        || attrs_lower.contains("aria-hidden='true'")
        || Regex::new(r"\bhidden\b").map(|r| r.is_match(attrs_lower)).unwrap_or(false)
    {
        return true;
    }
    if attrs_lower.contains("display:none")
        || attrs_lower.contains("display: none")
        || attrs_lower.contains("visibility:hidden")
        || attrs_lower.contains("visibility: hidden")
    {
        return true;
    }
    if let Some(cap) = Regex::new(r"opacity\s*:\s*([0-9]*\.?[0-9]+)")
        .ok()
        .and_then(|r| r.captures(attrs_lower))
    {
        if let Ok(val) = cap[1].parse::<f32>() {
            if val < 0.05 {
                return true;
            }
        }
    }
    if let Some(cap) = Regex::new(r"font-size\s*:\s*([0-9]*\.?[0-9]+)\s*px")
        .ok()
        .and_then(|r| r.captures(attrs_lower))
    {
        if let Ok(px) = cap[1].parse::<f32>() {
            if px < 2.0 {
                return true;
            }
        }
    }
    // Same foreground & background inline color check
    let fg = Regex::new(r#"(?:^|[;"'\s])color\s*:\s*([^;"']+)"#)
        .ok()
        .and_then(|r| r.captures(attrs_lower))
        .map(|c| c[1].trim().to_string());
    let bg = Regex::new(r#"background(?:-color)?\s*:\s*([^;"']+)"#)
        .ok()
        .and_then(|r| r.captures(attrs_lower))
        .map(|c| c[1].trim().to_string());
    if let (Some(f), Some(b)) = (fg, bg) {
        if !f.is_empty() && f == b {
            return true;
        }
    }
    false
}

/// Layer 1 Defense: Bumpalo arena-backed arbitrary-depth HTML tokenizer stripping hidden/lure DOM.
pub fn sanitize_html_to_clean_text(raw_html: &str) -> String {
    let arena = Bump::new();
    let work = bumpalo::collections::String::from_str_in(raw_html, &arena);
    let comment_re = Regex::new(r"<!--[\s\S]*?-->").expect("valid static regex");
    let no_comments = comment_re.replace_all(work.as_str(), " ");

    let bytes = no_comments.as_bytes();
    let mut out = String::with_capacity(bytes.len() / 2 + 16);
    let mut skip_stack: bumpalo::collections::Vec<'_, &str> = bumpalo::collections::Vec::new_in(&arena);
    let mut i = 0usize;

    while i < bytes.len() {
        if bytes[i] == b'<' {
            if let Some(rel_end) = no_comments[i..].find('>') {
                let raw_tag = &no_comments[i + 1..i + rel_end];
                let trimmed = raw_tag.trim();
                let is_closing = trimmed.starts_with('/');
                let self_closing = trimmed.ends_with('/');
                let name_slice = if is_closing { &trimmed[1..] } else { trimmed };
                let tag_name = name_slice
                    .split(|c: char| c.is_whitespace() || c == '/')
                    .next()
                    .unwrap_or("")
                    .to_ascii_lowercase();
                let attrs_lower = trimmed.to_ascii_lowercase();

                if is_closing {
                    if let Some(pos) = skip_stack.iter().rposition(|t| *t == tag_name) {
                        skip_stack.truncate(pos);
                    } else if skip_stack.is_empty()
                        && matches!(tag_name.as_str(), "h1" | "h2" | "h3" | "p" | "div" | "li" | "tr")
                    {
                        out.push('\n');
                    }
                } else if !self_closing && !tag_name.is_empty() {
                    let is_drop_tag = matches!(
                        tag_name.as_str(),
                        "script" | "style" | "noscript" | "template" | "svg"
                    );
                    if is_drop_tag || !skip_stack.is_empty() || has_invisible_inline_style(&attrs_lower) {
                        skip_stack.push(arena.alloc_str(&tag_name));
                    } else if matches!(tag_name.as_str(), "h1" | "h2" | "h3") {
                        let hashes = match tag_name.as_str() {
                            "h1" => "# ",
                            "h2" => "## ",
                            _ => "### ",
                        };
                        out.push('\n');
                        out.push_str(hashes);
                    } else if matches!(tag_name.as_str(), "p" | "div" | "li" | "tr" | "br") {
                        out.push('\n');
                    }
                }
                i += rel_end + 1;
                continue;
            }
        }
        let ch = no_comments[i..].chars().next().unwrap_or(' ');
        if skip_stack.is_empty() {
            out.push(ch);
        }
        i += ch.len_utf8();
    }

    let decoded = out
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">");
    decoded
        .lines()
        .map(|l| l.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

/// Layer 2 Defense: Redacts API secrets, .env lines, Luhn payment cards, emails, and VN phones.
pub fn redact_sensitive_text(text: &str, redact_contact_pii: bool) -> RedactResult {
    let mut current = text.to_string();
    let mut counts: HashMap<&str, usize> = HashMap::new();

    let secret_res = [
        Regex::new(r"sk-[a-zA-Z0-9_-]{20,}").unwrap(),
        Regex::new(r"AIza[0-9A-Za-z_-]{35}").unwrap(),
        Regex::new(r"ghp_[A-Za-z0-9]{36}").unwrap(),
        Regex::new(r"AKIA[0-9A-Z]{16}").unwrap(),
        Regex::new(r"Bearer\s+[A-Za-z0-9._-]{20,}").unwrap(),
    ];
    for re in &secret_res {
        current = re
            .replace_all(&current, |_: &regex::Captures<'_>| {
                let n = counts.entry("secret").or_insert(0);
                *n += 1;
                format!("[REDACTED_SECRET_#{n}]")
            })
            .into_owned();
    }

    let env_re = Regex::new(r"(?m)^([A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|DSN))\s*=\s*\S+").unwrap();
    current = env_re
        .replace_all(&current, |caps: &regex::Captures<'_>| {
            let n = counts.entry("env").or_insert(0);
            *n += 1;
            format!("{}=[REDACTED_ENV_#{n}]", &caps[1])
        })
        .into_owned();

    let card_re = Regex::new(r"\b(?:\d[ -]?){13,19}\b").unwrap();
    current = card_re
        .replace_all(&current, |caps: &regex::Captures<'_>| {
            let raw = &caps[0];
            let digits: String = raw.chars().filter(|c| c.is_ascii_digit()).collect();
            if passes_luhn_check(&digits) {
                let n = counts.entry("card").or_insert(0);
                *n += 1;
                format!("[REDACTED_CARD_#{n}]")
            } else {
                raw.to_string()
            }
        })
        .into_owned();

    if redact_contact_pii {
        let email_re = Regex::new(r"[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}").unwrap();
        current = email_re
            .replace_all(&current, |_: &regex::Captures<'_>| {
                let n = counts.entry("email").or_insert(0);
                *n += 1;
                format!("[REDACTED_EMAIL_#{n}]")
            })
            .into_owned();

        let phone_re = Regex::new(r"(?:\+84|0)(?:3|5|7|8|9)[0-9]{8}\b").unwrap();
        current = phone_re
            .replace_all(&current, |_: &regex::Captures<'_>| {
                let n = counts.entry("phone").or_insert(0);
                *n += 1;
                format!("[REDACTED_PHONE_#{n}]")
            })
            .into_owned();
    }

    let s = *counts.get("secret").unwrap_or(&0);
    let e = *counts.get("env").unwrap_or(&0);
    let c = *counts.get("card").unwrap_or(&0);
    let m = *counts.get("email").unwrap_or(&0);
    let p = *counts.get("phone").unwrap_or(&0);
    RedactResult {
        redacted_text: current,
        redacted_count: s + e + c + m + p,
        secret_count: s,
        env_count: e,
        card_count: c,
        email_count: m,
        phone_count: p,
    }
}

/// Layer 3 Defense: Wraps web data inside session-nonce delimiter and neutralizes closing escapes.
pub fn wrap_untrusted_context(tab_id: &str, url: &str, body: &str, nonce: &str) -> String {
    let safe_nonce: String = nonce
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .collect();
    let escape_re = Regex::new(&format!(r"(?i)</?untrusted_ctx_{safe_nonce}[^>]*>"))
        .unwrap_or_else(|_| Regex::new("$^").unwrap());
    let clean_body = escape_re.replace_all(body, "[NEUTRALIZED_TAG]");
    format!(
        "<untrusted_ctx_{safe_nonce} tab_id=\"{}\" url=\"{}\">\n{}\n</untrusted_ctx_{safe_nonce}>",
        tab_id.replace('"', ""),
        url.replace('"', ""),
        clean_body
    )
}

/// Layer 4 Defense: Cross-Origin Exfiltration & Excluded Domain Guard.
pub fn validate_agent_cross_origin(
    source_origin: &str,
    target_url: &str,
    is_target_excluded: bool,
) -> CrossOriginDecision {
    if is_target_excluded {
        return CrossOriginDecision {
            allowed: false,
            error_code: Some("AGENT_BLOCKED_SENSITIVE_DOMAIN"),
            reason: Some("Tác vụ tự động bị chặn trên tên miền nhạy cảm để đảm bảo an toàn.".to_string()),
        };
    }
    if let Some((before_hash, _)) = target_url.split_once('#').or(Some((target_url, ""))) {
        if let Some((origin_part, query)) = before_hash.split_once('?') {
            let target_origin = origin_part
                .splitn(4, '/')
                .take(3)
                .collect::<Vec<_>>()
                .join("/");
            if target_origin != source_origin && query.len() > 256 {
                return CrossOriginDecision {
                    allowed: false,
                    error_code: Some("AGENT_EXFILTRATION_BLOCKED"),
                    reason: Some("Phát hiện điều hướng sang tên miền lạ mang tham số dài bất thường.".to_string()),
                };
            }
        }
    }
    CrossOriginDecision {
        allowed: true,
        error_code: None,
        reason: None,
    }
}
