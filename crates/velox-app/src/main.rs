//! Velox desktop: tiến trình browser, nhân Chromium nhúng qua CEF (cef-rs).
//! Khung khởi động port từ ví dụ `cefsimple` của cef-rs (Apache-2.0 OR MIT).

mod app;
#[cfg(target_os = "macos")]
mod mac;

use cef::*;

fn main() {
    #[cfg(target_os = "macos")]
    let _library = {
        let loader = library_loader::LibraryLoader::new(&std::env::current_exe().unwrap(), false);
        assert!(loader.load(), "không nạp được Chromium Embedded Framework");
        loader
    };

    let _ = api_hash(sys::CEF_API_VERSION_LAST, 0);

    // Phải tạo NSApplication của Velox trước mọi lời gọi tới NSApp.
    #[cfg(target_os = "macos")]
    mac::setup_application();

    let args = args::Args::new();
    let main_args = args.as_main_args();

    // Binary chính chỉ chạy tiến trình browser; tiến trình con do velox_helper đảm nhận.
    let code = execute_process(Some(main_args), None::<&mut App>, std::ptr::null_mut());
    assert_eq!(code, -1, "velox chỉ chạy tiến trình browser");

    start_host();

    let settings = Settings {
        root_cache_path: CefString::from(profile_dir().to_string_lossy().as_ref()),
        ..Default::default()
    };
    let mut app = app::VeloxApp::new();
    assert_eq!(
        initialize(Some(main_args), Some(&settings), Some(&mut app), std::ptr::null_mut()),
        1,
        "CEF initialize thất bại"
    );

    #[cfg(target_os = "macos")]
    let _delegate = mac::setup_app_delegate();

    run_message_loop();
    shutdown();
}

/// Chạy server shell UI (velox-desktop) ở thread nền; main thread dành cho vòng lặp CEF.
/// Chờ tới khi server đã bind cổng để shell có URL mà tải.
fn start_host() {
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let runtime = tokio::runtime::Runtime::new().expect("không tạo được tokio runtime");
        runtime.block_on(async move {
            let opts = velox_desktop::HostOptions { in_memory: false, data_dir: Some(profile_dir()) };
            let sink: velox_desktop::NativeViewSink = std::sync::Arc::new(app::post_native_views);
            let host = velox_desktop::Host::bind(opts, Some(sink)).await;
            tx.send((host.base_url.clone(), host.handle())).expect("main thread đã thoát");
            host.serve().await;
        });
    });
    let (base_url, handle) = rx.recv().expect("server shell UI không khởi động được");
    app::set_host(base_url, handle);
}

/// Thư mục profile (cookie, cache, đăng nhập) giữ qua các lần mở app.
fn profile_dir() -> std::path::PathBuf {
    if let Ok(dir) = std::env::var("VELOX_PROFILE_DIR") {
        return dir.into();
    }
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
    std::path::Path::new(&home).join("Library/Application Support/Velox")
}
