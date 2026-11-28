use argon2::{Algorithm, Argon2, Params, Version};
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use hkdf::Hkdf;
use rand_core::{OsRng, RngCore};
use sha2::{Digest, Sha256};
use x25519_dalek::{PublicKey, StaticSecret};

use crate::error::VeloxError;

const WORDLIST_256: &[&str; 256] = &[
    "alpha", "amber", "anchor", "atlas", "aurora", "beacon", "breeze", "bridge",
    "cactus", "canyon", "cedar", "cipher", "cloud", "cobalt", "comet", "coral",
    "cosmos", "crest", "crystal", "dawn", "delta", "drift", "dune", "echo",
    "ember", "emerald", "falcon", "fjord", "flame", "flint", "forest", "frost",
    "galaxy", "garnet", "glacier", "granite", "harbor", "haven", "helix", "horizon",
    "indigo", "island", "ivory", "jasper", "juniper", "kelvin", "kestrel", "lagoon",
    "lantern", "larch", "laser", "laurel", "legend", "lichen", "linden", "lotus",
    "lunar", "lynx", "magnet", "maple", "marble", "meadow", "mercury", "meteor",
    "mirage", "mist", "monarch", "mosaic", "nebula", "nectar", "nickel", "nimbus",
    "nordic", "nova", "oasis", "obsidian", "ocean", "olive", "onyx", "opal",
    "orbit", "orchid", "orion", "osprey", "ozone", "palace", "panther", "paradox",
    "pebble", "pelican", "pendulum", "phoenix", "photon", "pioneer", "pixel", "planet",
    "plasma", "plume", "polar", "prism", "pulse", "python", "quantum", "quartz",
    "quasar", "quiver", "radial", "radium", "ranger", "raven", "reactor", "reef",
    "relay", "ridge", "ripple", "river", "rocket", "ruby", "saffron", "sapphire",
    "saturn", "scarlet", "scepter", "sector", "sequoia", "shadow", "shield", "shimmer",
    "sierra", "signal", "silver", "skyline", "slate", "solstice", "sonar", "sonic",
    "spark", "spectrum", "sphere", "spiral", "spruce", "starlight", "stellar", "stone",
    "storm", "strata", "summit", "sunbeam", "surge", "swift", "sycamore", "symbol",
    "tango", "tempest", "terra", "thistle", "thunder", "timber", "titanium", "topaz",
    "torch", "torrent", "trident", "trilogy", "tundra", "turbine", "twilight", "typhoon",
    "ultra", "umber", "umbra", "union", "uranus", "valley", "vanguard", "vapor",
    "vector", "velvet", "verge", "vertex", "vesper", "vibrant", "victory", "viking",
    "violet", "viper", "virtual", "vision", "vista", "vortex", "voyage", "vulcan",
    "walnut", "warden", "wave", "whisper", "willow", "wind", "winter", "wisteria",
    "wonder", "wren", "xenon", "yarrow", "yellow", "yonder", "zealot", "zenith",
    "zephyr", "zero", "zinc", "zircon", "zodiac", "zone", "arbor", "arctic",
    "arrow", "aspen", "aster", "astral", "atom", "audit", "axis", "azalea",
    "azure", "badger", "bamboo", "basalt", "basin", "bayou", "birch", "bison",
    "blizzard", "bloom", "blossom", "bluff", "bolt", "boulder", "bramble", "branch",
    "brass", "brook", "buckle", "cairn", "caldera", "camellia", "canal", "canopy",
    "candor", "carbon", "cardinal", "cascade", "celestial", "cerulean", "chamomile", "citadel",
];

#[derive(Debug, Clone)]
pub struct DerivedSyncKeys {
    pub master_key: [u8; 32],
    pub sync_data_key: [u8; 32],
    pub relay_auth_key: [u8; 32],
}

#[derive(Debug, Clone)]
pub struct EncryptedSyncEnvelope {
    pub nonce: [u8; 24],
    pub ciphertext: Vec<u8>,
    pub aad: String,
}

