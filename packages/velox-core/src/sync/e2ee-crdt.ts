import {
  createCipheriv,
  createDecipheriv,
  createHash,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  scryptSync,
} from 'node:crypto';
import { VeloxError } from '../ai/error-codes.js';

export interface DerivedSyncKeys {
  masterKey: Buffer;
  syncDataKey: Buffer;
  relayAuthKey: Buffer;
}

export interface EncryptedSyncEnvelope {
  nonce: Uint8Array;
  ciphertext: Uint8Array;
  authTag: Uint8Array;
  aad: string;
}

export interface HlcTimestamp {
  wallMs: number;
  counter: number;
  deviceHash: string;
}

export interface PairingSession {
  sessionId: string;
  ephemeralPublicKeyDerB64: string;
  ephemeralPrivateKeyDerB64: string;
  expiresAtMs: number;
  used: boolean;
}

// Curated deterministic 256-word BIP-style vocabulary for clean offline 24-word mnemonics
const WORD_PREFIXES = [
  'alpha', 'amber', 'anchor', 'atlas', 'aurora', 'beacon', 'breeze', 'bridge',
  'cactus', 'canyon', 'cedar', 'cipher', 'cloud', 'cobalt', 'comet', 'coral',
  'cosmos', 'crest', 'crystal', 'dawn', 'delta', 'drift', 'dune', 'echo',
  'ember', 'emerald', 'falcon', 'fjord', 'flame', 'flint', 'forest', 'frost',
  'galaxy', 'garnet', 'glacier', 'granite', 'harbor', 'haven', 'helix', 'horizon',
  'indigo', 'island', 'ivory', 'jasper', 'juniper', 'kelvin', 'kestrel', 'lagoon',
  'lantern', 'larch', 'laser', 'laurel', 'legend', 'lichen', 'linden', 'lotus',
  'lunar', 'lynx', 'magnet', 'maple', 'marble', 'meadow', 'mercury', 'meteor',
  'mirage', 'mist', 'monarch', 'mosaic', 'nebula', 'nectar', 'nickel', 'nimbus',
  'nordic', 'nova', 'oasis', 'obsidian', 'ocean', 'olive', 'onyx', 'opal',
  'orbit', 'orchid', 'orion', 'osprey', 'ozone', 'palace', 'panther', 'paradox',
  'pebble', 'pelican', 'pendulum', 'phoenix', 'photon', 'pioneer', 'pixel', 'planet',
  'plasma', 'plume', 'polar', 'prism', 'pulse', 'python', 'quantum', 'quartz',
  'quasar', 'quiver', 'radial', 'radium', 'ranger', 'raven', 'reactor', 'reef',
  'relay', 'ridge', 'ripple', 'river', 'rocket', 'ruby', 'saffron', 'sapphire',
  'saturn', 'scarlet', 'scepter', 'sector', 'sequoia', 'shadow', 'shield', 'shimmer',
  'sierra', 'signal', 'silver', 'skyline', 'slate', 'solstice', 'sonar', 'sonic',
  'spark', 'spectrum', 'sphere', 'spiral', 'spruce', 'starlight', 'stellar', 'stone',
  'storm', 'strata', 'summit', 'sunbeam', 'surge', 'swift', 'sycamore', 'symbol',
  'tango', 'tempest', 'terra', 'thistle', 'thunder', 'timber', 'titanium', 'topaz',
  'torch', 'torrent', 'trident', 'trilogy', 'tundra', 'turbine', 'twilight', 'typhoon',
  'ultra', 'umber', 'umbra', 'union', 'uranus', 'valley', 'vanguard', 'vapor',
  'vector', 'velvet', 'verge', 'vertex', 'vesper', 'vibrant', 'victory', 'viking',
  'violet', 'viper', 'virtual', 'vision', 'vista', 'vortex', 'voyage', 'vulcan',
  'walnut', 'warden', 'wave', 'whisper', 'willow', 'wind', 'winter', 'wisteria',
  'wonder', 'wren', 'xenon', 'yarrow', 'yellow', 'yonder', 'zealot', 'zenith',
  'zephyr', 'zero', 'zinc', 'zircon', 'zodiac', 'zone', 'amber2', 'arbor',
  'arctic', 'arrow', 'aspen', 'aster', 'astral', 'atom', 'audit', 'axis',
  'azalea', 'azure', 'badger', 'bamboo', 'basalt', 'basin', 'bayou', 'birch',
  'bison', 'blizzard', 'bloom', 'blossom', 'bluff', 'bolt', 'boulder', 'bramble',
  'branch', 'brass', 'brook', 'brushed', 'buckle', 'cairn', 'caldera', 'camellia',
  'canal', 'candor', 'canopy', 'canto', 'caravel', 'carbon', 'cardinal', 'cascade',
];

const WORD_TO_BYTE = new Map(WORD_PREFIXES.map((w, idx) => [w, idx]));

export function generateRecoveryMnemonic24(): string[] {
  const entropy = randomBytes(24);
  return Array.from(entropy, (b) => WORD_PREFIXES[b]!);
}

export function validateRecoveryMnemonic24(words: string[]): boolean {
  if (words.length !== 24) return false;
  return words.every((w) => WORD_TO_BYTE.has(w.trim().toLowerCase()));
}

