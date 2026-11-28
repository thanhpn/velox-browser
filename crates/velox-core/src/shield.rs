use std::collections::HashMap;
use std::time::Instant;

use crate::types::DomainRuleRecord;

const BLOOM_BITS: usize = 2_097_152; // 256 KB L2-Cache Bloom Filter
const BLOOM_BYTES: usize = BLOOM_BITS / 8;
const BLOOM_K: u64 = 8;

const DEFAULT_ADBLOCK_HOSTS: &[&str] = &[
    "doubleclick.net",
    "googlesyndication.com",
    "googleadservices.com",
    "google-analytics.com",
    "googletagmanager.com",
    "adservice.google.com",
    "connect.facebook.net",
    "pixel.facebook.com",
    "ads-twitter.com",
    "analytics.tiktok.com",
    "admicro.vn",
    "admicro1.vcmedia.vn",
    "ants.vn",
    "eclick.vn",
    "novanet.vn",
    "taboola.com",
    "outbrain.com",
    "criteo.com",
    "scorecardresearch.com",
    "hotjar.com",
    "mixpanel.com",
    "segment.io",
    "adsrvr.org",
    "pubmatic.com",
    "rubiconproject.com",
];

const TRACKING_PARAMS: &[&str] = &[
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_term",
    "utm_content",
    "utm_id",
    "fbclid",
    "gclid",
    "yclid",
    "mc_eid",
    "mc_cid",
    "msclkid",
    "igshid",
    "si",
];

const PROTECTED_BRAND_DOMAINS: &[&str] = &[
    "vietcombank.com.vn",
    "mbbank.com.vn",
    "techcombank.com.vn",
    "bidv.com.vn",
    "acb.com.vn",
    "google.com",
    "github.com",
    "apple.com",
    "microsoft.com",
    "paypal.com",
];

#[derive(Debug, Clone)]
pub struct ShieldMatchResult {
    pub blocked: bool,
    pub matched_rule: Option<String>,
    pub bloom_hit: bool,
    pub latency_ns: u64,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhishingAssessment {
    pub is_suspicious: bool,
    pub reasons: Vec<String>,
    pub risk_score: u32,
}

#[derive(Debug, Clone)]
struct ShieldRuleEntry {
    pattern: String,
}

fn fnv1a_64(input: &str, seed: u64) -> u64 {
    let mut hash = 0xcbf2_9ce4_8422_2325u64 ^ seed;
    for b in input.as_bytes() {
        hash ^= u64::from(*b);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3u64);
    }
    hash
}

fn tokenize_url(url_lower: &str) -> Vec<&str> {
    let bytes = url_lower.as_bytes();
    let mut out = Vec::new();
    let mut start: Option<usize> = None;
    for (i, &b) in bytes.iter().enumerate() {
        if b.is_ascii_alphanumeric() {
            if start.is_none() {
                start = Some(i);
            }
        } else if let Some(s) = start {
            if i - s >= 3 {
                out.push(&url_lower[s..i]);
            }
            start = None;
        }
    }
    if let Some(s) = start {
        if bytes.len() - s >= 3 {
            out.push(&url_lower[s..]);
        }
    }
    out
}

fn levenshtein(a: &str, b: &str) -> usize {
    let a_bytes = a.as_bytes();
    let b_bytes = b.as_bytes();
    let mut dp: Vec<usize> = (0..=b_bytes.len()).collect();
    for (i, &ca) in a_bytes.iter().enumerate() {
        let mut prev = i;
        dp[0] = i + 1;
        for (j, &cb) in b_bytes.iter().enumerate() {
            let temp = dp[j + 1];
            let cost = usize::from(ca != cb);
            dp[j + 1] = (dp[j + 1] + 1).min(dp[j] + 1).min(prev + cost);
            prev = temp;
        }
    }
    dp[b_bytes.len()]
}

pub struct VeloxShieldEngine {
    bloom: Box<[u8; BLOOM_BYTES]>,
    inverted_index: HashMap<u64, Vec<ShieldRuleEntry>>,
    rules_count: usize,
    all_patterns: Vec<String>,
}

impl Default for VeloxShieldEngine {
    fn default() -> Self {
        Self::new(&[])
    }
}

impl VeloxShieldEngine {
    pub fn new(extra_patterns: &[&str]) -> Self {
        let mut engine = Self {
            bloom: Box::new([0u8; BLOOM_BYTES]),
            inverted_index: HashMap::new(),
            rules_count: 0,
            all_patterns: Vec::new(),
        };
        for host in DEFAULT_ADBLOCK_HOSTS {
            engine.add_rule(host);
        }
        for pattern in extra_patterns {
            engine.add_rule(pattern);
        }
        engine
    }

    fn set_bloom_token(&mut self, token: &str) {
        let h1 = fnv1a_64(token, 0x9e37_79b9_7f4a_7c15);
        let h2 = fnv1a_64(token, 0xc2b2_ae3d_27d4_eb4f) | 1;
        for k in 0..BLOOM_K {
            let bit = (h1.wrapping_add(k.wrapping_mul(h2)) as usize) % BLOOM_BITS;
            self.bloom[bit >> 3] |= 1 << (bit & 7);
        }
    }

    fn test_bloom_token(&self, token: &str) -> bool {
        let h1 = fnv1a_64(token, 0x9e37_79b9_7f4a_7c15);
        let h2 = fnv1a_64(token, 0xc2b2_ae3d_27d4_eb4f) | 1;
        for k in 0..BLOOM_K {
            let bit = (h1.wrapping_add(k.wrapping_mul(h2)) as usize) % BLOOM_BITS;
            if (self.bloom[bit >> 3] & (1 << (bit & 7))) == 0 {
                return false;
            }
        }
        true
    }

