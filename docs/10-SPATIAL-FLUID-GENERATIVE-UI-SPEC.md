# 10. Đặc tả Giao diện Không gian, Biến hình, Vật lý & Tự lắp ráp (`Spatial, Fluid & Generative UI`) — Velox Browser

Tài liệu đặc tả cách ứng dụng **6 mô hình giao diện thế hệ mới** trực tiếp vào vỏ trình duyệt **Velox Browser (Desktop Mac/PC & Mobile Native iOS/Android)** mà vẫn bảo đảm khung hình `60–120 fps`, độ tương phản `>= 4.5:1` (WCAG AA) và không đánh đổi tốc độ thao tác dưới `16 ms`.

---

## 1. Bảng Phân bổ Kiến trúc Theo Nền tảng

| Mô hình Giao diện | Ứng dụng Cụ thể Trên Velox Browser | Desktop (Mac / PC / Linux) | Mobile Native (iOS / Android) | Giới hạn An toàn Bắt buộc |
|---|---|---|---|---|
| **1. Infinite Spatial Canvas & Semantic Zoom** | Màn hình Tổng quan Không gian (`velox://canvas`, `⌘M`) nhóm tab theo cây DAG | ✅ Pan 2D + `matrix3d` + Viewport Culling + 3 cấp Zoom | ⚠️ Gom cụm Semantic 2 cấp trong Tab Grid | Tối đa `1` canvas tổng quan; trang đọc bài viết vẫn giữ cuộn chuẩn `65–75` ký tự/dòng. |
| **2. Fluid Morphing Island & Radial Menu** | Viên nang **Velox Dynamic Island** + Menu tròn 6 hướng theo con trỏ | ✅ View Transitions + Anchor Positioning + Radial Menu 6 lát | ✅ Dynamic Island Live Activity + Long-press Radial | Vùng tâm chết `r < 24px` huỷ lệnh an toàn; không che nút Đóng trang. |
| **3. Critically-Damped Spring & Optical Shaders** | Vật lý lò xo $\zeta \approx 0.88$ (`140–220ms`) + viền sáng `--mx`/`--my` | ✅ CSS `radial-gradient` (`0` GPU shader nặng cho card) | ✅ SwiftUI `.spring()` / Compose `SpringSpec` | Tự tắt khi bật `prefers-reduced-motion`; cấm đặt lực hút từ tính lên nút Đóng `✕`. |
| **4. Tactical HUD & Procedural Micro-Audio** | Sparklines nội tuyến `tabular-nums` + Web Audio (`OscillatorNode` `8ms`) | ✅ Web Audio `0 KB` file ngoài (tối đa `12%` volume) | ✅ Ánh xạ thành `UIImpactFeedbackGenerator` / Haptic | **Mặc định TẮT (`muted`)**; tự ngắt tức thì khi `blur` / `visibilitychange`. |
| **5. Schema-Driven Generative Lego UI** | AI trả về JSON Schema để lắp ráp widget tương tác trong câu trả lời | ✅ `Velox Lego Registry` + Ghim lên `velox://newtab` | ✅ Render thành SwiftUI/Compose Native Cards | **Cấm 100%** LLM sinh HTML/JS tự do hoặc dùng `eval()`. |
| **6. Anticipatory Raycast & Opt-in 3D Parallax** | Tia vận tốc chuột đánh thức trước Tab ngủ (`100–150ms`) + Parallax | ✅ Raycast 3 khung hình + Debounce `250ms` | ⚠️ Prefetch trang khi ngón tay dừng hover tab | Parallax giới hạn `<= 2.5 deg` chỉ ở màn chào mừng / Lean-Back, tắt khi đọc. |

---

## 2. Đặc tả Kỹ thuật Sáu Mô hình Giao diện

### 2.1. Infinite Spatial Canvas & 3-Level Semantic Zoom (`velox://canvas`)
- **Viewport Frustum Culling:** Tính hình chữ nhật vùng nhìn `[viewLeft, viewTop, viewRight, viewBottom]` sau phép biến đổi `matrix3d`. Chỉ các thẻ nằm trong khung nhìn cộng biên đệm `160px` mới gắn vào DOM (`DOM Virtualization`), giữ ổn định `>= 60 fps` ngay cả khi tổng cộng có `500` nút tab/ghi chú trên canvas.
- **Ba ngưỡng Biến đổi Cấu trúc Ngữ nghĩa (Semantic Zoom):**
  1. **Mức Toàn cảnh (`z < 0.45`):** Hiển thị các chấm trạng thái gom cụm theo Space + đường nối DAG cha-con (`ChronoGit`) + bản đồ nhiệt RAM.
  2. **Mức Tóm tắt (`0.45 <= z < 0.90`):** Thẻ bung thành tiêu đề + 3 gạch đầu dòng tóm tắt `Readability` + huy hiệu RAM (`Zzz -310 MB`).
  3. **Mức Chi tiết (`z >= 0.90`):** Thẻ gắn khung tương tác trực tiếp (`WebMCP` actions, ghi chú trích dẫn, bảng số liệu).

