# 05. Hệ thống Thiết kế Giao diện Đa Nền tảng (UI/UX Design System) — Velox Browser

Tài liệu quy định toàn bộ ngôn ngữ thị giác, hệ thống Token khép kín, thang chữ tiếng Việt, bản đồ màn hình cho **Desktop (macOS & Windows PC)** và **Mobile Native (iOS SwiftUI & Android Jetpack Compose)** cùng chuẩn 3 trạng thái dữ liệu bắt buộc.

---

## 1. Triết lý Thị giác: "Precision Velocity"

1. **Khung trình duyệt biến mất để nhường chỗ cho nội dung:** Thanh điều khiển Desktop mảnh `36px` (hoặc ẩn hoàn toàn ở Zen Mode); Mobile ưu tiên vùng thao tác 1 ngón cái ở `88pt/dp` đáy màn hình.
2. **Độ sâu tạo từ bề mặt, không tạo từ bóng giả trên nền tối:** Nền tối dùng 3 tầng bề mặt sáng dần (`Surface-0` → `Surface-1` → `Surface-2`) thay cho đổ bóng đậm; nền sáng dùng bóng đổ mảnh kết hợp viền trung tính.
3. **90% Trung tính, đúng 1 màu nhấn tại một thời điểm:** Toàn màn hình dùng bảng trung tính sạch sẽ; màu nhấn chỉ dành cho hành động chính, tab đang chọn và chỉ báo trạng thái Persona của Space hiện hành.
4. **Màu ngữ nghĩa tách biệt hoàn toàn khỏi màu thương hiệu:** Màu lỗi, cảnh báo, thành công, thông tin luôn cố định và luôn đi kèm chữ hoặc biểu tượng nhận diện (không bao giờ chỉ dùng màu sắc để báo trạng thái).

---

## 2. Bảng Design Tokens Đóng (Closed Token System)

### 2.1. Token Bề mặt, Chữ & Viền (3 Trạng thái: `Theo hệ thống` · `Sáng` · `Tối`)

> **Quy tắc kỹ thuật bắt buộc:** Trạng thái `Theo hệ thống` KHÔNG gắn nhãn `data-theme` trên phần tử gốc; các biến màu tối chỉ khai báo tại `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) }` và `:root[data-theme="dark"]` — tuyệt đối không viết selector thành phần bên trong hai khối này.

| Vai trò Token | Giá trị Nền Sáng (`Light`) | Giá trị Nền Tối (`Dark Precision Graphite`) | Tỷ lệ Tương phản Kiểm định |
|---|---|---|---|
| `--surface-0` (Nền khung trình duyệt) | `#F4F5F8` | `#0B0D12` | — |
| `--surface-1` (Thẻ, thanh tab, panel) | `#FFFFFF` | `#131720` | — |
| `--surface-2` (Hộp nổi, popover, hover) | `#EAEDF3` | `#1C222E` | — |
| `--surface-3` (Vùng nhập liệu / input) | `#F8F9FB` | `#0F131B` | — |
| `--text-primary` (Nội dung chính) | `#111827` | `#EEF1F7` | `> 13:1` trên mọi surface (AAA) |
| `--text-secondary` (Mô tả, nhãn phụ) | `#4B5563` | `#9CA6BA` | `>= 5.8:1` trên mọi surface (AA+) |
| `--text-dim` (Gợi ý, dấu thời gian) | `#6B7280` | `#7E889C` | `>= 4.6:1` trên Surface-1 (AA) |
| `--border-subtle` (Viền chia 1px) | `rgba(17, 24, 39, 0.10)` | `rgba(238, 241, 247, 0.10)` | — |
| `--border-strong` (Viền thẻ nổi/input) | `rgba(17, 24, 39, 0.20)` | `rgba(238, 241, 247, 0.18)` | — |

### 2.2. Token Màu Nhấn Thích Ứng Theo 5 Persona (`data-persona`)

Mỗi cặp `--accent` (nút chính) + `--accent-on` (chữ trên nút chính) và `--accent-text` (chữ màu nhấn trên nền surface) đều được tính toán đạt tối thiểu `>= 4.5:1` trên cả hai nền Sáng và Tối:

| Persona | Ý nghĩa Nhận diện | `--accent` (Light / Dark) | `--accent-on` | `--accent-text` (Light / Dark) |
|---|---|---|---|---|
| **Developer** (`dev`) | Xanh lam kỹ thuật chính xác | `#1D4ED8` / `#3B82F6` | `#FFFFFF` / `#081121` | `#1E40AF` / `#93C5FD` |
| **Researcher** (`research`) | Xanh ngọc sâu tập trung | `#0F766E` / `#14B8A6` | `#FFFFFF` / `#041B19` | `#115E59` / `#5EEAD4` |
| **Finance** (`finance`) | Hổ phách tài chính sắc nét | `#B45309` / `#F59E0B` | `#FFFFFF` / `#1F1202` | `#92400E` / `#FCD34D` |
| **Creator** (`creator`) | Tím indigo sáng tạo (thương hiệu Velox) | `#6D28D9` / `#8B5CF6` | `#FFFFFF` / `#0E061F` | `#5B21B6` / `#C4B5FD` |
| **Everyday** (`everyday`) | Xanh lục an toàn & nhẹ mắt | `#15803D` / `#22C55E` | `#FFFFFF` / `#041B0B` | `#166534` / `#86EFAC` |