pub fn generate_recovery_mnemonic_24() -> Vec<String> {
    let mut entropy = [0u8; 24];
    OsRng.fill_bytes(&mut entropy);
    entropy
        .iter()
        .map(|&b| WORDLIST_256[usize::from(b)].to_string())
        .collect()
}

pub fn validate_recovery_mnemonic_24(words: &[String]) -> bool {
    words.len() == 24
        && words
            .iter()
            .all(|w| WORDLIST_256.contains(&w.trim().to_ascii_lowercase().as_str()))
}

/// Real Argon2id KDF + HKDF-SHA256 key hierarchy (docs/04 §3.1).
pub fn derive_sync_keys_argon2id(
    words: &[String],
    salt: &[u8],
    m_cost_kib: u32,
) -> Result<DerivedSyncKeys, VeloxError> {
    if !validate_recovery_mnemonic_24(words) {
        return Err(VeloxError::from_code("SYNC_DECRYPT_FAILED", Some("Chuỗi 24 từ không hợp lệ.")));
    }
    let normalized = words
        .iter()
        .map(|w| w.trim().to_ascii_lowercase())
        .collect::<Vec<_>>()
        .join(" ");
    let params = Params::new(m_cost_kib, 2, 1, Some(32))
        .map_err(|_| VeloxError::from_code("SYNC_DECRYPT_FAILED", None))?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut master_key = [0u8; 32];
    argon2
        .hash_password_into(normalized.as_bytes(), salt, &mut master_key)
        .map_err(|_| VeloxError::from_code("SYNC_DECRYPT_FAILED", None))?;

    let hk = Hkdf::<Sha256>::new(Some(salt), &master_key);
    let mut sync_data_key = [0u8; 32];
    let mut relay_auth_key = [0u8; 32];
    hk.expand(b"velox-sync-data-key", &mut sync_data_key)
        .map_err(|_| VeloxError::from_code("SYNC_DECRYPT_FAILED", None))?;
    hk.expand(b"velox-relay-auth-key", &mut relay_auth_key)
        .map_err(|_| VeloxError::from_code("SYNC_DECRYPT_FAILED", None))?;

    Ok(DerivedSyncKeys {
        master_key,
        sync_data_key,
        relay_auth_key,
    })
}

/// Real 24-byte-nonce XChaCha20-Poly1305 AEAD bound to entity metadata AAD.
pub fn encrypt_sync_payload(
    sync_data_key: &[u8; 32],
    plaintext: &str,
    aad: &str,
) -> Result<EncryptedSyncEnvelope, VeloxError> {
    let cipher = XChaCha20Poly1305::new(sync_data_key.into());
    let mut nonce = [0u8; 24];
    OsRng.fill_bytes(&mut nonce);
    let xnonce = XNonce::from_slice(&nonce);
    let ciphertext = cipher
        .encrypt(
            xnonce,
            Payload {
                msg: plaintext.as_bytes(),
                aad: aad.as_bytes(),
            },
        )
        .map_err(|_| VeloxError::from_code("SYNC_DECRYPT_FAILED", None))?;
    Ok(EncryptedSyncEnvelope {
        nonce,
        ciphertext,
        aad: aad.to_string(),
    })
}

pub fn decrypt_sync_payload(
    sync_data_key: &[u8; 32],
    env: &EncryptedSyncEnvelope,
) -> Result<String, VeloxError> {
    let cipher = XChaCha20Poly1305::new(sync_data_key.into());
    let xnonce = XNonce::from_slice(&env.nonce);
    let plain = cipher
        .decrypt(
            xnonce,
            Payload {
                msg: &env.ciphertext,
                aad: env.aad.as_bytes(),
            },
        )
        .map_err(|_| VeloxError::from_code("SYNC_DECRYPT_FAILED", None))?;
    String::from_utf8(plain).map_err(|_| VeloxError::from_code("SYNC_DECRYPT_FAILED", None))
}

