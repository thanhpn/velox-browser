# 12 — Kế hoạch fork Brave cho bản desktop

**Quyết định (2026-11-29):** bản desktop của Velox dựa trên fork của [brave-core](https://github.com/brave/brave-core) (MPL-2.0) thay vì tự dựng shell trên CEF. Lý do: cần đủ tính năng của một trình duyệt hoàn chỉnh (tải file, quyền, mật khẩu, extension, in, PDF, đồng bộ...) mà tự viết trên CEF thì không kham nổi.

`crates/velox-app` (CEF) là bản thử trước quyết định này: chạy được, nhưng không còn là hướng chính. Giữ lại để tham khảo cách nhúng lõi Rust và shell UI.

## Bố cục

Mọi thứ nằm trên ổ ngoài để mang sang máy khác làm tiếp:

```
/Volumes/M4ProMax/velox/
├── velox-browser/                  repo này (đặc tả, lõi Rust, prototype)
├── brave-build.noindex/            thư mục dự án Brave; hậu tố .noindex để Spotlight bỏ qua
│   └── src/brave/                  fork brave-core: origin = thanhpn/velox-brave-core, upstream = brave/brave-core
├── claude/                         session Claude Code + memory (restore.sh / save.sh)
└── START-HERE.md
```

## Nhánh

Code của Velox nằm ở nhánh `velox` của fork; `master` để nguyên theo Brave gốc, dùng khi kéo bản cập nhật.

## Build

```bash
scripts/setup-new-mac.sh                 # một lần trên mỗi máy: Xcode, Node 26 + pnpm, Rust, cmake
source scripts/brave-env.sh              # mỗi shell: bật Node 26, đặt $BRAVE_SRC
cd "$BRAVE_SRC"
pnpm install
pnpm run init --no-history               # tải mã Chromium không kèm lịch sử (vẫn hàng chục GB, lâu)
pnpm run build                           # build component; `pnpm run build Release` cho bản phát hành
pnpm start
```

Mạng chậm/hay đứt nên mọi thứ đều lấy nông: fork brave-core clone `--depth 1`, Chromium `--no-history`. Cần lịch sử để rebase thì `git fetch --deepen=<n>` từng phần.

**Bẫy clone nông:** brave-core phải có ít nhất một commit nâng phiên bản (message dạng `1.102.48`) trong lịch sử. Hook `lastchange` của Brave tìm commit đó; không thấy thì ghi `LASTCHANGE` toàn số 0, build timestamp ra số âm và build gãy ở DevTools (`Option '--build-timestamp' argument is ambiguous`). Sửa: trong `$BRAVE_SRC` chạy `git fetch --deepen=300 origin master`, rồi `pnpm run sync` (hoặc chạy lại riêng lệnh `lastchange.py ... --source-dir .` trong DEPS của brave-core). Nếu đã từng build thì phải tạo lại file GN, vì build không chính thức chỉ theo dõi `LASTCHANGE.dummy` nên không tự tạo lại: trong `src/` chạy `buildtools/mac/gn gen out/Component_arm64`, rồi kiểm `grep -o -e '--build-timestamp [-0-9]*' out/Component_arm64/toolchain.ninja` ra số dương.

Yêu cầu theo wiki Brave (macOS): macOS SDK ≥ 15.4, Node 26, pnpm, Git ≥ 2.41. Ổ build phải APFS không phân biệt hoa/thường.

## Tính năng phụ thuộc server của Brave

Không chỉ tắt đi. Mỗi tính năng gọi server của Brave đi một trong ba hướng:

1. **Server của Velox** — chạy trên hạ tầng của chủ dự án (ví dụ đồng bộ, cập nhật).
2. **Trong app** — viết lại để chạy độc lập hoặc bất đồng bộ bằng thuật toán đóng gói sẵn (ví dụ danh sách chặn tải sẵn, AI cục bộ / BYOK thay Leo).
3. **Bỏ** — khi không hợp với Velox (ví dụ ví crypto, quảng cáo BAT).

Bảng kiểm kê lập ở M2, mỗi dòng: tính năng · endpoint Brave đang gọi · hướng chọn · trạng thái.

## Lộ trình

| Mốc | Việc | Xong khi |
|---|---|---|
| M0 ✅ | Build Brave gốc từ fork trên máy này | Xong 2026-11-29: bản Component (Chromium 159) chạy, tải trang thật. Build qua nhiều phiên vì bị ngắt; lần cuối ~21k bước mất 37 phút trên M4 Pro 12 nhân. `out/Component_arm64` 59 GB |
| M1a ✅ | Đổi thương hiệu app: tên, bundle id `com.velox.browser[.kênh]`, icon macOS, logo (`velox/branding/` trong fork) | Xong 2026-11-29: app build ra là `Velox Development.app`, icon Velox |
| M1b ✅ | Đổi chữ "Brave" trong chuỗi giao diện desktop (`velox/branding/rebrand_strings.py`) | Xong 2026-11-29: 1.423 câu, 103.193 mục dịch; trang Giới thiệu hiện "About Velox" / "Giới thiệu về Velox". Câu về dịch vụ/pháp lý/dữ liệu giữ "Brave" tới M2 |
| M2 | Kiểm kê tính năng gọi server Brave, chọn hướng cho từng cái | Bảng kiểm kê đủ mọi endpoint của Brave mà bản build gọi tới |
| M3 | Gắn lõi Rust `velox-core` vào build (GN; xem `chromium-patches/`) | Một tính năng Velox (vd Shield hoặc BYOK router) chạy trong bản build |
| M4 | Giao diện Velox (tab dọc, Copilot, Spaces) trên WebUI/Views | Theo `docs/05` và `docs/10` |
| M5 | Ký + notarize, phát hành | Máy khác tải về mở được không bị Gatekeeper chặn |

## Chạy bản build

```bash
"$BRAVE_SRC/../out/Component_arm64/Brave Browser Development.app/Contents/MacOS/Brave Browser Development" \
  --user-data-dir=/tmp/velox-dev-profile --use-mock-keychain
```

- Lần mở đầu tiên trên một máy có thể đứng 1–2 phút không hiện cửa sổ: macOS kiểm hàng trăm `.dylib` của bản Component trên ổ USB. Mở lại là nhanh.
- `--use-mock-keychain` tránh hộp thoại xin mật khẩu Keychain ("Safe Storage") mỗi lần build lại đổi chữ ký.
- Lỗi `code_sign_clone_manager ... clonefile` trong log là vô hại: tính năng sao chép app của Chrome không làm được khi app nằm khác ổ với thư mục tạm.
- Build phải chạy tách khỏi phiên Claude Code (`nohup caffeinate -i ...`), nếu không sẽ bị ngắt khi phiên kết thúc.

## Ràng buộc đã biết

- **Chuỗi giao diện khi rebase:** file `.grd/.grdp/.xtb` xung đột thì lấy bản của Brave (`git checkout --theirs`) rồi chạy lại `python3 velox/branding/rebrand_strings.py`; đừng sửa tay. Script giữ nguyên câu nhắc tới dịch vụ Brave, pháp lý, gửi/thu thập dữ liệu — đổi tên ở đó sẽ nói sai sự thật.
- **Rebase:** Chromium ra bản mới mỗi 4 tuần; Brave theo Chromium, fork theo Brave (`git fetch upstream` rồi `pnpm run sync`). Giữ thay đổi của Velox gọn để rebase ít xung đột.
- **Widevine:** thoả thuận của Brave với Google không đi theo fork; Netflix/Spotify Web cần thoả thuận riêng.
- **Codec H.264/AAC:** bản quyền sáng chế là trách nhiệm của bên phát hành.
- **Thương hiệu:** tên và logo Brave không được dùng trong bản phát hành.
