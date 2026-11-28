//! Lớp NSApplication mà CEF yêu cầu trên macOS (CefAppProtocol) và app delegate nạp menu.
//! Port từ `cefsimple/src/mac` của cef-rs (Apache-2.0 OR MIT).

use cef::application_mac::{CefAppProtocol, CrAppControlProtocol, CrAppProtocol};
use objc2::{
    ClassType, DefinedClass, MainThreadMarker, MainThreadOnly, define_class, extern_methods, msg_send,
    rc::Retained,
    runtime::{AnyObject, Bool, NSObject, NSObjectProtocol, ProtocolObject},
    sel,
};
use objc2_app_kit::{NSApp, NSApplication, NSApplicationDelegate, NSApplicationTerminateReply, NSEvent};
use objc2_foundation::{NSBundle, NSObjectNSThreadPerformAdditions, ns_string};
use std::{cell::Cell, ptr};

define_class! {
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    pub struct VeloxAppDelegate;

    impl VeloxAppDelegate {
        /// Nạp MainMenu.xib (Quit, Copy/Paste...) sau khi NSApp đã sẵn sàng.
        #[unsafe(method(createApplication:))]
        unsafe fn create_application(&self, _object: Option<&AnyObject>) {
            let app = NSApp(MainThreadMarker::new().expect("không ở main thread"));
            let _: Bool = msg_send![&NSBundle::mainBundle(),
                loadNibNamed: ns_string!("MainMenu"),
                owner: &*app,
                topLevelObjects: ptr::null_mut::<*const AnyObject>()
            ];
        }
    }

    unsafe impl NSObjectProtocol for VeloxAppDelegate {}

    unsafe impl NSApplicationDelegate for VeloxAppDelegate {
        #[unsafe(method(applicationShouldTerminate:))]
        unsafe fn application_should_terminate(&self, _sender: &NSApplication) -> NSApplicationTerminateReply {
            NSApplicationTerminateReply::TerminateNow
        }

        #[unsafe(method(applicationSupportsSecureRestorableState:))]
        unsafe fn application_supports_secure_restorable_state(&self, _sender: &NSApplication) -> Bool {
            Bool::YES
        }
    }
}

impl VeloxAppDelegate {
    fn new(mtm: MainThreadMarker) -> Retained<Self> {
        let this = VeloxAppDelegate::alloc(mtm).set_ivars(());
        unsafe { msg_send![super(this), init] }
    }
}

#[derive(Default)]
pub struct VeloxApplicationIvars {
    handling_send_event: Cell<Bool>,
}

define_class!(
    /// NSApplication tuân thủ CefAppProtocol để Chromium xử lý sự kiện đúng cách.
    #[unsafe(super(NSApplication))]
    #[ivars = VeloxApplicationIvars]
    pub struct VeloxApplication;

    impl VeloxApplication {
        #[unsafe(method(sendEvent:))]
        unsafe fn send_event(&self, event: &NSEvent) {
            let was_sending = self.is_handling_send_event();
            if !was_sending {
                self.set_handling_send_event(true);
            }
            let _: () = msg_send![super(self), sendEvent: event];
            if !was_sending {
                self.set_handling_send_event(false);
            }
        }

        /// Chromium cần thoát vòng lặp chính một cách có trật tự, nên Quit không gọi exit() ngay
        /// mà đóng các browser; browser cuối cùng đóng xong sẽ thoát vòng lặp.
        #[unsafe(method(terminate:))]
        unsafe fn terminate(&self, _sender: &AnyObject) {
            crate::app::close_all_browsers();
        }
    }

    unsafe impl CrAppControlProtocol for VeloxApplication {
        #[unsafe(method(setHandlingSendEvent:))]
        unsafe fn _set_handling_send_event(&self, handling_send_event: Bool) {
            self.ivars().handling_send_event.set(handling_send_event);
        }
    }

    unsafe impl CrAppProtocol for VeloxApplication {
        #[unsafe(method(isHandlingSendEvent))]
        unsafe fn _is_handling_send_event(&self) -> Bool {
            self.ivars().handling_send_event.get()
        }
    }

    unsafe impl CefAppProtocol for VeloxApplication {}
);

impl VeloxApplication {
    extern_methods! {
        #[unsafe(method(sharedApplication))]
        fn shared_application() -> Retained<Self>;

        #[unsafe(method(setHandlingSendEvent:))]
        fn set_handling_send_event(&self, handling_send_event: bool);

        #[unsafe(method(isHandlingSendEvent))]
        fn is_handling_send_event(&self) -> bool;
    }
}

pub fn setup_application() {
    let _ = VeloxApplication::shared_application();
    // Nếu có gì gọi NSApp trước đây thì NSApp không phải VeloxApplication và CEF sẽ lỗi.
    assert!(NSApp(MainThreadMarker::new().expect("không ở main thread")).isKindOfClass(VeloxApplication::class()));
}

pub fn setup_app_delegate() -> Retained<VeloxAppDelegate> {
    let mtm = MainThreadMarker::new().expect("không ở main thread");
    let delegate = VeloxAppDelegate::new(mtm);
    let proto = ProtocolObject::<dyn NSApplicationDelegate>::from_retained(delegate.clone());
    NSApp(mtm).setDelegate(Some(&proto));
    unsafe {
        delegate.performSelectorOnMainThread_withObject_waitUntilDone(sel!(createApplication:), None, false);
    }
    delegate
}
