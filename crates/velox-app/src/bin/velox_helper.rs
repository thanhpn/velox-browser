//! Tiến trình con của Chromium (renderer, GPU, plugin...). macOS bắt buộc tách thành binary riêng.
//! Port từ `cefsimple_helper` của cef-rs (Apache-2.0 OR MIT).

use cef::{args::Args, *};

fn main() {
    let args = Args::new();

    #[cfg(target_os = "macos")]
    let _sandbox = {
        let mut sandbox = cef::sandbox::Sandbox::new();
        sandbox.initialize(args.as_main_args());
        sandbox
    };

    #[cfg(target_os = "macos")]
    let _loader = {
        let loader = library_loader::LibraryLoader::new(&std::env::current_exe().unwrap(), true);
        assert!(loader.load(), "không nạp được Chromium Embedded Framework");
        loader
    };

    let _ = api_hash(sys::CEF_API_VERSION_LAST, 0);

    execute_process(Some(args.as_main_args()), None::<&mut App>, std::ptr::null_mut());
}
