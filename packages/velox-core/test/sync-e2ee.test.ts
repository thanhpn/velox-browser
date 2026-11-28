import { describe, expect, it } from 'vitest';
import {
  HybridLogicalClock,
  createPairingSession,
  decryptSyncPayload,
  derivePairingSharedSecret,
  deriveSyncKeysFromMnemonic,
  encryptSyncPayload,
  generateRecoveryMnemonic24,
  mergeLwwRecord,
  validateRecoveryMnemonic24,
} from '../src/sync/e2ee-crdt.js';

describe('VeloxSyncEngine (24-word E2EE, QR X25519 Pairing & 96-bit HLC CRDT)', () => {
  it('derives ChaCha20-Poly1305 keys from 24-word mnemonic and detects AAD tampering', () => {
    const words = generateRecoveryMnemonic24();
    expect(words).toHaveLength(24);
    expect(validateRecoveryMnemonic24(words)).toBe(true);

    const keys = deriveSyncKeysFromMnemonic(words);
    expect(keys.syncDataKey.equals(keys.relayAuthKey)).toBe(false);

    const aad = 'space|sp_dev|0001:0000:a1';
    const env = encryptSyncPayload(keys.syncDataKey, JSON.stringify({ name: 'Dev' }), aad);
    expect(decryptSyncPayload(keys.syncDataKey, env)).toBe('{"name":"Dev"}');

    expect(() =>
      decryptSyncPayload(keys.syncDataKey, { ...env, aad: 'space|sp_other|0001:0000:a1' }),
    ).toThrow(/giải mã/);
  });

  it('completes X25519 QR pairing within 180s and rejects expired sessions', () => {
    const pcSession = createPairingSession(1_000_000);
    const mobileSession = createPairingSession(1_000_000);

    const sPc = derivePairingSharedSecret(
      pcSession.ephemeralPrivateKeyDerB64,
      mobileSession.ephemeralPublicKeyDerB64,
      pcSession,
      1_050_000,
    );
    const sMob = derivePairingSharedSecret(
      mobileSession.ephemeralPrivateKeyDerB64,
      pcSession.ephemeralPublicKeyDerB64,
      mobileSession,
      1_050_000,
    );
    expect(sPc.equals(sMob)).toBe(true);

    expect(() =>
      derivePairingSharedSecret(
        pcSession.ephemeralPrivateKeyDerB64,
        mobileSession.ephemeralPublicKeyDerB64,
        pcSession,
        1_200_000, // +200s > 180s TTL
      ),
    ).toThrow(/hết hạn/);
  });

  it('maintains monotonic causal HLC order under +5 minute clock skew and converges LWW', () => {
    const macClock = new HybridLogicalClock('macbook-pro', 1_700_000_000_000);
    const iphoneClock = new HybridLogicalClock('iphone-16', 1_700_000_300_000); // +5 min skew

    const hlc1 = macClock.tick(1_700_000_000_000);
    const hlc2 = iphoneClock.tick(1_700_000_300_000);
    const hlc3 = macClock.receive(hlc2, 1_700_000_001_000);

    expect(hlc3 > hlc2).toBe(true);
    expect(hlc2 > hlc1).toBe(true);

    const winner = mergeLwwRecord(
      { id: 'bm_1', title: 'Old', hlc_ts: hlc1 },
      { id: 'bm_1', title: 'New', hlc_ts: hlc3 },
    );
    expect(winner.title).toBe('New');
  });
});
