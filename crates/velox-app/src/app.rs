//! App CEF, cửa sổ và client của Velox. Callback CEF ở đây chạy trên thread UI của CEF.
//! Cấu trúc port từ `cefsimple` của cef-rs (Apache-2.0 OR MIT).
//!
//! Bố cục: shell UI (HTML do velox-desktop phục vụ) là một BrowserView phủ cả cửa sổ.
//! Trang web của mỗi tab là một BrowserView riêng, đặt đè (overlay) đúng vào ô giữ chỗ
//! mà shell báo qua `POST /api/native/views`.

use cef::*;
use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::OnceLock;
use velox_desktop::{HostHandle, NativeLayout};

static HOST: OnceLock<(String, HostHandle)> = OnceLock::new();

/// Ghi nhận server shell UI; gọi một lần trước khi khởi tạo CEF.
pub fn set_host(base_url: String, handle: HostHandle) {
    let _ = HOST.set((base_url, handle));
}

/// Gọi từ thread của server: chuyển bố cục web sang thread UI của CEF.
pub fn post_native_views(layout: NativeLayout) {
    let mut task = ApplyLayoutTask::new(layout);
    post_task(ThreadId::UI, Some(&mut task));
}

/// Trang web của một tab, vẽ đè lên shell.
struct TabView {
    view: BrowserView,
    overlay: OverlayController,
    /// URL tab đang trỏ tới (do shell yêu cầu hoặc trang tự chuyển tới); khác thì mới tải lại.
    url: String,
}

thread_local! {
    /// Các browser đang mở; danh sách rỗng thì thoát vòng lặp CEF.
    static BROWSERS: RefCell<Vec<Browser>> = const { RefCell::new(Vec::new()) };
    static SHELL_WINDOW: RefCell<Option<Window>> = const { RefCell::new(None) };
    static TAB_VIEWS: RefCell<HashMap<String, TabView>> = RefCell::new(HashMap::new());
}

/// Yêu cầu đóng mọi browser (Quit từ menu/Dock). App thoát khi browser cuối cùng đóng xong.
pub fn close_all_browsers() {
    let browsers = BROWSERS.with_borrow(|list| list.clone());
    if browsers.is_empty() {
        quit_message_loop();
        return;
    }
    for browser in browsers {
        if let Some(host) = browser.host() {
            host.close_browser(0);
        }
    }
}

/// Hiện đúng các tab shell yêu cầu tại toạ độ của chúng, ẩn tab khác, huỷ tab đã đóng/đóng băng.
fn apply_layout(layout: NativeLayout) {
    let NativeLayout { views, live_tab_ids } = layout;
    let Some(window) = SHELL_WINDOW.with_borrow(|w| w.clone()) else { return };
    // Toạ độ shell tính từ góc vùng nội dung, còn CEF đặt overlay tính từ góc khung cửa sổ
    // (gồm cả thanh tiêu đề) → cộng phần chênh giữa hai góc.
    let (frame, client) = (window.bounds(), window.client_area_bounds_in_screen());
    let origin = Point { x: client.x - frame.x, y: client.y - frame.y };
    TAB_VIEWS.with_borrow_mut(|tabs| {
        tabs.retain(|tab_id, tab| {
            let live = live_tab_ids.contains(tab_id);
            if !live {
                if let Some(host) = tab.view.browser().and_then(|b| b.host()) {
                    host.close_browser(1);
                }
                tab.overlay.destroy();
            }
            live
        });
        for (tab_id, tab) in tabs.iter() {
            if !views.iter().any(|v| &v.tab_id == tab_id) {
                tab.overlay.set_visible(0);
            }
        }
        for v in views {
            let tab = match tabs.entry(v.tab_id.clone()) {
                std::collections::hash_map::Entry::Occupied(entry) => entry.into_mut(),
                std::collections::hash_map::Entry::Vacant(entry) => {
                    let Some(tab) = create_tab_view(&window, &v.tab_id, &v.url) else { continue };
                    entry.insert(tab)
                }
            };
            if tab.url != v.url {
                if let Some(frame) = tab.view.browser().and_then(|b| b.main_frame()) {
                    frame.load_url(Some(&CefString::from(v.url.as_str())));
                }
                tab.url = v.url.clone();
            }
            let bounds = Rect { x: origin.x + v.x, y: origin.y + v.y, width: v.width, height: v.height };
            tab.overlay.set_bounds(Some(&bounds));
            tab.overlay.set_visible(1);
        }
    });
}

fn create_tab_view(window: &Window, tab_id: &str, url: &str) -> Option<TabView> {
    let mut client = TabClient::new(tab_id.to_string());
    let mut delegate = VeloxBrowserViewDelegate::new();
    let view = browser_view_create(
        Some(&mut client),
        Some(&CefString::from(url)),
        Some(&BrowserSettings::default()),
        None,
        None,
        Some(&mut delegate),
    )?;
    let overlay = window.add_overlay_view(Some(&mut View::from(&view)), DockingMode::CUSTOM, 1)?;
    Some(TabView { view, overlay, url: url.to_string() })
}