### 2.2. Fluid Morphing Island & 6-Slice Radial Pie Menu
- **Velox Dynamic Island:** Hợp nhất thanh URL, tiến trình `Shadow Swarm` (`3/4 xong`), tiến trình tải file và sóng âm `Commute Audio` vào **một viên nang biến hình** đặt tại tâm trên (Desktop/iOS) bằng `View Transitions API` và `CSS Anchor Positioning`.
- **Radial Pie Menu 6 hướng:** Khi nhấn giữ nút giữa / chuột phải kèm phím tắt (hoặc giữ tay trên Mobile), mở vòng tròn bán kính `R_outer = 112px`, `R_inner = 24px`. Góc trỏ chuột được tính bằng $\theta = \text{atan2}(\Delta y, \Delta x)$ để chọn lát cắt gần nhất trong 6 tác vụ (`Dịch song ngữ`, `Tóm tắt`, `Đóng băng`, `Split-View`, `Lưu ChronoGit`, `Hỏi AI`). Nếu thả ở vùng tâm chết $r < 24\text{px}$, lệnh được huỷ an toàn.

### 2.3. Critically-Damped Spring Physics & Optical Specular Lighting
- **Lò xo Giảm chấn Tới hạn:** Để giao diện có trọng lượng nhưng không nảy rung mất thời gian chờ, hệ số giảm chấn $\zeta$ giữ trong khoảng `[0.84, 0.92]` với chu kỳ ổn định `140–220 ms`:

$$F = -k(x - x_{\text{target}}) - c v, \qquad \zeta = \frac{c}{2\sqrt{mk}} \in [0.84, 0.92]$$

- **Quang học theo Con trỏ (`--mx`, `--my`):** Cập nhật biến CSS cục bộ trên vùng chứa theo `requestAnimationFrame` để vẽ viền sáng mảnh `radial-gradient(240px circle at var(--mx) var(--my), var(--accent-soft), transparent 70%)` — tránh phủ `backdrop-filter: blur()` trên diện tích lớn để bảo vệ pin laptop.

### 2.4. Tactical HUD, Sparklines & Procedural Micro-Audio / Haptics
- Toàn bộ chỉ số thời gian thực (RAM, TTFT, Token/s, giá) bắt buộc dùng `font-variant-numeric: tabular-nums` + font monospace, đi kèm biểu đồ tia SVG nội tuyến đơn sắc (`<= 24px` chiều cao).
- **Procedural Audio Engine (`Web Audio API`):** Tổng hợp xung âm thanh `6–12 ms` qua `OscillatorNode` (`sine`/`triangle`) nối `GainNode` hạ âm tức thì (`exponentialRampToValueAtTime`). **Mặc định TẮT** ở cài đặt gốc; khi bật, âm lượng tối đa bị khoá cứng ở `0.12` (12%) và ngắt ngay khi tab/cửa sổ mất focus.

### 2.5. Schema-Driven Generative & Ephemeral UI (`Velox Lego Registry`)
```mermaid
flowchart LR
    Query["Câu hỏi / Yêu cầu Bảng tính của Người dùng"] --> LLM["BYOK / Local AI (Structured Output Only)"]
    LLM -->|"JSON thuần (0 HTML/JS)"| Validator["Velox Schema Validator (Rust / Zod)"]
    Validator -->|"Hợp lệ"| Registry["Lego Component Registry (MetricRow · BarChart · FormulaSlider · Table)"]
    Validator -->|"Sai schema / Có script lạ"| Fallback["Rơi về Văn bản thuần an toàn"]
    Registry --> Pin["Render tại chỗ -> Tuỳ chọn Ghim lên velox://newtab"]
```
- **Công thức Tham số An toàn cho `FormulaSlider`:** Mọi phép tính tương tác (ví dụ mô phỏng chi phí khi traffic tăng `1x` → `4x`) chỉ dùng cấu trúc khai báo tuyến tính/bậc nhất `{ baseValue, scaleFactor, unit, precision }`, tuyệt đối **không** truyền chuỗi biểu thức vào `eval()` hay `new Function()`.

### 2.6. Anticipatory UI (Cursor Trajectory Raycasting)
Từ 3 mẫu toạ độ chuột gần nhất $(x_t, y_t)$, tính vector vận tốc $\vec{v}$ và kiểm tra điều kiện người dùng đang giảm tốc hướng vào đích ($\vec{a} \cdot \vec{v} < 0$). Nếu tia chiếu $\vec{p}(t) = \vec{p}_0 + \vec{v} \cdot \Delta t$ ($\Delta t \in [100\text{ms}, 150\text{ms}]$) cắt vào vùng bao của một **Tab đang ngủ**, và con trỏ giữ hướng ổn định sau `250 ms` debounce, trình duyệt thực hiện **Speculative Renderer Pre-Wakeup** trước khi cú click xảy ra.
