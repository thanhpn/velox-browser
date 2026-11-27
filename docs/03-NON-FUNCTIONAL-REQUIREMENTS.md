# 03. Đặc tả Yêu cầu Phi Chức năng (Non-Functional Requirements) — Velox Browser

Tài liệu quy định **36 chỉ tiêu đo lường bắt buộc (`NFR-001` → `NFR-036`)** về hiệu năng, bộ nhớ, pin di động, bảo mật phần cứng, trợ năng và tuân thủ cửa hàng ứng dụng cho toàn bộ 4 nền tảng của Velox Browser.

---

## 1. Hiệu năng & Phản hồi Giao diện (`NFR-001` → `NFR-009`)

| Mã NFR | Chỉ tiêu | Ngưỡng Bắt buộc | Nền tảng | Phương pháp Đo & Kiểm chứng |
|---|---|---|---|---|
| **NFR-001** | Thời gian khởi động lạnh (Cold Start tới First Paint) | `<= 500ms` (Desktop Apple Silicon / NVMe PC), `<= 400ms` (iOS/Android) | All | Đo từ lúc tiến trình OS khởi chạy đến khi khung Omnibox sẵn sàng nhận phím. |
| **NFR-002** | Độ trễ chuyển đổi giữa các Tab đã nạp | `<= 16ms` (`>= 60fps`, hỗ trợ `120Hz` trên màn hình ProMotion / 120Hz) | All | Đo bằng Chrome Trace / Instruments Time Profiler khi chuyển qua lại 10 tab. |
| **NFR-003** | Độ trễ phân loại ý định Omnibox | `<= 15ms` cho mỗi ký tự nhập | All | Benchmark bộ phân loại Rust trên 1,000 chuỗi URL và truy vấn tự nhiên. |
| **NFR-004** | Chi phí lọc quảng cáo mỗi URL ở tầng mạng | `<= 0.3ms` trên mỗi request (p95) | All | Benchmark `adblock-rust` trên tập 10,000 URL thực tế; iOS `WKContentRuleList` đạt `0ms` JS overhead. |
| **NFR-005** | Thời gian trích xuất ngữ cảnh trang (`5,000` từ) | `<= 80ms` trên luồng nền, chặn Main Thread `<= 4ms` | All | Đo trên trang Wikipedia/tài liệu kỹ thuật dài không rớt khung hình khi đang cuộn. |
| **NFR-006** | Độ trễ truy vấn Semantic History (`50,000` trang) | `<= 120ms` cho kết quả FTS5 + Vector kết hợp (p95) | All | Benchmark trực tiếp trên file SQLite chứa 50,000 bản ghi thử nghiệm. |
| **NFR-007** | Thời gian bắt đầu hiển thị chữ đầu tiên từ AI (TTFT) | `<= 150ms` overhead nội bộ (ngoài độ trễ mạng của hãng AI) | All | Đo chênh lệch từ lúc nhận byte SSE đầu tiên từ socket Rust tới lúc render lên DOM/SwiftUI/Compose. |
| **NFR-008** | Độ trễ ngắt khẩn cấp Agent (`Esc` / Panic Stop) | `<= 50ms` từ lúc nhấn tới lúc huỷ socket & lệnh CDP | All | Kiểm thử tự động đo thời gian giữa sự kiện phím và tín hiệu huỷ tiến trình. |
| **NFR-009** | Thời lượng hoạt ảnh chuyển tiếp UI | Trong khoảng `120ms`–`240ms`, chỉ animate `opacity` và `transform` | All | Kiểm tra không gây Layout/Reflow trong DevTools Performance. |

---

## 2. Bộ nhớ, Dung lượng & Tiêu thụ Pin Di động (`NFR-010` → `NFR-016`)

| Mã NFR | Chỉ tiêu | Ngưỡng Bắt buộc | Nền tảng | Phương pháp Đo & Kiểm chứng |
|---|---|---|---|---|
| **NFR-010** | Tiêu thụ RAM cơ sở khi mở 1 tab trống | `<= 180 MB` (Desktop), `<= 95 MB` (iOS/Android) | All | Đo bằng Activity Monitor / Task Manager / Xcode Memory Gauge sau 30 giây ổn định. |
| **NFR-011** | Mức tiết kiệm RAM khi đóng băng Tab nền | Giảm `> 95%` RAM renderer; metadata tab ngủ chiếm `<= 2 MB` | Desktop | So sánh tổng RSS của 15 tab báo điện tử trước và sau chu kỳ đóng băng. |
| **NFR-012** | Dung lượng gói cài đặt ứng dụng | `<= 120 MB` (Desktop), `<= 35 MB` (iOS/Android V1) | All | Đo kích thước file `.dmg`, `.exe`, `.ipa`, `.apk` đóng gói phát hành. |
| **NFR-013** | Mức tiêu thụ pin duyệt web chủ động (Mobile) | `<= 4.5%` pin mỗi giờ duyệt web thông thường | iOS / Android | Đo bằng Battery Historian / Xcode Energy Log khi duyệt đọc tin và chuyển tab liên tục 60 phút. |
| **NFR-014** | Mức tiêu thụ pin khi ứng dụng ở nền (Mobile) | `<= 0.3%` pin trong 24 giờ ở trạng thái nền | iOS / Android | Không chạy polling mạng liên tục; đồng bộ E2EE chỉ chạy qua Silent Push hoặc WorkManager khi có Wi-Fi/sạc. |
| **NFR-015** | Trần dung lượng Kho Semantic Vector cục bộ | Mặc định tối đa `500 MB`, tự động xoay vòng LRU khi chạm `90%` | All | Kiểm thử đơn vị bơm dữ liệu vượt trần xác nhận dung lượng luôn giữ dưới mức giới hạn. |
| **NFR-016** | Khả năng chịu lỗi SQLite WAL khi tắt đột ngột | `0` bản ghi lỗi cấu trúc khi ngắt tiến trình đột ngột (`SIGKILL`) | All | Bật `PRAGMA synchronous = NORMAL` + `WAL` và kiểm thử `PRAGMA integrity_check` sau kill. |

