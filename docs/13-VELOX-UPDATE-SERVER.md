# 13 — Server cập nhật thành phần của Velox

**Vì sao cần (2026-11-30):** server cập nhật của Brave (`go-updater.brave.com`) trả 403 cho mọi bản build không mang khoá dịch vụ bí mật của Brave. Ở bản Velox, 19/20 thành phần không bao giờ tải được: danh sách chặn quảng cáo, model EmbeddingGemma của bộ nhớ thông minh, CRLSet, dữ liệu ví... Quyết định: **mọi thành phần đi qua server của Velox** (không đóng gói sẵn trong app).

## Kiến trúc

```
Velox (component updater) ──POST /extensions──► velox-update (go-update của Brave, MPL-2.0)
                                                 ├─ thành phần có trong bảng Extensions → trả URL CRX
                                                 │    https://<host>/release/<id>/extension_<ver>.crx  (nginx, file tĩnh)
                                                 └─ thành phần lạ (CRLSet, Widevine... của Chromium) → chuyển sang update.googleapis.com
```

| Phần | Công nghệ | Ghi chú |
|---|---|---|
| Server cập nhật | `brave/go-update`, ghim commit | Không tự kiểm khoá dịch vụ (Brave kiểm ở CDN), nên dùng thẳng được |
| Danh sách phiên bản | DynamoDB Local (bảng `Extensions`) | Thay DynamoDB của AWS; dữ liệu nằm dưới `DATA_ROOT` |
| File CRX | nginx phục vụ thư mục tĩnh `/release/...` | `S3_EXTENSIONS_BUCKET_HOST` trỏ về đây |
| Nơi chạy | Server nhà, compose project riêng, ra internet qua Cloudflare Tunnel | Địa chỉ: `velox-update.mobifonesolution.net` |

Repo riêng: `velox-update-server` (compose, script đóng gói/công bố thành phần). Máy dev không vào được server nhà — server tự kéo repo như các dự án khác (`deploy/local-deploy`).

## Khoá ký và mã thành phần

Mỗi thành phần là một CRX3 ký bằng khoá RSA riêng; **mã thành phần = 32 ký tự đầu của SHA-256 khoá công khai, đổi 0-9a-f thành a-p**. Thành phần Velox thay thế thành phần Brave thì phải đổi mã + khoá công khai trong brave-core (`kComponentId`, khoá base64 trong installer policy).

- Khoá riêng **không bao giờ vào git**. Lưu trong trình quản lý mật khẩu của chủ dự án; bản làm việc để ở `/Volumes/M4ProMax/velox/secrets/` (chmod 600).
- Mất khoá = không phát được bản mới của thành phần đó; phải đổi khoá + phát hành bản trình duyệt mới.

## Thứ tự chuyển thành phần

| Đợt | Thành phần | Nguồn dữ liệu | Mở khoá |
|---|---|---|---|
| U1 | Hạ tầng: go-update + DynamoDB Local + nginx; build Velox trỏ vào server | — | CRLSet, Widevine... (chuyển tiếp sang Google) |
| U2 | Local AI Models (EmbeddingGemma, 179 MB) | `brave/leo-local-models` (`embeddinggemma-300m/litert/`) | Bộ nhớ duyệt web thông minh |
| U3 | Ad Block List Catalog + Resources + danh sách mặc định | `brave/adblock-lists`, `brave/adblock-resources`, EasyList | Velox Shields chặn thật |
| U4 | Các thành phần còn lại (User Agent, Query Filter, Playlist...) | theo `brave-core-crx-packager` | — |

Tham chiếu cách đóng gói của Brave: `brave/brave-core-crx-packager` (`data-files-*`, `package-*`).

## Giấy phép dữ liệu phân phối lại

- EmbeddingGemma: **Gemma Terms of Use** — được phân phối lại, phải kèm điều khoản và tuân thủ chính sách cấm lạm dụng của Google.
- Danh sách chặn quảng cáo: theo giấy phép của từng danh sách (EasyList: CC BY-SA 3.0 / GPLv3; danh sách của Brave: MPL-2.0).
