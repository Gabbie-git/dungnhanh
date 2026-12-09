# 🎬 Dựng Nhanh

Trình chỉnh video chạy trên trình duyệt, giao diện tiếng Việt, có **trợ lý AI** tự chỉnh video theo lời bạn nói.
Mã nguồn mở, chạy trên Cloudflare (gần như miễn phí với nhóm bạn bè nhỏ).

> Ví dụ: gõ *"cắt bỏ đoạn im lặng, thêm phụ đề, nhạc nền nhỏ thôi, chuyển sang khổ dọc cho TikTok rồi xuất video"* và trợ lý sẽ tự làm từng bước.

## Tính năng

| | |
|---|---|
| ✂️ **Chỉnh sửa cơ bản** | Timeline, cắt đôi đoạn, xóa, sắp xếp, đổi tốc độ, chỉnh âm lượng, hoàn tác/làm lại |
| 🔤 **Chữ & phụ đề** | Thêm chữ tiếng Việt có dấu (font Be Vietnam Pro), đổi vị trí, màu, cỡ |
| 💬 **Phụ đề tự động** | Nhận giọng nói tiếng Việt bằng Whisper (Cloudflare Workers AI) |
| 🔇 **Cắt im lặng tự động** | Tìm và bỏ các khoảng lặng trong video |
| 🎵 **Nhạc nền** | Thêm nhiều bài, chỉnh âm lượng, điểm bắt đầu |
| 📐 **Khổ hình** | 9:16 (TikTok, Reels, Shorts), 16:9 (YouTube), 1:1 |
| ⬇️ **Xuất MP4** | Xử lý ngay trên máy người dùng bằng ffmpeg.wasm, không tốn tiền máy chủ |
| 🤖 **Trợ lý AI** | Claude hiểu yêu cầu tiếng Việt và tự gọi các lệnh chỉnh sửa |
| ☁️ **Lưu trữ đám mây** | Video, nhạc, ảnh lưu trên Cloudflare R2; dự án tự lưu, mở ở máy nào cũng được |
| 👥 **Nhiều người dùng** | Đăng ký bằng mã mời, mỗi người có kho riêng |

## Cách hoạt động

```
Trình duyệt (React + ffmpeg.wasm)
   │  xem trước, timeline, xuất video, cắt im lặng: chạy hết trên máy người dùng
   │
   ▼
Cloudflare Worker (worker/index.ts)
   ├── D1 (SQLite)        tài khoản, phiên đăng nhập, dự án
   ├── R2                 file video / nhạc / ảnh
   ├── Workers AI         Whisper nhận giọng nói tiếng Việt
   └── Claude API         trợ lý AI chọn lệnh chỉnh sửa
```

Trợ lý AI hoạt động theo vòng lặp: trình duyệt gửi yêu cầu kèm trạng thái dự án → Claude chọn các lệnh
(ví dụ `remove_silence`, `add_text`, `set_aspect`) → trình duyệt thực hiện và gửi kết quả lại → Claude tiếp tục
cho tới khi xong. Danh sách lệnh nằm trong [`shared/agentTools.ts`](shared/agentTools.ts), phần thực thi trong
[`src/agent/tools.ts`](src/agent/tools.ts). Muốn thêm khả năng mới cho trợ lý, chỉ cần thêm lệnh vào hai file này.

## Triển khai lên Cloudflare (khoảng 10 phút)