wrap_task! {
    struct ApplyLayoutTask {
        layout: NativeLayout,
    }

    impl Task {
        fn execute(&self) {
            apply_layout(self.layout.clone());
        }
    }
}

wrap_app! {
    pub struct VeloxApp;

    impl App {
        fn on_before_command_line_processing(
            &self,
            _process_type: Option<&CefString>,
            command_line: Option<&mut CommandLine>,
        ) {
            // Bản debug ký ad-hoc, mỗi lần build đổi chữ ký nên macOS hỏi mật khẩu Keychain
            // ("Chromium Safe Storage"). Dùng keychain giả khi dev; bản release dùng Keychain thật.
            if cfg!(debug_assertions) {
                if let Some(command_line) = command_line {
                    command_line.append_switch(Some(&CefString::from("use-mock-keychain")));
                }
            }
        }

        fn browser_process_handler(&self) -> Option<BrowserProcessHandler> {
            Some(VeloxBrowserProcessHandler::new())
        }
    }
}

wrap_browser_process_handler! {
    struct VeloxBrowserProcessHandler;

    impl BrowserProcessHandler {
        fn on_context_initialized(&self) {
            // `--url=` mở thẳng một cửa sổ web (kiểm nhân Chromium); mặc định mở shell Velox.
            let command_line = command_line_get_global().expect("thiếu command line");
            let url = CefString::from(&command_line.switch_value(Some(&CefString::from("url")))).to_string();
            if !url.is_empty() {
                open_window(&url, false);
                return;
            }
            let (base_url, _) = HOST.get().expect("chưa gọi set_host");
            open_window(&format!("{base_url}/?native=1"), true);
        }
    }
}

/// Mở một cửa sổ top-level chứa một BrowserView tải `url`.
fn open_window(url: &str, is_shell: bool) {
    let mut client = VeloxClient::new();
    let mut view_delegate = VeloxBrowserViewDelegate::new();
    let browser_view = browser_view_create(
        Some(&mut client),
        Some(&CefString::from(url)),
        Some(&BrowserSettings::default()),
        None,
        None,
        Some(&mut view_delegate),
    );
    let mut window_delegate = VeloxWindowDelegate::new(RefCell::new(browser_view), is_shell);
    window_create_top_level(Some(&mut window_delegate));
}

wrap_window_delegate! {
    struct VeloxWindowDelegate {
        browser_view: RefCell<Option<BrowserView>>,
        is_shell: bool,
    }

    impl ViewDelegate {
        fn preferred_size(&self, _view: Option<&mut View>) -> Size {
            Size { width: 1280, height: 800 }
        }
    }

    impl PanelDelegate {}

    impl WindowDelegate {
        fn on_window_created(&self, window: Option<&mut Window>) {
            let browser_view = self.browser_view.borrow();
            let (Some(window), Some(browser_view)) = (window, browser_view.as_ref()) else {
                return;
            };
            window.add_child_view(Some(&mut View::from(browser_view)));
            if self.is_shell {
                SHELL_WINDOW.with_borrow_mut(|w| *w = Some(window.clone()));
            }
            window.show();
        }

        fn on_window_destroyed(&self, _window: Option<&mut Window>) {
            *self.browser_view.borrow_mut() = None;
            if self.is_shell {
                SHELL_WINDOW.with_borrow_mut(|w| *w = None);
                TAB_VIEWS.with_borrow_mut(|tabs| tabs.clear());
            }
        }

        fn can_close(&self, _window: Option<&mut Window>) -> i32 {
            // Cho trang chạy onbeforeunload trước khi đóng cửa sổ.
            let browser_view = self.browser_view.borrow();
            match browser_view.as_ref().and_then(|v| v.browser()) {
                Some(browser) => browser.host().map_or(1, |host| host.try_close_browser()),
                None => 1,
            }
        }

        fn window_runtime_style(&self) -> RuntimeStyle {
            RuntimeStyle::ALLOY
        }
    }
}

wrap_browser_view_delegate! {
    struct VeloxBrowserViewDelegate {}

    impl ViewDelegate {}

    impl BrowserViewDelegate {
        fn on_popup_browser_view_created(
            &self,
            _browser_view: Option<&mut BrowserView>,
            popup_browser_view: Option<&mut BrowserView>,
            _is_devtools: i32,
        ) -> i32 {
            // Popup (window.open, DevTools) mở thành cửa sổ riêng.
            let mut delegate = VeloxWindowDelegate::new(RefCell::new(popup_browser_view.cloned()), false);
            window_create_top_level(Some(&mut delegate));
            1
        }

        // Kiểu Chrome chỉ cho 1 BrowserView mỗi cửa sổ; shell + các tab cần nhiều, nên dùng Alloy.
        fn browser_runtime_style(&self) -> RuntimeStyle {
            RuntimeStyle::ALLOY
        }
    }
}

