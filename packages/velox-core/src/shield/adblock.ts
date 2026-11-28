import type { DomainRuleRecord } from '../types.js';

export interface ShieldRuleEntry {
  id: string;
  pattern: string;
  keyToken: string;
}

export interface ShieldMatchResult {
  blocked: boolean;
  matchedRule?: string;
  bloomHit: boolean;
  latencyNs: number;
}

export interface PhishingAssessment {
  isSuspicious: boolean;
  reasons: string[];
  riskScore: number;
}

const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'fbclid',
  'gclid',
  'yclid',
  'mc_eid',
  'mc_cid',
  'msclkid',
  'igshid',
  'si',
]);

const DEFAULT_ADBLOCK_HOSTS = [
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'google-analytics.com',
  'googletagmanager.com',
  'adservice.google.com',
  'connect.facebook.net',
  'pixel.facebook.com',
  'ads-twitter.com',
  'analytics.tiktok.com',
  'admicro.vn',
  'admicro1.vcmedia.vn',
  'ants.vn',
  'eclick.vn',
  'novanet.vn',
  'taboola.com',
  'outbrain.com',
  'criteo.com',
  'scorecardresearch.com',
  'hotjar.com',
  'mixpanel.com',
  'segment.io',
  'adsrvr.org',
  'pubmatic.com',
  'rubiconproject.com',
];

const PROTECTED_BRAND_DOMAINS = [
  'vietcombank.com.vn',
  'mbbank.com.vn',
  'techcombank.com.vn',
  'bidv.com.vn',
  'acb.com.vn',
  'google.com',
  'github.com',
  'apple.com',
  'microsoft.com',
  'paypal.com',
];

const BLOOM_BITS = 2_097_152; // 256 KB L2-Cache Bloom Filter
const BLOOM_BYTES = BLOOM_BITS / 8;
const BLOOM_K = 8;

function fnv1a64(input: string, seedOffset = 0n): bigint {
  let hash = 0xcbf29ce484222325n ^ seedOffset;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < input.length; i++) {
    hash ^= BigInt(input.charCodeAt(i));
    hash = (hash * prime) & mask;
  }
  return hash;
}

function tokenizeUrl(url: string): string[] {
  const lower = url.toLowerCase();
  const tokens: string[] = [];
  let start = -1;
  for (let i = 0; i <= lower.length; i++) {
    const ch = i < lower.length ? lower.charCodeAt(i) : 0;
    const isAlnum = (ch >= 97 && ch <= 122) || (ch >= 48 && ch <= 57);
    if (isAlnum) {
      if (start === -1) start = i;
    } else if (start !== -1) {
      if (i - start >= 3) {
        tokens.push(lower.slice(start, i));
      }
      start = -1;
    }
  }
  return tokens;
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp = new Int32Array(n + 1);
  for (let j = 0; j <= n; j++) dp[j] = j;
  for (let i = 1; i <= m; i++) {
    let prev = i - 1;
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j]!;
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n]!;
}

/**
 * 2-Tier L2-Cache Bloom Filter + Token-Hash Inverted Index ad/tracker filter,
 * Link Tracking Stripper, Anti-Phishing detector, and iOS WKContentRuleList compiler.
 */
export class VeloxShieldEngine {
  private readonly bloom = new Uint8Array(BLOOM_BYTES);
  private readonly invertedIndex = new Map<bigint, ShieldRuleEntry[]>();
  private readonly customPatterns: ShieldRuleEntry[] = [];

  constructor(extraPatterns: string[] = []) {
    for (const host of DEFAULT_ADBLOCK_HOSTS) {
      this.addRule(host);
    }
    for (const pattern of extraPatterns) {
      this.addRule(pattern);
    }
  }

  private setBloomToken(token: string): void {
    const h1 = fnv1a64(token, 0x9e3779b97f4a7c15n);
    const h2 = fnv1a64(token, 0xc2b2ae3d27d4eb4fn) | 1n;
    const mod = BigInt(BLOOM_BITS);
    for (let k = 0n; k < BigInt(BLOOM_K); k++) {
      const bitIndex = Number((h1 + k * h2) % mod);
      this.bloom[bitIndex >> 3]! |= 1 << (bitIndex & 7);
    }
  }

  private testBloomToken(token: string): boolean {
    const h1 = fnv1a64(token, 0x9e3779b97f4a7c15n);
    const h2 = fnv1a64(token, 0xc2b2ae3d27d4eb4fn) | 1n;
    const mod = BigInt(BLOOM_BITS);
    for (let k = 0n; k < BigInt(BLOOM_K); k++) {
      const bitIndex = Number((h1 + k * h2) % mod);
      if ((this.bloom[bitIndex >> 3]! & (1 << (bitIndex & 7))) === 0) {
        return false;
      }
    }
    return true;
  }

