use std::collections::HashMap;
use std::sync::{Arc, RwLock};

use crate::error::VeloxError;

pub trait KeychainVault: Send + Sync {
    fn set_secret(&self, ref_id: &str, secret: &str) -> Result<(), VeloxError>;
    fn get_secret(&self, ref_id: &str) -> Result<Option<String>, VeloxError>;
    fn has_secret(&self, ref_id: &str) -> bool;
    fn delete_secret(&self, ref_id: &str) -> Result<(), VeloxError>;
}

/// Volatile in-memory vault (zero disk writes) used for headless tests & fallback.
#[derive(Debug, Default, Clone)]
pub struct InMemoryVault {
    entries: Arc<RwLock<HashMap<String, String>>>,
}

impl InMemoryVault {
    pub fn new() -> Self {
        Self::default()
    }
}

impl KeychainVault for InMemoryVault {
    fn set_secret(&self, ref_id: &str, secret: &str) -> Result<(), VeloxError> {
        let mut guard = self
            .entries
            .write()
            .map_err(|_| VeloxError::from_code("KEYCHAIN_LOCK_ERROR", None))?;
        let trimmed = secret.trim();
        if trimmed.is_empty() {
            guard.remove(ref_id);
        } else {
            guard.insert(ref_id.to_string(), trimmed.to_string());
        }
        Ok(())
    }

    fn get_secret(&self, ref_id: &str) -> Result<Option<String>, VeloxError> {
        let guard = self
            .entries
            .read()
            .map_err(|_| VeloxError::from_code("KEYCHAIN_LOCK_ERROR", None))?;
        Ok(guard.get(ref_id).cloned())
    }

    fn has_secret(&self, ref_id: &str) -> bool {
        self.entries
            .read()
            .map(|g| g.contains_key(ref_id))
            .unwrap_or(false)
    }

    fn delete_secret(&self, ref_id: &str) -> Result<(), VeloxError> {
        let mut guard = self
            .entries
            .write()
            .map_err(|_| VeloxError::from_code("KEYCHAIN_LOCK_ERROR", None))?;
        guard.remove(ref_id);
        Ok(())
    }
}

/// OS Hardware Keychain Vault: uses Apple macOS Security.framework Keychain Services directly
/// on macOS (or volatile process-memory vault if Keychain interaction is blocked).
pub struct NativeKeychainVault {
    service: String,
    fallback: InMemoryVault,
}

impl NativeKeychainVault {
    pub fn new(service: &str) -> Self {
        Self {
            service: service.to_string(),
            fallback: InMemoryVault::new(),
        }
    }
}

#[cfg(target_os = "macos")]
impl KeychainVault for NativeKeychainVault {
    fn set_secret(&self, ref_id: &str, secret: &str) -> Result<(), VeloxError> {
        let trimmed = secret.trim();
        if trimmed.is_empty() {
            return self.delete_secret(ref_id);
        }
        match security_framework::passwords::set_generic_password(
            &self.service,
            ref_id,
            trimmed.as_bytes(),
        ) {
            Ok(()) => {
                let _ = self.fallback.set_secret(ref_id, "");
                Ok(())
            }
            Err(_) => {
                // Keep volatile process-memory only — NEVER write plaintext secrets to disk
                self.fallback.set_secret(ref_id, trimmed)
            }
        }
    }

    fn get_secret(&self, ref_id: &str) -> Result<Option<String>, VeloxError> {
        if let Some(mem) = self.fallback.get_secret(ref_id)? {
            return Ok(Some(mem));
        }
        match security_framework::passwords::get_generic_password(&self.service, ref_id) {
            Ok(bytes) => {
                let s = String::from_utf8(bytes)
                    .map_err(|_| VeloxError::from_code("AI_KEY_INVALID", None))?;
                Ok(Some(s))
            }
            Err(_) => Ok(None),
        }
    }

    fn has_secret(&self, ref_id: &str) -> bool {
        if self.fallback.has_secret(ref_id) {
            return true;
        }
        security_framework::passwords::get_generic_password(&self.service, ref_id).is_ok()
    }

    fn delete_secret(&self, ref_id: &str) -> Result<(), VeloxError> {
        let _ = self.fallback.delete_secret(ref_id);
        let _ = security_framework::passwords::delete_generic_password(&self.service, ref_id);
        Ok(())
    }
}

#[cfg(not(target_os = "macos"))]
impl KeychainVault for NativeKeychainVault {
    fn set_secret(&self, ref_id: &str, secret: &str) -> Result<(), VeloxError> {
        self.fallback.set_secret(ref_id, secret)
    }

    fn get_secret(&self, ref_id: &str) -> Result<Option<String>, VeloxError> {
        self.fallback.get_secret(ref_id)
    }

    fn has_secret(&self, ref_id: &str) -> bool {
        self.fallback.has_secret(ref_id)
    }

    fn delete_secret(&self, ref_id: &str) -> Result<(), VeloxError> {
        self.fallback.delete_secret(ref_id)
    }
}