pub struct PairingSession {
    pub session_id: String,
    pub secret: StaticSecret,
    pub public_key_bytes: [u8; 32],
    pub expires_at_ms: i64,
    pub used: bool,
}

impl PairingSession {
    pub fn create(now_ms: i64) -> Self {
        let secret = StaticSecret::random_from_rng(OsRng);
        let public = PublicKey::from(&secret);
        let mut sid = [0u8; 12];
        OsRng.fill_bytes(&mut sid);
        Self {
            session_id: sid.iter().map(|b| format!("{b:02x}")).collect(),
            secret,
            public_key_bytes: public.to_bytes(),
            expires_at_ms: now_ms + 180_000,
            used: false,
        }
    }

    pub fn derive_shared_secret(
        &self,
        remote_pub_bytes: &[u8; 32],
        now_ms: i64,
    ) -> Result<[u8; 32], VeloxError> {
        if self.used || now_ms > self.expires_at_ms {
            return Err(VeloxError::from_code("SYNC_PAIRING_EXPIRED", None));
        }
        let remote_pub = PublicKey::from(*remote_pub_bytes);
        let shared = self.secret.diffie_hellman(&remote_pub);
        let digest = Sha256::digest(shared.as_bytes());
        let mut out = [0u8; 32];
        out.copy_from_slice(&digest);
        Ok(out)
    }
}

/// Monotonic 96-bit Hybrid Logical Clock: 48-bit wall_ms + 16-bit counter + 32-bit device_hash.
pub struct HybridLogicalClock {
    wall_ms: u64,
    counter: u16,
    pub device_hash: String,
}

impl HybridLogicalClock {
    pub fn new(device_id: &str, initial_wall_ms: u64) -> Self {
        let d = Sha256::digest(device_id.as_bytes());
        let hex: String = d[..4].iter().map(|b| format!("{b:02x}")).collect();
        Self {
            wall_ms: initial_wall_ms,
            counter: 0,
            device_hash: hex,
        }
    }

    fn bump_counter(&mut self) {
        if self.counter == u16::MAX {
            self.wall_ms += 1;
            self.counter = 0;
        } else {
            self.counter += 1;
        }
    }

    pub fn tick(&mut self, physical_now_ms: u64) -> String {
        if physical_now_ms > self.wall_ms {
            self.wall_ms = physical_now_ms;
            self.counter = 0;
        } else {
            self.bump_counter();
        }
        self.format()
    }

    pub fn receive(&mut self, remote_hlc: &str, physical_now_ms: u64) -> String {
        let mut parts = remote_hlc.split(':');
        let remote_wall = parts
            .next()
            .and_then(|s| u64::from_str_radix(s, 16).ok())
            .unwrap_or(0);
        let remote_counter = parts
            .next()
            .and_then(|s| u16::from_str_radix(s, 16).ok())
            .unwrap_or(0);

        let max_wall = self.wall_ms.max(remote_wall).max(physical_now_ms);
        if max_wall == self.wall_ms && max_wall == remote_wall {
            let max_c = self.counter.max(remote_counter);
            if max_c == u16::MAX {
                self.wall_ms = max_wall + 1;
                self.counter = 0;
            } else {
                self.wall_ms = max_wall;
                self.counter = max_c + 1;
            }
        } else if max_wall == self.wall_ms {
            self.bump_counter();
        } else if max_wall == remote_wall {
            if remote_counter == u16::MAX {
                self.wall_ms = max_wall + 1;
                self.counter = 0;
            } else {
                self.wall_ms = max_wall;
                self.counter = remote_counter + 1;
            }
        } else {
            self.wall_ms = max_wall;
            self.counter = 0;
        }
        self.format()
    }

    fn format(&self) -> String {
        format!("{:012x}:{:04x}:{}", self.wall_ms, self.counter, self.device_hash)
    }
}
