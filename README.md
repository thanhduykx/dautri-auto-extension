# Đấu Trí Auto - Extension Tự Điền & Tự Nối Từ cho `dautri.com`

Tiện ích mở rộng Chrome/Edge (Manifest V3) hỗ trợ trò chơi **Nối Từ** trên `https://dautri.com/` cho cả **Tiếng Việt** (nối âm tiết 2 tiếng) và **Tiếng Anh** (nối 1 hoặc 2 chữ cái đầu).

## Tính năng chính
- **Tự động nhận diện phòng & chế độ chơi**:
  - Tự phát hiện Tiếng Việt (`lang="vi"`) hoặc Tiếng Anh (`lang="en"`, cả chế độ nối 1 chữ cái và 2 chữ cái).
  - Tự động điền **đúng phần còn thiếu** sau phần nối (link) mà `dautri.com` hiển thị sẵn, tránh lỗi lặp chữ cái (như `e` + `egg` thành `eegg`).
  - Hỗ trợ chuẩn hóa dấu thanh Tiếng Việt kiểu cũ & mới (`hoà`/`hòa`, `thuỷ`/`thủy`, `khoẻ`/`khỏe`, `quý`/`qúy`).
- **3 chế độ hoạt động**:
  - `Tự nối (auto_send)`: Tự điền và tự gửi từ khi đến lượt.
  - `Tự điền (auto_fill)`: Chỉ điền vào ô nhập, bạn tự nhấn Enter/Gửi.
  - `Chỉ gợi ý (suggest_only)`: Hiện danh sách từ gợi ý kèm số lượng đường nối tiếp; click để gửi ngay hoặc `Shift+Click` để chỉ điền.
- **4 chiến thuật xếp hạng từ**:
  - `🛡️ An toàn`: Ưu tiên từ phổ biến chuẩn từ điển, có nhiều đường nối tiếp.
  - `🎲 Ngẫu nhiên tự nhiên`: Xáo trộn trong nhóm từ an toàn để tránh lặp bài.
  - `⚔️ Gài từ khó`: Ưu tiên từ chuẩn nhưng ít đường nối tiếp (tự động né từ cụt nếu phòng bật *Chặn từ cụt*).
  - `📏 Ưu tiên từ dài`: Chọn từ có độ dài lớn nhất.
- **Tự động thử từ khác khi bị từ chối**: Nếu server báo từ đã dùng, từ cụt, không hợp lệ hoặc bị bác qua bỏ phiếu, tiện ích tự loại bỏ từ đó và chuyển sang từ tiếp theo.
- **Bảng điều khiển nổi (Shadow DOM HUD)** có thể kéo thả, thu gọn, đồng bộ tức thời với Popup trên thanh công cụ.

## Cài đặt vào Chrome / Edge
1. Mở trình duyệt Chrome hoặc Microsoft Edge.
2. Truy cập `chrome://extensions` (hoặc `edge://extensions`).
3. Bật **Developer mode** (Chế độ dành cho nhà phát triển) ở góc trên bên phải.
4. Nhấn **Load unpacked** (Tải tiện ích đã giải nén).
5. Chọn thư mục: `c:\Users\duong.THANHDUY\Downloads\extension\kAIhoot-main\dautri-auto-extension`.
6. Vào `https://dautri.com/noi-tu`, bảng **Đấu Trí Auto** sẽ tự động xuất hiện ở góc phải dưới.

## Phím tắt nhanh trong phòng chơi
- `Alt + A`: Bật/Tắt nhanh chế độ **Tự nối**.
- `Alt + S`: Điền và gửi ngay từ gợi ý đầu tiên khi đang tới lượt.
- `Alt + H`: Ẩn/Hiện bảng điều khiển nổi.


<!-- thanhduykx-authorship -->
## Authorship & Copyright

**Thanh Duy-Steve Author** · [@thanhduykx](https://github.com/thanhduykx)

Attribution and copyright information for original contributions is available in [AUTHORSHIP.md](AUTHORSHIP.md).
