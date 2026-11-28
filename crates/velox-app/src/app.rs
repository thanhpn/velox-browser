//! App CEF, cửa sổ và client của Velox. Mọi callback ở đây chạy trên thread UI của CEF.
//! Cấu trúc port từ `cefsimple` của cef-rs (Apache-2.0 OR MIT).

use cef::*;
use std::cell::RefCell;

const DEFAULT_URL: &str = "https://example.com/";

thread_local! {
    /// Các browser đang mở; danh sách rỗng thì thoát vòng lặp CEF.
    static BROWSERS: RefCell<Vec<Browser>> = const { RefCell::new(Vec::new()) };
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
            let command_line = command_line_get_global().expect("thiếu command line");
            let url = CefString::from(&command_line.switch_value(Some(&CefString::from("url")))).to_string();
            let url = if url.is_empty() { DEFAULT_URL.to_string() } else { url };
            open_window(&url);
        }
    }
}

/// Mở một cửa sổ top-level chứa một BrowserView tải `url`.
fn open_window(url: &str) {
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
    let mut window_delegate = VeloxWindowDelegate::new(RefCell::new(browser_view));
    window_create_top_level(Some(&mut window_delegate));
}

wrap_window_delegate! {
    struct VeloxWindowDelegate {
        browser_view: RefCell<Option<BrowserView>>,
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
            window.show();
        }

        fn on_window_destroyed(&self, _window: Option<&mut Window>) {
            *self.browser_view.borrow_mut() = None;
        }

        fn can_close(&self, _window: Option<&mut Window>) -> i32 {
            // Cho trang chạy onbeforeunload trước khi đóng cửa sổ.
            let browser_view = self.browser_view.borrow();
            match browser_view.as_ref().and_then(|v| v.browser()) {
                Some(browser) => browser.host().map_or(1, |host| host.try_close_browser()),
                None => 1,
            }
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
            let mut delegate = VeloxWindowDelegate::new(RefCell::new(popup_browser_view.cloned()));
            window_create_top_level(Some(&mut delegate));
            1
        }
    }
}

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