---

## 3. Bảo mật Phần cứng, Hộp cát & Quyền riêng tư (`NFR-017` → `NFR-025`)

| Mã NFR | Chỉ tiêu | Ngưỡng Bắt buộc | Nền tảng | Phương pháp Đo & Kiểm chứng |
|---|---|---|---|---|
| **NFR-017** | Cô lập Hộp cát Tiến trình Render | `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false` (Desktop); `WKContentWorld.defaultClient` (iOS) | All | Kiểm tra cấu hình khởi tạo mọi `WebContentsView` / `WKWebView` / `WebView`. |
| **NFR-018** | Lưu trữ Khoá API Cấp Phần cứng | `0 byte` API Key lưu dưới dạng văn bản rõ trên đĩa, log hay crash dump | All | Quét tự động toàn bộ thư mục dữ liệu app và file log sau 100 lượt gọi AI. |
| **NFR-019** | Tỷ lệ Che Bí mật Trước Khi Gửi Cloud (`PII Redactor`) | `100%` khoá chuẩn (`sk-*`, `AIza*`, `ghp_*`, `AKIA*`, JWT, thẻ Luhn) bị thay thế trước khi ra khỏi máy | All | Bộ test tự động 50 mẫu bí mật và văn bản lẫn mã độc. |
| **NFR-020** | Mã hoá Đồng bộ Đầu-Cuối (Zero-Knowledge E2EE) | `XChaCha20-Poly1305` (256-bit) + Dẫn xuất khoá `Argon2id` (`m=64MB, t=3, p=4`) | All | Kiểm tra mã nguồn `velox-core/crypto` dùng thư viện chuẩn đã kiểm định (`ring`/`chacha20poly1305`), không tự chế thuật toán. |
| **NFR-021** | Chống Prompt Injection Gián tiếp Từ Nội dung Web | Cô lập ngữ cảnh trang trong thẻ `<untrusted_page_content>` + khoá cứng danh sách công cụ nhạy cảm | All | Thử nghiệm 10 kịch bản web chứa lệnh đánh lừa Agent đều bị chặn ở lớp kiểm duyệt. |
| **NFR-022** | Không Thu thập Telemetry Ẩn (Zero-Telemetry) | `0` kết nối phân tích hành vi người dùng gửi về máy chủ Velox nếu người dùng không bật chủ động | All | Kiểm tra lưu lượng mạng đầu ra qua proxy trong 24 giờ sử dụng thường nhật. |
| **NFR-023** | Bảo vệ Khoá Bằng Sinh trắc học (Mobile & Sensitive Actions) | Yêu cầu FaceID / TouchID / BiometricPrompt khi xem, sao chép hoặc xuất 24 từ khôi phục và danh sách API Key | iOS / Android | Không thể đọc khoá khi thiết bị không vượt qua xác thực sinh trắc học / mã PIN máy. |
| **NFR-024** | An toàn Giao tiếp Nội bộ (IPC / Bridge Validation) | Mọi thông điệp đi qua IPC / `WebMessageCompat` / `WKScriptMessageHandler` đều kiểm tra nguồn origin, schema và giới hạn kích thước `<= 2 MB` | All | Gửi gói tin sai cấu trúc hoặc vượt kích thước từ trang web thử nghiệm đều bị loại bỏ. |
| **NFR-025** | Toàn vẹn Bản cập nhật (Auto-Update & Direct APK OTA) | Xác minh chữ ký số mật mã (`Ed25519` / Apple Notarization / Windows Authenticode / APK SHA-256 + v2/v3 signing) trước khi cài | All | Thay đổi 1 bit trong file cập nhật giả lập buộc trình cập nhật từ chối cài đặt. |

---

## 4. Trợ năng, Đa ngôn ngữ & Độ tin cậy Ngoại tuyến (`NFR-026` → `NFR-031`)