### 2.3. Token Màu Ngữ Nghĩa Tách Biệt (`Status`)

| Trạng thái | Light (Nền dịu / Chữ đậm) | Dark (Nền dịu / Chữ sáng) | Bắt buộc đi kèm |
|---|---|---|---|
| **Thành công** (`--success-*`) | `#DCFCE7` / `#166534` | `rgba(34, 197, 94, 0.16)` / `#86EFAC` | Icon dấu tích hoặc chữ trạng thái |
| **Cảnh báo** (`--warning-*`) | `#FEF3C7` / `#92400E` | `rgba(245, 158, 11, 0.16)` / `#FCD34D` | Icon tam giác cảnh báo + hậu quả |
| **Lỗi / Nguy hiểm** (`--danger-*`) | `#FEE2E2` / `#991B1B` | `rgba(239, 68, 68, 0.18)` / `#FCA5A5` | Mã lỗi + câu hành động khắc phục |
| **Thông tin** (`--info-*`) | `#E0F2FE` / `#075985` | `rgba(56, 189, 248, 0.16)` / `#7DD3FC` | Icon thông tin |

---

## 3. Thang Chữ Đóng, Khoảng Cách, Bo Góc Đồng Tâm & Chuyển Động

### 3.1. Thang Chữ Đóng (6 Bậc UI + 1 Bậc Monospace)

* **Font chính (Tiếng Việt chuẩn):** `Be Vietnam Pro`, fallback `-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`.
* **Font tiêu đề hiển thị:** `Space Grotesk`, `Be Vietnam Pro`, sans-serif.
* **Font kỹ thuật / Số liệu:** `JetBrains Mono`, ui-monospace, SFMono-Regular, Menlo, monospace (bắt buộc bật `font-variant-numeric: tabular-nums` cho token, RAM, giá).
* **Chuỗi kiểm thử dấu tiếng Việt bắt buộc:** `Nghiêng Đỗ Ửng Ẵm Ợ Ỹ Ặ`.

| Bậc Chữ | Kích thước (`rem` tại 100%) | Line-Height | Độ đậm | Giới hạn Dùng |
|---|---|---|---|---|
| `display` | `clamp(1.5rem, 2.2vw, 1.875rem)` (`24–30px`) | `1.22` | `700` | Tiêu đề màn chào mừng, tiêu đề khu vực chính |
| `title` | `1.25rem` (`20px`) | `1.30` | `700` | Tiêu đề cửa sổ, hộp thoại xác nhận, đầu mục bảng |
| `heading` | `1rem` (`16px`) | `1.38` | `600` | Tiêu đề thẻ, tên Space, đầu mục nhóm cài đặt |
| `body` | `0.875rem` (`14px`) | `1.55` | `400/500` | Nội dung hội thoại AI, mô tả cài đặt (giới hạn `60–75` ký tự/dòng) |
| `label` | `0.8125rem` (`13px`) | `1.35` | `500/600` | Nhãn nút bấm, tên tab, nhãn ngoài ô nhập |
| `caption` | `0.75rem` (`12px`) | `1.35` | `500` | Dấu thời gian, tên miền phụ, thông số phụ (không dùng nhỏ hơn `12px` cho nội dung chính) |

### 3.2. Thang Khoảng Cách, Bo Góc Đồng Tâm & Chuyển Động
- **Lưới khoảng cách:** Chỉ dùng bội số của `4px`: `4, 8, 12, 16, 20, 24, 32, 48` (ưu tiên `gap`/`row-gap` thay vì `margin` lẻ trên phần tử con).
- **Công thức bo góc đồng tâm (`r_inner = r_outer - padding`):**
  - Thẻ lớn / Cửa sổ (`--r-xl: 20px`, padding `8px`) → Khối lồng bên trong bo `12px` (`--r-md`).
  - Thẻ vừa (`--r-lg: 16px`, padding `6px`) → Nút/Tab lồng bên trong bo `10px` (`--r-sm`).
  - Chip/Badge nhỏ (`--r-xs: 6px`).
- **Chuyển động Thuần GPU (`120ms–220ms`):** Chỉ thay đổi `opacity` và `transform` với hàm gia tốc `cubic-bezier(0.16, 1, 0.3, 1)`. Ở `@media (prefers-reduced-motion: reduce)`, đặt toàn bộ thời lượng về `0.01ms`.

---

## 4. Bản đồ Màn hình & Trạng thái Giao diện (Desktop + Mobile Native)

