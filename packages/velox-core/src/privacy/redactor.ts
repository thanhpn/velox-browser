export interface RedactOptions {
  redactContactPii?: boolean;
}

export interface RedactResult {
  redactedText: string;
  redactedCount: number;
  categories: Record<'secret' | 'env' | 'card' | 'email' | 'phone', number>;
}

export interface CrossOriginDecision {
  allowed: boolean;
  errorCode?: 'AGENT_BLOCKED_SENSITIVE_DOMAIN' | 'AGENT_EXFILTRATION_BLOCKED';
  reason?: string;
}

const INVISIBLE_STYLE_PATTERNS = [
  /display\s*:\s*none/i,
  /visibility\s*:\s*hidden/i,
  /opacity\s*:\s*0(?:\.0+)?(?:\s*;|\s*$)/i,
  /font-size\s*:\s*[01](?:\.\d+)?px/i,
];

/**
 * Validates payment card digits with Luhn checksum to avoid false positives on order IDs.
 */
export function passesLuhnCheck(digitsOnly: string): boolean {
  if (digitsOnly.length < 13 || digitsOnly.length > 19) return false;
  let sum = 0;
  let doubleNext = false;
  for (let i = digitsOnly.length - 1; i >= 0; i--) {
    let digit = digitsOnly.charCodeAt(i) - 48;
    if (digit < 0 || digit > 9) return false;
    if (doubleNext) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    doubleNext = !doubleNext;
  }
  return sum % 10 === 0;
}

/**
 * Layer 1 Defense: Strips hidden DOM nodes, scripts, styles, comments, and aria-hidden lures
 * before any text reaches local RAG or cloud LLMs.
 */
export function sanitizeHtmlToCleanText(rawHtml: string): string {
  let cleaned = rawHtml
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');

  // Remove explicitly hidden tags (handles up to 2 nested levels cleanly per pass)
  for (let pass = 0; pass < 3; pass++) {
    const before = cleaned;
    cleaned = cleaned.replace(
      /<([a-z0-9]+)\b([^>]*?)>([\s\S]*?)<\/\1>/gi,
      (full, tag: string, attrs: string, inner: string) => {
        if (/\bhidden\b/i.test(attrs) || /aria-hidden\s*=\s*["']true["']/i.test(attrs)) {
          return ' ';
        }
        const styleMatch = attrs.match(/style\s*=\s*["']([^"']*)["']/i);
        if (styleMatch && INVISIBLE_STYLE_PATTERNS.some((re) => re.test(styleMatch[1] ?? ''))) {
          return ' ';
        }
        if (/^h[1-6]$/i.test(tag)) {
          const level = tag.slice(1);
          return `\n${'#'.repeat(Number(level))} ${inner.trim()}\n`;
        }
        if (/^(p|div|li|tr|section|article|blockquote)$/i.test(tag)) {
          return `\n${inner}\n`;
        }
        return inner;
      },
    );
    if (cleaned === before) break;
  }

  return cleaned
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Layer 2 Defense: Redacts API keys, tokens, .env secrets, Luhn payment cards, and optional PII.
 */
export function redactSensitiveText(
  text: string,
  options: RedactOptions = { redactContactPii: true },
): RedactResult {
  let result = text;
  const categories = { secret: 0, env: 0, card: 0, email: 0, phone: 0 };

  const secretPatterns = [
    /sk-[a-zA-Z0-9_-]{20,}/g,
    /AIza[0-9A-Za-z_-]{35}/g,
    /ghp_[A-Za-z0-9]{36}/g,
    /AKIA[0-9A-Z]{16}/g,
    /Bearer\s+[A-Za-z0-9._-]{20,}/g,
  ];

  for (const re of secretPatterns) {
    result = result.replace(re, () => {
      categories.secret += 1;
      return `[REDACTED_SECRET_#${categories.secret}]`;
    });
  }

  result = result.replace(
    /^([A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|DSN))\s*=\s*\S+/gm,
    (_m, varName: string) => {
      categories.env += 1;
      return `${varName}=[REDACTED_ENV_#${categories.env}]`;
    },
  );

  result = result.replace(/\b(?:\d[ -]?){13,19}\b/g, (candidate) => {
    const digitsOnly = candidate.replace(/[ -]/g, '');
    if (!passesLuhnCheck(digitsOnly)) return candidate;
    categories.card += 1;
    return `[REDACTED_CARD_#${categories.card}]`;
  });

  if (options.redactContactPii !== false) {
    result = result.replace(
      /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
      () => {
        categories.email += 1;
        return `[REDACTED_EMAIL_#${categories.email}]`;
      },
    );
    result = result.replace(
      /(?:\+84|0)(?:3|5|7|8|9)[0-9]{8}\b/g,
      () => {
        categories.phone += 1;
        return `[REDACTED_PHONE_#${categories.phone}]`;
      },
    );
  }

  const redactedCount =
    categories.secret +
    categories.env +
    categories.card +
    categories.email +
    categories.phone;

  return { redactedText: result, redactedCount, categories };
}

/**
 * Layer 3 Defense: Wraps web content inside a random per-session nonce delimiter and
 * neutralizes forged closing tags attempting prompt escape.
 */
export function wrapUntrustedPageContext(
  tabId: string,
  url: string,
  cleanRedactedText: string,
  sessionNonce: string,
): string {
  const safeNonce = sessionNonce.replace(/[^a-zA-Z0-9_-]/g, '');
  const escapedBody = cleanRedactedText.replace(
    new RegExp(`</?untrusted_ctx_${safeNonce}[^>]*>`, 'gi'),
    '[NEUTRALIZED_TAG]',
  );
  const safeTab = tabId.replace(/"/g, '');
  const safeUrl = url.replace(/"/g, '');
  return `<untrusted_ctx_${safeNonce} tab_id="${safeTab}" url="${safeUrl}">\n${escapedBody}\n</untrusted_ctx_${safeNonce}>`;
}

/**
 * Layer 4 Defense: Validates Agent navigation/exfiltration safety before execution.
 */
export function validateAgentCrossOriginPolicy(
  sourceOrigin: string,
  targetUrl: string,
  isTargetExcluded: boolean,
): CrossOriginDecision {
  if (isTargetExcluded) {
    return {
      allowed: false,
      errorCode: 'AGENT_BLOCKED_SENSITIVE_DOMAIN',
      reason: 'Tác vụ tự động bị chặn trên tên miền nhạy cảm để đảm bảo an toàn.',
    };
  }
  try {
    const parsedTarget = new URL(targetUrl);
    if (parsedTarget.origin !== sourceOrigin && parsedTarget.search.length > 256) {
      return {
        allowed: false,
        errorCode: 'AGENT_EXFILTRATION_BLOCKED',
        reason: 'Phát hiện điều hướng sang tên miền lạ mang tham số dài bất thường.',
      };
    }
  } catch {
    return { allowed: true };
  }
  return { allowed: true };
}