// Client của shell UI và cửa sổ popup.
wrap_client! {
    struct VeloxClient;

    impl Client {
        fn display_handler(&self) -> Option<DisplayHandler> {
            Some(VeloxDisplayHandler::new())
        }

        fn life_span_handler(&self) -> Option<LifeSpanHandler> {
            Some(VeloxLifeSpanHandler::new())
        }
    }
}

wrap_display_handler! {
    struct VeloxDisplayHandler;

    impl DisplayHandler {
        fn on_title_change(&self, browser: Option<&mut Browser>, title: Option<&CefString>) {
            let window = browser_view_get_for_browser(browser).and_then(|view| view.window());
            if let Some(window) = window {
                window.set_title(title);
            }
        }
    }
}

// Client của trang web trong một tab: báo URL/tiêu đề mới về host để shell cập nhật.
wrap_client! {
    struct TabClient {
        tab_id: String,
    }

    impl Client {
        fn display_handler(&self) -> Option<DisplayHandler> {
            Some(TabDisplayHandler::new(self.tab_id.clone()))
        }

        fn request_handler(&self) -> Option<RequestHandler> {
            Some(TabRequestHandler::new())
        }

        fn life_span_handler(&self) -> Option<LifeSpanHandler> {
            Some(VeloxLifeSpanHandler::new())
        }
    }
}

wrap_display_handler! {
    struct TabDisplayHandler {
        tab_id: String,
    }

    impl DisplayHandler {
        fn on_address_change(&self, _browser: Option<&mut Browser>, frame: Option<&mut Frame>, url: Option<&CefString>) {
            if frame.is_none_or(|f| f.is_main() == 0) {
                return;
            }
            let url = url.map(CefString::to_string).unwrap_or_default();
            // Ghi nhận trước để lần shell gửi lại URL này không tải lại trang.
            TAB_VIEWS.with_borrow_mut(|tabs| {
                if let Some(tab) = tabs.get_mut(&self.tab_id) {
                    tab.url = url.clone();
                }
            });
            if let Some((_, host)) = HOST.get() {
                host.report_tab_navigated(&self.tab_id, Some(&url), None);
            }
        }

        fn on_title_change(&self, _browser: Option<&mut Browser>, title: Option<&CefString>) {
            let title = title.map(CefString::to_string).unwrap_or_default();
            if let Some((_, host)) = HOST.get() {
                host.report_tab_navigated(&self.tab_id, None, Some(&title));
            }
        }
    }
}

// Velox Shield: chặn quảng cáo/tracker trong trang của tab (chạy trên thread IO của CEF).
wrap_request_handler! {
    struct TabRequestHandler;

    impl RequestHandler {
        fn resource_request_handler(
            &self,
            _browser: Option<&mut Browser>,
            _frame: Option<&mut Frame>,
            _request: Option<&mut Request>,
            _is_navigation: i32,
            _is_download: i32,
            _request_initiator: Option<&CefString>,
            _disable_default_handling: Option<&mut i32>,
        ) -> Option<ResourceRequestHandler> {
            Some(ShieldResourceRequestHandler::new())
        }
    }
}

wrap_resource_request_handler! {
    struct ShieldResourceRequestHandler;

    impl ResourceRequestHandler {
        fn on_before_resource_load(
            &self,
            _browser: Option<&mut Browser>,
            _frame: Option<&mut Frame>,
            request: Option<&mut Request>,
            _callback: Option<&mut Callback>,
        ) -> ReturnValue {
            let url = request.map(|r| CefString::from(&r.url()).to_string()).unwrap_or_default();
            let blocked = HOST.get().is_some_and(|(_, host)| host.should_block_request(&url));
            if blocked { ReturnValue::CANCEL } else { ReturnValue::CONTINUE }
        }
    }
}

wrap_life_span_handler! {
    struct VeloxLifeSpanHandler;

    impl LifeSpanHandler {
        fn on_after_created(&self, browser: Option<&mut Browser>) {
            if let Some(browser) = browser.cloned() {
                BROWSERS.with_borrow_mut(|list| list.push(browser));
            }
        }

        fn on_before_close(&self, browser: Option<&mut Browser>) {
            let Some(mut browser) = browser.cloned() else { return };
            let empty = BROWSERS.with_borrow_mut(|list| {
                list.retain(|b| b.is_same(Some(&mut browser)) == 0);
                list.is_empty()
            });
            if empty {
                quit_message_loop();
            }
        }
    }
}
