use std::ffi::{CStr, CString, c_char};
use std::ptr;

use crate::ai::classify_omnibox_input;
use crate::privacy::redact_sensitive_text;
use crate::shield::VeloxShieldEngine;

pub struct VeloxCoreHandle {
    shield: VeloxShieldEngine,
}

fn cstr_to_str<'a>(ptr: *const c_char) -> &'a str {
    if ptr.is_null() {
        return "";
    }
    unsafe { CStr::from_ptr(ptr) }.to_str().unwrap_or("")
}

fn string_to_c_ptr(s: String) -> *mut c_char {
    CString::new(s)
        .map(CString::into_raw)
        .unwrap_or(ptr::null_mut())
}

/// Allocates a native VeloxCoreHandle for C++ Chromium (`chromium-patches/`), Swift, or JNI.
#[unsafe(no_mangle)]
pub extern "C" fn velox_core_new() -> *mut VeloxCoreHandle {
    Box::into_raw(Box::new(VeloxCoreHandle {
        shield: VeloxShieldEngine::default(),
    }))
}

#[unsafe(no_mangle)]
pub extern "C" fn velox_core_free(handle: *mut VeloxCoreHandle) {
    if !handle.is_null() {
        unsafe {
            drop(Box::from_raw(handle));
        }
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn velox_string_free(s: *mut c_char) {
    if !s.is_null() {
        unsafe {
            drop(CString::from_raw(s));
        }
    }
}

/// Returns 1 if URL should be blocked by L2-Cache Bloom Adblock, 0 otherwise.
#[unsafe(no_mangle)]
pub extern "C" fn velox_shield_match_url(handle: *const VeloxCoreHandle, url: *const c_char) -> i32 {
    if handle.is_null() {
        return 0;
    }
    let engine = unsafe { &*handle };
    let res = engine.shield.match_request(cstr_to_str(url), None);
    i32::from(res.blocked)
}

#[unsafe(no_mangle)]
pub extern "C" fn velox_omnibox_classify_json(input: *const c_char) -> *mut c_char {
    let res = classify_omnibox_input(cstr_to_str(input));
    let json = serde_json::to_string(&res).unwrap_or_else(|_| "{}".to_string());
    string_to_c_ptr(json)
}

#[unsafe(no_mangle)]
pub extern "C" fn velox_redact_text_json(input: *const c_char, redact_contact_pii: i32) -> *mut c_char {
    let res = redact_sensitive_text(cstr_to_str(input), redact_contact_pii != 0);
    let json = serde_json::to_string(&res).unwrap_or_else(|_| "{}".to_string());
    string_to_c_ptr(json)
}