    pub fn add_rule(&mut self, pattern: &str) {
        let clean = pattern.trim().to_ascii_lowercase();
        if clean.is_empty() {
            return;
        }
        let tokens = tokenize_url(&clean);
        let key_token = tokens
            .into_iter()
            .max_by_key(|t| t.len())
            .unwrap_or(&clean)
            .to_string();
        self.set_bloom_token(&key_token);
        let hash = fnv1a_64(&key_token, 0);
        self.inverted_index
            .entry(hash)
            .or_default()
            .push(ShieldRuleEntry {
                pattern: clean.clone(),
            });
        self.all_patterns.push(clean);
        self.rules_count += 1;
    }

    pub fn match_request(&self, url: &str, domain_rule: Option<&DomainRuleRecord>) -> ShieldMatchResult {
        let t0 = Instant::now();
        if let Some(rule) = domain_rule {
            if rule.adblock_enabled == 0 {
                return ShieldMatchResult {
                    blocked: false,
                    matched_rule: None,
                    bloom_hit: false,
                    latency_ns: t0.elapsed().as_nanos() as u64,
                };
            }
        }

        let lower = url.to_ascii_lowercase();
        let tokens = tokenize_url(&lower);
        let mut bloom_hit = false;

        for token in tokens {
            if !self.test_bloom_token(token) {
                continue;
            }
            bloom_hit = true;
            if let Some(candidates) = self.inverted_index.get(&fnv1a_64(token, 0)) {
                for entry in candidates {
                    if lower.contains(&entry.pattern) {
                        return ShieldMatchResult {
                            blocked: true,
                            matched_rule: Some(entry.pattern.clone()),
                            bloom_hit: true,
                            latency_ns: t0.elapsed().as_nanos() as u64,
                        };
                    }
                }
            }
        }

        ShieldMatchResult {
            blocked: false,
            matched_rule: None,
            bloom_hit,
            latency_ns: t0.elapsed().as_nanos() as u64,
        }
    }

    pub fn strip_tracking_params(&self, raw_url: &str) -> (String, usize) {
        let Some((before_hash, hash)) = raw_url
            .split_once('#')
            .map(|(a, b)| (a, Some(b)))
            .or(Some((raw_url, None)))
        else {
            return (raw_url.to_string(), 0);
        };
        let Some((base, query)) = before_hash.split_once('?') else {
            return (raw_url.to_string(), 0);
        };
        let mut stripped = 0usize;
        let mut kept = Vec::new();
        for pair in query.split('&') {
            if pair.is_empty() {
                continue;
            }
            let key = pair.split('=').next().unwrap_or("").to_ascii_lowercase();
            if TRACKING_PARAMS.contains(&key.as_str()) || key.starts_with("utm_") {
                stripped += 1;
            } else {
                kept.push(pair);
            }
        }
        let mut out = base.to_string();
        if !kept.is_empty() {
            out.push('?');
            out.push_str(&kept.join("&"));
        }
        if let Some(h) = hash {
            out.push('#');
            out.push_str(h);
        }
        (out, stripped)
    }

    pub fn detect_phishing_risk(&self, raw_url: &str) -> PhishingAssessment {
        let mut reasons = Vec::new();
        let mut score = 0u32;
        let lower = raw_url.trim().to_ascii_lowercase();
        let after_scheme = lower.split_once("://").map(|(_, r)| r).unwrap_or(&lower);
        let authority = after_scheme.split(['/', '?', '#']).next().unwrap_or("");
        if authority.contains('@') {
            reasons.push("URL chứa thông tin nhúng trước dấu @ (nguy cơ chuyển hướng lừa đảo).".to_string());
            score += 60;
        }
        let host_port = authority.rsplit('@').next().unwrap_or(authority);
        let host = host_port.split(':').next().unwrap_or(host_port);

        if host.contains("xn--") {
            reasons.push("Tên miền chứa ký tự Punycode đồng dạng Unicode.".to_string());
            score += 55;
        }
        let is_ipv4 = host.split('.').count() == 4 && host.split('.').all(|o| o.parse::<u8>().is_ok());
        if is_ipv4 && !host.starts_with("127.") && !host.starts_with("192.168.") {
            reasons.push("Truy cập trực tiếp qua IP công cộng thay vì tên miền xác thực.".to_string());
            score += 45;
        }

        for brand in PROTECTED_BRAND_DOMAINS {
            if host == *brand || host.ends_with(&format!(".{brand}")) {
                continue;
            }
            let brand_base = brand.split('.').next().unwrap_or(brand);
            if !host.is_empty() && levenshtein(host, brand) <= 2 {
                reasons.push(format!("Tên miền \"{host}\" gần giống thương hiệu \"{brand}\" (nghi ngờ giả mạo)."));
                score += 70;
                break;
            }
            if brand_base.len() >= 6 && host.contains(brand_base) {
                reasons.push(format!("Tên miền giả mạo chứa từ khoá thương hiệu \"{brand_base}\"."));
                score += 50;
                break;
            }
        }

        PhishingAssessment {
            is_suspicious: score >= 45,
            reasons,
            risk_score: score.min(100),
        }
    }

    pub fn compile_wk_content_rule_list_json(&self) -> String {
        let rules: Vec<serde_json::Value> = self
            .all_patterns
            .iter()
            .take(50_000)
            .map(|pat| {
                let escaped = regex::escape(pat);
                serde_json::json!({
                    "trigger": { "url-filter": format!("^https?://([^/]+\\.)?{escaped}") },
                    "action": { "type": "block" }
                })
            })
            .collect();
        serde_json::to_string(&rules).unwrap_or_else(|_| "[]".to_string())
    }

    pub fn stats(&self) -> (usize, usize) {
        (self.bloom.len(), self.rules_count)
    }
}