### 4.1. Kiến trúc Màn hình Desktop (`macOS` & `Windows/Linux PC`)
1. **Thanh Khung Cửa sổ Thích ứng OS:**
   - **macOS:** Nút Traffic Lights (`Đóng / Thu nhỏ / Phóng to`) đặt bên trái, tích hợp thẳng vào thanh tiêu đề mảnh `36px`. Phím tắt hiển thị `⌘K`, `⌘L`, `⌘\`.
   - **Windows 11 / Linux:** Cụm nút điều khiển cửa sổ đặt bên phải (`_`, `□`, `✕`) đúng chuẩn OS. Phím tắt hiển thị `Ctrl+K`, `Ctrl+L`, `Ctrl+\`.
2. **Thanh Tab Dọc / Ngang / Zen + Omnibox Hợp nhất:**
   - Gồm: Nút điều hướng (`←` `→` `↻`), Omnibox có chỉ báo Khiên (`Shield`), chỉ báo `https://`, badge Container (`#1`, `#2`) và chip gọi nhanh `@tabs`.
   - Tab bị đóng băng hiển thị biểu tượng ngủ mờ nhẹ kèm badge tiết kiệm RAM trong tooltip.
3. **Vùng Nội dung Chính + Split-View + Inline Selection Lens:**
   - Chia `1`, `2` hoặc `4` khung web song song; bôi đen văn bản hiện thanh Lens mảnh gồm 4 nút hành động rõ ràng.
4. **Thanh bên AI Copilot + Cổng Phanh An Toàn (`Safety Gate`):**
   - Hỗ trợ: Hỏi đáp Đa Tab (có trích dẫn `[1][2]` bấm về đúng tab), DevLens (cho Developer), Bóc bảng CSV (cho Finance), và chế độ Agent có hộp xác nhận màu cảnh báo nêu rõ số tiền/tác động trước khi gửi form.

### 4.2. Kiến trúc Màn hình Mobile Native (`iOS 17+ SwiftUI` & `Android 10+ Jetpack Compose`)
1. **Màn hình Duyệt Web & Bottom Thumb Bar (`88pt/dp` đáy):** Toàn bộ nút quan trọng (Thanh địa chỉ, Khiên, Nút gọi AI/Voice, Lưới Tab, Menu) nằm trong vùng ngón cái. Tự thu gọn còn `36pt/dp` khi cuộn đọc bài.
2. **Bottom Sheet AI & Commute Audio (3 nấc kéo: Peek 30% / Half 55% / Full 92%):** Tóm tắt 3 ý chính, hỏi chéo tab đang mở, phát giọng đọc rảnh tay có thanh tua trên Lock Screen.
3. **Lưới Tab Thông minh & Spaces:** Nhóm tab theo Space, hiển thị Container riêng tư và trạng thái tiết kiệm RAM.
4. **Tìm kiếm Ngữ nghĩa & Hỏi Giọng nói:** Thanh tìm kiếm ngay tầm với ngón cái, tìm lại trang cũ bằng tiếng Việt tự nhiên.
5. **Ví Khoá BYOK Bảo mật Sinh trắc học:** Danh sách provider, công tắc bật **On-Device AI**, theo dõi ngân sách ngày/tháng.
6. **Cảnh báo Khiên Anti-Phishing:** Màn hình chặn toàn cục khi phát hiện trang giả mạo tài chính/ngân hàng, nút chính là **"Thoát về trang an toàn"**.

### 4.3. Ba Trạng thái Dữ liệu Bắt buộc Trên Mọi Màn hình
- **Đang tải (Loading):** Dùng khung xương (Skeleton) giữ đúng chiều cao thực tế của thẻ/danh sách tương ứng (`0` dịch chuyển bố cục khi dữ liệu thật về; không dùng vòng xoay giữa màn hình trắng).
- **Rỗng (Empty):** Phân biệt rõ **"Chưa có dữ liệu"** (mời người dùng thực hiện hành động đầu tiên, kèm nút tạo) với **"Lọc/tìm kiếm không có kết quả"** (kèm nút "Xoá bộ lọc" ngay tại chỗ).
- **Lỗi (Error):** Hiển thị thông báo tiếng Việt cụ thể theo bảng mã lỗi tập trung (kèm mã lỗi ngắn gọn để tra soát) và luôn có đường thoát (**"Thử lại"** hoặc **"Chuyển sang mô hình dự phòng"**).

---

## 5. Mở rộng Giao diện Thế hệ Mới (Spatial, Fluid & Generative UI)
Chi tiết kiến trúc **Infinite Spatial Canvas (Semantic Zoom 3 cấp)**, **Velox Dynamic Island + Radial Menu 6 hướng**, **Lò xo giảm chấn tới hạn ($\zeta \approx 0.88$)**, **Micro-Audio Web Audio API (`8ms`, mặc định TẮT)**, **Lego Component Registry (JSON Schema)** và **Anticipatory Trajectory Pre-Wakeup** xem đầy đủ tại [10-SPATIAL-FLUID-GENERATIVE-UI-SPEC.md](10-SPATIAL-FLUID-GENERATIVE-UI-SPEC.md).