  addRule(pattern: string): void {
    const clean = pattern.trim().toLowerCase();
    if (!clean) return;
    const tokens = tokenizeUrl(clean);
    // Prefer longest distinctive token (e.g. 'doubleclick', 'admicro', 'fbevents')
    const keyToken =
      tokens.sort((a, b) => b.length - a.length)[0] ?? clean;
    const entry: ShieldRuleEntry = {
      id: `rule_${this.customPatterns.length + 1}`,
      pattern: clean,
      keyToken,
    };
    this.customPatterns.push(entry);
    this.setBloomToken(keyToken);
    const keyHash = fnv1a64(keyToken);
    const bucket = this.invertedIndex.get(keyHash);
    if (bucket) {
      bucket.push(entry);
    } else {
      this.invertedIndex.set(keyHash, [entry]);
    }
  }

  matchRequest(url: string, _firstPartyDomain = '', domainRule?: DomainRuleRecord): ShieldMatchResult {
    const t0 = performance.now();
    if (domainRule && domainRule.adblock_enabled === 0) {
      return { blocked: false, bloomHit: false, latencyNs: Math.round((performance.now() - t0) * 1e6) };
    }

    const lower = url.toLowerCase();
    const tokens = tokenizeUrl(lower);
    let bloomHit = false;

    for (const token of tokens) {
      if (!this.testBloomToken(token)) continue;
      bloomHit = true;
      const candidates = this.invertedIndex.get(fnv1a64(token));
      if (!candidates) continue;
      for (const candidate of candidates) {
        if (lower.includes(candidate.pattern)) {
          return {
            blocked: true,
            matchedRule: candidate.pattern,
            bloomHit: true,
            latencyNs: Math.round((performance.now() - t0) * 1e6),
          };
        }
      }
    }

    return {
      blocked: false,
      bloomHit,
      latencyNs: Math.round((performance.now() - t0) * 1e6),
    };
  }

  stripTrackingParams(rawUrl: string): { cleanUrl: string; strippedCount: number } {
    try {
      const parsed = new URL(rawUrl);
      let strippedCount = 0;
      for (const key of [...parsed.searchParams.keys()]) {
        const lower = key.toLowerCase();
        if (TRACKING_PARAMS.has(lower) || lower.startsWith('utm_')) {
          parsed.searchParams.delete(key);
          strippedCount += 1;
        }
      }
      return { cleanUrl: parsed.toString(), strippedCount };
    } catch {
      return { cleanUrl: rawUrl, strippedCount: 0 };
    }
  }

  detectPhishingRisk(rawUrl: string): PhishingAssessment {
    const reasons: string[] = [];
    let riskScore = 0;

    try {
      const parsed = new URL(rawUrl);
      const host = parsed.hostname.toLowerCase();

      if (host.includes('xn--')) {
        reasons.push('Tên miền chứa ký tự Punycode (nguy cơ giả mạo đồng dạng Unicode).');
        riskScore += 55;
      }

      if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) && !host.startsWith('127.') && !host.startsWith('192.168.')) {
        reasons.push('Truy cập trực tiếp qua địa chỉ IP công cộng thay vì tên miền xác thực.');
        riskScore += 45;
      }

      if (parsed.username || parsed.password) {
        reasons.push('URL chứa thông tin đăng nhập nhúng trước dấu @ (chiêu lừa chuyển hướng).');
        riskScore += 60;
      }

      for (const brand of PROTECTED_BRAND_DOMAINS) {
        if (host === brand || host.endsWith(`.${brand}`)) continue;
        const hostBase = host.split('.').slice(0, -1).join('.');
        const brandBase = brand.split('.').slice(0, -1).join('.');
        if (hostBase.length >= 5 && levenshtein(host, brand) <= 2) {
          reasons.push(`Tên miền "${host}" gần giống thương hiệu "${brand}" (nghi ngờ typosquatting).`);
          riskScore += 70;
          break;
        }
        if (brandBase.length >= 6 && host.includes(brandBase) && !host.endsWith(brand)) {
          reasons.push(`Tên miền giả mạo chứa từ khoá thương hiệu "${brandBase}" ở tên miền phụ.`);
          riskScore += 50;
          break;
        }
      }
    } catch {
      return { isSuspicious: false, reasons: [], riskScore: 0 };
    }

    return {
      isSuspicious: riskScore >= 45,
      reasons,
      riskScore: Math.min(100, riskScore),
    };
  }

  compileContentBlockerJson(): Array<{
    trigger: { 'url-filter': string };
    action: { type: 'block' };
  }> {
    return this.customPatterns.slice(0, 50_000).map((entry) => ({
      trigger: {
        'url-filter': `^https?://([^/]+\\.)?${entry.pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
      },
      action: { type: 'block' },
    }));
  }

  getStats(): { bloomBytes: number; ruleCount: number } {
    return {
      bloomBytes: this.bloom.byteLength,
      ruleCount: this.customPatterns.length,
    };
  }
}
