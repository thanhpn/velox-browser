use std::time::{SystemTime, UNIX_EPOCH};

/// Resolves validated API endpoint and default model for each BYOK provider.
pub fn resolve_provider_defaults(
    provider_type: &str,
    custom_base_url: Option<&str>,
    custom_model: Option<&str>,
) -> Result<(String, String), String> {
    let pt = provider_type.trim().to_ascii_lowercase();
    let (default_url, default_model) = match pt.as_str() {
        "openai" => ("https://api.openai.com/v1", "gpt-4.1-mini"),
        "anthropic" => ("https://api.anthropic.com", "claude-sonnet-4-5"),
        "gemini" => ("https://generativelanguage.googleapis.com", "gemini-2.5-flash"),
        "ollama" => ("http://127.0.0.1:11434", "llama3.2"),
        _ => {
            let custom = custom_base_url.map(str::trim).unwrap_or("");
            if !(custom.starts_with("https://") || custom.starts_with("http://127.0.0.1")) {
                return Err(format!(
                    "Nhà cung cấp '{provider_type}' chưa được hỗ trợ mặc định và thiếu Base URL HTTPS hợp lệ."
                ));
            }
            return Ok((
                custom.to_string(),
                custom_model
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("default-model")
                    .to_string(),
            ));
        }
    };

    let base_url = custom_base_url
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(default_url)
        .to_string();
    let model = custom_model
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(default_model)
        .to_string();
    Ok((base_url, model))
}

/// Returns current UTC calendar date (`YYYY-MM-DD`) without external date crates.
pub fn today_iso_utc() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let days = secs.div_euclid(86_400);
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = mp + if mp < 10 { 3 } else { -9 };
    let year = y + if m <= 2 { 1 } else { 0 };
    format!("{year:04}-{m:02}-{d:02}")
}

/// Validates preview URL against non-HTTP schemes and private/SSRF host targets.
pub fn validate_preview_url(raw_url: &str, allowed_local_prefix: &str) -> Result<String, String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return Err("URL xem trước trống.".into());
    }
    if trimmed.starts_with(allowed_local_prefix) {
        return Ok(trimmed.to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    let rest = if let Some(r) = lower.strip_prefix("https://") {
        r
    } else if let Some(r) = lower.strip_prefix("http://") {
        r
    } else {
        let scheme = trimmed.split(':').next().unwrap_or("unknown");
        return Err(format!("Chặn giao thức không an toàn: {scheme}"));
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host_port = authority.rsplit('@').next().unwrap_or("");
    let host = if host_port.starts_with('[') {
        host_port.split(']').next().unwrap_or("").trim_start_matches('[')
    } else {
        host_port.split(':').next().unwrap_or("")
    };
    if host.is_empty() || !host.contains('.') && host != "localhost" {
        return Err("URL thiếu tên miền hợp lệ.".into());
    }
    if host == "localhost"
        || host == "0.0.0.0"
        || host == "::1"
        || host.starts_with("127.")
        || host.starts_with("10.")
        || host.starts_with("192.168.")
        || host.starts_with("169.254.")
        || host
            .strip_prefix("172.")
            .and_then(|s| s.split('.').next())
            .and_then(|octet| octet.parse::<u8>().ok())
            .is_some_and(|n| (16..=31).contains(&n))
    {
        return Err(format!("Chặn truy cập địa chỉ nội bộ qua preview: {host}"));
    }
    Ok(trimmed.to_string())
}

pub fn escape_html_text(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}