| Mã NFR | Chỉ tiêu | Ngưỡng Bắt buộc | Nền tảng | Phương pháp Đo & Kiểm chứng |
|---|---|---|---|---|
| **NFR-026** | Tương phản Màu sắc Chuẩn WCAG AA | Tỷ lệ tương phản `>= 4.5:1` cho văn bản thường và `>= 3:1` cho văn bản lớn / biểu tượng tương tác ở cả 3 chế độ Sáng, Tối, Theo hệ thống | All | Kiểm tra toán học toàn bộ cặp token `--text-*` trên `--surface-*` cho cả 5 Persona. |
| **NFR-027** | Kích thước Vùng Chạm Di động & Focus Bàn phím | Vùng chạm tối thiểu `44x44 pt` (iOS) / `48x48 dp` (Android); mọi thành phần tương tác Desktop có viền focus nhìn thấy được `>= 2px` | All | Kiểm tra thực tế bằng Accessibility Inspector (Xcode) và Layout Inspector (Android Studio). |
| **NFR-028** | Thích ứng Cỡ chữ Hệ thống | Giao diện giữ nguyên bố cục không cắt chữ, không cuộn ngang ở mức phóng chữ `100%` đến `130%` | All | Ép tăng cỡ chữ hệ thống lên mức lớn nhất trong checklist kiểm chứng UI. |
| **NFR-029** | Hỗ trợ Trình đọc Màn hình (Screen Reader) | 100% nút chỉ có biểu tượng gắn nhãn `aria-label` / `accessibilityLabel` / `contentDescription` tiếng Việt rõ nghĩa | All | Duyệt toàn bộ màn hình cốt lõi bằng VoiceOver (macOS/iOS), TalkBack (Android), Narrator (Windows). |
| **NFR-030** | Độ đầy đủ Dấu Tiếng Việt & Ký tự Toán học | Dùng bộ font hỗ trợ đầy đủ dấu tiếng Việt (`Be Vietnam Pro`, `Inter`, `SF Pro`, `Roboto`) kiểm chứng qua chuỗi `Nghiêng Đỗ Ửng Ẵm Ợ Ỹ Ặ` | All | Kiểm tra bằng mắt ở cỡ nhỏ (`12px`) và cỡ hiển thị lớn (`28px`). |
| **NFR-031** | Hoạt động Tin cậy Khi Ngoại tuyến (Offline-First) | Mất mạng vẫn mở được lịch sử ngữ nghĩa, dấu trang, các tab đã lưu đệm, câu trả lời AI cũ và tự đồng bộ lại khi có mạng | All | Bật chế độ Máy bay kiểm chứng 100% các thao tác đọc dữ liệu cục bộ không treo xoay vòng vô tận. |

---

## 5. Tuân thủ Chính sách Cửa hàng & Pháp lý (`NFR-032` → `NFR-036`)

| Mã NFR | Chỉ tiêu | Ngưỡng Bắt buộc | Nền tảng | Phương pháp Đo & Kiểm chứng |
|---|---|---|---|---|
| **NFR-032** | Tuân thủ Apple App Store Guidelines (2.5.6 & 5.1) | Dùng `WKWebView` bản toàn cầu, khai báo đầy đủ `PrivacyInfo.xcprivacy` (Required Reason APIs) và quyền mic/camera có mô tả rõ mục đích | iOS | Vượt qua `xcodebuild` archive validation và Apple Privacy Report không cảnh báo thiếu khai báo. |
| **NFR-033** | Tuân thủ Google Play Store Policies | Khai báo chính xác Data Safety Form (Zero-Knowledge, API Key chỉ lưu cục bộ), hỗ trợ `targetSdkVersion` theo chuẩn mới nhất của Google Play | Android | Kiểm tra bằng Play Console Pre-launch Report trên cụm thiết bị thật. |
| **NFR-034** | Minh bạch Quyền & Không Thu thập Khoá Người dùng | Tuyên bố rõ trong điều khoản và mã nguồn mở phần `velox-core`: không proxy, không log nội dung duyệt web khi chạy BYOK trực tiếp | All | Tài liệu kiến trúc và công cụ Network Inspector tích hợp sẵn cho phép người dùng tự soi request AI gửi ra ngoài. |
| **NFR-035** | Kiểm soát Chi phí Tránh Rủi ro Tài chính (BYOK Protection) | Bắt buộc có giới hạn Token tối đa mỗi lượt và cảnh báo khi chọn mô hình suy luận đắt tiền cho tác vụ nền tự động | All | Cài đặt mặc định khoá không cho tác vụ nền định kỳ tự gọi model hạng nặng nếu người dùng chưa xác nhận. |
| **NFR-036** | Thời gian Duy trì Phiên bản & Vá Bảo mật Chromium | Cập nhật bản vá bảo mật Chromium cho Desktop trong `<= 72 giờ` sau khi bản ổn định có bản vá mức Critical/High được phát hành | Desktop | Quy trình CI tự động theo dõi phát hành nhân Chromium mới nhất và tạo bản vá OTA. |