export function deriveSyncKeysFromMnemonic(
  words: string[],
  chainSalt = 'velox-e2ee-chain-v1',
): DerivedSyncKeys {
  if (!validateRecoveryMnemonic24(words)) {
    throw new VeloxError('SYNC_DECRYPT_FAILED', 'Chuỗi 24 từ không hợp lệ.');
  }
  const normalized = words.map((w) => w.trim().toLowerCase()).join(' ');
  const masterKey = scryptSync(normalized, chainSalt, 32, { N: 16384, r: 8, p: 1 });
  const syncDataKey = Buffer.from(
    hkdfSync('sha256', masterKey, chainSalt, 'velox-sync-data-key', 32),
  );
  const relayAuthKey = Buffer.from(
    hkdfSync('sha256', masterKey, chainSalt, 'velox-relay-auth-key', 32),
  );
  return { masterKey, syncDataKey, relayAuthKey };
}

/**
 * Encrypts CRDT payload using ChaCha20-Poly1305 AEAD bound to (entityType | entityId | hlcTs).
 */
export function encryptSyncPayload(
  syncDataKey: Buffer,
  plaintextJson: string,
  aad: string,
): EncryptedSyncEnvelope {
  const nonce = randomBytes(12);
  const plainBuf = Buffer.from(plaintextJson, 'utf8');
  const cipher = createCipheriv('chacha20-poly1305', syncDataKey, nonce, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(aad, 'utf8'), { plaintextLength: plainBuf.byteLength });
  const ciphertext = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return { nonce, ciphertext, authTag, aad };
}

export function decryptSyncPayload(
  syncDataKey: Buffer,
  envelope: EncryptedSyncEnvelope,
): string {
  try {
    const decipher = createDecipheriv('chacha20-poly1305', syncDataKey, envelope.nonce, {
      authTagLength: 16,
    });
    decipher.setAAD(Buffer.from(envelope.aad, 'utf8'), {
      plaintextLength: envelope.ciphertext.byteLength,
    });
    decipher.setAuthTag(Buffer.from(envelope.authTag));
    const plain = Buffer.concat([
      decipher.update(envelope.ciphertext),
      decipher.final(),
    ]);
    return plain.toString('utf8');
  } catch {
    throw new VeloxError('SYNC_DECRYPT_FAILED');
  }
}

export function createPairingSession(nowMs = Date.now()): PairingSession {
  const pair = generateKeyPairSync('x25519', {
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'der' },
  });
  return {
    sessionId: randomBytes(12).toString('hex'),
    ephemeralPublicKeyDerB64: pair.publicKey.toString('base64'),
    ephemeralPrivateKeyDerB64: pair.privateKey.toString('base64'),
    expiresAtMs: nowMs + 180_000,
    used: false,
  };
}

export function derivePairingSharedSecret(
  localPrivateKeyDerB64: string,
  remotePublicKeyDerB64: string,
  session: PairingSession,
  nowMs = Date.now(),
): Buffer {
  if (session.used || nowMs > session.expiresAtMs) {
    throw new VeloxError('SYNC_PAIRING_EXPIRED');
  }
  const { createPrivateKey, createPublicKey } = require('node:crypto') as typeof import('node:crypto');
  const privKey = createPrivateKey({
    key: Buffer.from(localPrivateKeyDerB64, 'base64'),
    format: 'der',
    type: 'pkcs8',
  });
  const pubKey = createPublicKey({
    key: Buffer.from(remotePublicKeyDerB64, 'base64'),
    format: 'der',
    type: 'spki',
  });
  const shared = diffieHellman({ privateKey: privKey, publicKey: pubKey });
  return createHash('sha256').update(shared).digest();
}

/**
 * 96-bit Hybrid Logical Clock (HLC): 48-bit wallMs + 16-bit counter + 32-bit deviceHash.
 */
export class HybridLogicalClock {
  private wallMs: number;
  private counter = 0;
  public readonly deviceHash: string;

  constructor(deviceId: string, initialWallMs = Date.now()) {
    this.wallMs = initialWallMs;
    this.deviceHash = createHash('sha256').update(deviceId).digest('hex').slice(0, 8);
  }

  tick(physicalNowMs = Date.now()): string {
    if (physicalNowMs > this.wallMs) {
      this.wallMs = physicalNowMs;
      this.counter = 0;
    } else {
      this.counter += 1;
    }
    return formatHlc(this.wallMs, this.counter, this.deviceHash);
  }

  receive(remoteHlcStr: string, physicalNowMs = Date.now()): string {
    const remote = parseHlc(remoteHlcStr);
    const maxWall = Math.max(this.wallMs, remote.wallMs, physicalNowMs);
    if (maxWall === this.wallMs && maxWall === remote.wallMs) {
      this.counter = Math.max(this.counter, remote.counter) + 1;
    } else if (maxWall === this.wallMs) {
      this.counter += 1;
    } else if (maxWall === remote.wallMs) {
      this.counter = remote.counter + 1;
    } else {
      this.counter = 0;
    }
    this.wallMs = maxWall;
    return formatHlc(this.wallMs, this.counter, this.deviceHash);
  }
}

export function formatHlc(wallMs: number, counter: number, deviceHash: string): string {
  return `${Math.max(0, Math.floor(wallMs)).toString(16).padStart(12, '0')}:${Math.max(0, counter & 0xffff)
    .toString(16)
    .padStart(4, '0')}:${deviceHash.slice(0, 8)}`;
}

export function parseHlc(hlc: string): HlcTimestamp {
  const [wHex = '0', cHex = '0', deviceHash = '00000000'] = hlc.split(':');
  return {
    wallMs: Number.parseInt(wHex, 16) || 0,
    counter: Number.parseInt(cHex, 16) || 0,
    deviceHash,
  };
}

export function compareHlc(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function mergeLwwRecord<T extends { hlc_ts: string }>(local: T | undefined, remote: T): T {
  if (!local) return remote;
  return compareHlc(remote.hlc_ts, local.hlc_ts) > 0 ? remote : local;
}