Bạn cần: [Node.js](https://nodejs.org) 20 trở lên, tài khoản Cloudflare, và khóa API Claude.

### 1. Tải mã và cài đặt

```bash
git clone https://github.com/Gabbie-git/dungnhanh.git
cd dungnhanh
npm install
npx wrangler login        # mở trình duyệt để đăng nhập Cloudflare
```

### 2. Tạo cơ sở dữ liệu D1 và kho R2

```bash
npx wrangler d1 create dungnhanh-db
```

Lệnh trên in ra một `database_id`. Mở file `wrangler.jsonc` và thay dòng
`"database_id": "00000000-0000-0000-0000-000000000000"` bằng mã vừa nhận.

```bash
npx wrangler r2 bucket create dungnhanh-media
npm run db:init           # tạo các bảng trong D1
```

> Nếu lệnh tạo R2 báo lỗi, vào **Cloudflare Dashboard → R2** và bấm kích hoạt R2 một lần (gói miễn phí có 10GB).

### 3. Đặt khóa bí mật

Lấy khóa API Claude tại [console.anthropic.com](https://console.anthropic.com) → **API Keys** → **Create Key**.

```bash
npx wrangler secret put ANTHROPIC_API_KEY   # dán khóa Claude
npx wrangler secret put INVITE_CODE         # tự đặt một mã mời, ví dụ: hoi-ban-than-2026
```

### 4. Đưa lên mạng

```bash
npm run deploy
```

Wrangler in ra địa chỉ dạng `https://dungnhanh.<tên-bạn>.workers.dev`. Gửi địa chỉ này kèm **mã mời** cho bạn bè
để họ đăng ký tài khoản.

### Tự động cập nhật khi đẩy mã lên GitHub (tùy chọn)

Vào **Cloudflare Dashboard → Workers & Pages → dungnhanh → Settings → Builds → Connect** và chọn kho GitHub này.
Đặt **Build command** là `npm run build`, **Deploy command** là `npx wrangler deploy`.
Từ đó mỗi lần có mã mới trên nhánh `main`, trang web sẽ tự cập nhật.

## Chạy thử trên máy

```bash
cp .dev.vars.example .dev.vars    # rồi điền ANTHROPIC_API_KEY và INVITE_CODE
npm run db:init:local
npm run build
npx wrangler dev                  # cửa sổ 1: máy chủ API tại http://localhost:8787
npm run dev                       # cửa sổ 2: giao diện tại http://localhost:5173 (tự tải lại khi sửa code)
```

Phụ đề tự động dùng Workers AI nên cần `npx wrangler login` kể cả khi chạy trên máy.

## Chi phí và giới hạn

- **Cloudflare (gói miễn phí)**: 100.000 lượt gọi API/ngày, R2 10GB, Workers AI 10.000 "neurons"/ngày
  (đủ cho vài chục phút phụ đề mỗi ngày). Nhóm bạn bè nhỏ thường không phải trả gì.
- **Claude**: tính theo lượng chữ. Mặc định dùng `claude-opus-5-5` ở mức suy nghĩ thấp; mỗi yêu cầu chỉnh sửa
  thường chỉ tốn vài xu Mỹ. Muốn rẻ hơn, đổi `CLAUDE_MODEL` trong `wrangler.jsonc` thành `claude-sonnet-5-5`
  hoặc `claude-haiku-5-5`.
- **Mỗi file tải lên tối đa ~95MB** (giới hạn của Workers gói miễn phí). Nên dùng video 720p/1080p ngắn.
- **Xuất video chạy trong trình duyệt**: video dài vài phút có thể mất vài phút để xuất. Lần đầu xuất cần tải bộ
  xử lý ffmpeg (~30MB, sau đó trình duyệt nhớ lại).

## Phím tắt

| Phím | Tác dụng |
|---|---|
| `Space` | Phát / dừng |
| `S` | Cắt đôi tại vị trí đang đứng |
| `Delete` | Xóa phần đang chọn |
| `Ctrl+Z` / `Ctrl+Shift+Z` | Hoàn tác / làm lại |

## Cấu trúc thư mục

```
shared/          kiểu dữ liệu và danh sách lệnh của trợ lý (dùng chung)
worker/          máy chủ Cloudflare Worker: đăng nhập, lưu trữ, gọi Claude và Whisper
src/
  components/    giao diện: Editor, Timeline, Preview, MediaBin, Inspector, AgentChat
  agent/         vòng lặp trợ lý AI và phần thực thi lệnh
  ffmpeg.ts      xuất video, tìm im lặng, tách âm thanh (ffmpeg.wasm)
  timeline.ts    các phép cắt ghép trên timeline
schema.sql       cấu trúc cơ sở dữ liệu D1
```

## Ý tưởng phát triển tiếp

- Giọng đọc AI tiếng Việt (text-to-speech)
- Chia sẻ dự án cho bạn bè cùng chỉnh
- Hiệu ứng chuyển cảnh, bộ lọc màu, sticker
- Kéo thả để cắt đầu/cuối đoạn ngay trên timeline
- Tải file lớn hơn 100MB bằng multipart upload của R2

Mọi người cứ thoải mái mở issue hoặc pull request!

## Giấy phép

Mã nguồn: [MIT](LICENSE). Font Be Vietnam Pro: [SIL Open Font License](public/fonts/OFL.txt).
