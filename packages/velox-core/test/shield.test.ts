import { describe, expect, it } from 'vitest';
import { VeloxShieldEngine } from '../src/shield/adblock.js';

describe('VeloxShieldEngine (L2 Bloom + Tracking Stripper + Anti-Phishing)', () => {
  it('blocks known trackers & ABPVN hosts quickly with 256 KB Bloom filter', () => {
    const shield = new VeloxShieldEngine();
    expect(shield.getStats().bloomBytes).toBe(262_144);

    const adHit = shield.matchRequest('https://securepubads.g.doubleclick.net/gampad/ads?sz=300x250');
    expect(adHit.blocked).toBe(true);
    expect(adHit.bloomHit).toBe(true);

    const vnAdHit = shield.matchRequest('https://media1.admicro.vn/core/adm_tracking.js');
    expect(vnAdHit.blocked).toBe(true);

    const cleanHit = shield.matchRequest('https://developer.mozilla.org/en-US/docs/Web/API');
    expect(cleanHit.blocked).toBe(false);

    // Respect per-domain bypass rule
    const disabled = shield.matchRequest(
      'https://media1.admicro.vn/core/adm_tracking.js',
      'vnexpress.net',
      {
        domain: 'vnexpress.net',
        adblock_enabled: 0,
        fingerprint_level: 'standard',
        ai_excluded: 0,
        hlc_ts: '0:0:0',
        updated_at: 1,
      },
    );
    expect(disabled.blocked).toBe(false);
  });

  it('strips tracking query parameters while keeping functional query params and hash', () => {
    const shield = new VeloxShieldEngine();
    const { cleanUrl, strippedCount } = shield.stripTrackingParams(
      'https://example.com/pricing?plan=pro&utm_source=facebook&fbclid=IwAR123&gclid=xyz#faq',
    );
    expect(strippedCount).toBe(3);
    expect(cleanUrl).toBe('https://example.com/pricing?plan=pro#faq');
  });

  it('detects typosquatting, punycode homograph and legitimate banking domains accurately', () => {
    const shield = new VeloxShieldEngine();
    expect(shield.detectPhishingRisk('https://vietcombank.com.vn/').isSuspicious).toBe(false);
    expect(shield.detectPhishingRisk('https://vietc0mbank.com.vn/login').isSuspicious).toBe(true);
    expect(shield.detectPhishingRisk('https://xn--gogle-1qa.com/').isSuspicious).toBe(true);

    const safariRules = shield.compileContentBlockerJson();
    expect(safariRules.length).toBeGreaterThan(20);
    expect(safariRules[0]?.action.type).toBe('block');
  });
});
