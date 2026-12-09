# 🎬 Dựng Nhanh

Trình chỉnh video chạy trên trình duyệt, giao diện tiếng Việt, có **trợ lý AI** tự chỉnh video theo lời bạn nói.
Mã nguồn mở, chạy trên Cloudflare (gần như miễn phí với nhóm bạn bè nhỏ).

> Ví dụ: gõ *"cắt bỏ đoạn im lặng, thêm phụ đề, nhạc nền nhỏ thôi, chuyển sang khổ dọc cho TikTok rồi xuất video"* và trợ lý sẽ tự làm từng bước.

## Tính năng

| | |
|---|---|
| ✨ **Tạo video tự động** | Chỉ cần chọn video: app tự lấy đoạn hay nhất, cắt khớp nhịp, thêm nhạc tự sáng tác theo tâm trạng (không lo bản quyền), tiêu đề và xuất MP4. Không cần khóa AI |
| ✂️ **Chỉnh sửa cơ bản** | Timeline, cắt đôi đoạn, xóa, sắp xếp, đổi tốc độ, chỉnh âm lượng, hoàn tác/làm lại |
| 🔤 **Chữ & phụ đề** | Thêm chữ tiếng Việt có dấu (font Be Vietnam Pro), đổi vị trí, màu, cỡ |
| 💬 **Phụ đề tự động** | Nhận giọng nói tiếng Việt bằng Whisper (Cloudflare Workers AI) |
| 🔇 **Cắt im lặng tự động** | Tìm và bỏ các khoảng lặng trong video |
| 🎵 **Nhạc nền** | Thêm nhiều bài, chỉnh âm lượng, điểm bắt đầu |
| 📐 **Khổ hình** | 9:16 (TikTok, Reels, Shorts), 16:9 (YouTube), 1:1 |
| ⬇️ **Xuất MP4** | Xử lý ngay trên máy người dùng bằng ffmpeg.wasm, không tốn tiền máy chủ |
| 🤖 **Trợ lý AI** | Claude hiểu yêu cầu tiếng Việt và tự gọi các lệnh chỉnh sửa |
| ☁️ **Lưu trữ đám mây** | Video, nhạc, ảnh lưu vào kho GitHub riêng của bạn (hoặc Cloudflare R2); dự án tự lưu, mở ở máy nào cũng được |
| 👥 **Nhiều người dùng** | Đăng ký bằng mã mời, mỗi người có kho riêng |

## Cách hoạt động

```
Trình duyệt (React + ffmpeg.wasm)
   │  xem trước, timeline, xuất video, cắt im lặng: chạy hết trên máy người dùng
   │
   ▼
Cloudflare Worker (worker/index.ts)
   ├── D1 (SQLite)        tài khoản, phiên đăng nhập, dự án
   ├── GitHub hoặc R2     file video / nhạc / ảnh
   ├── Workers AI         Whisper nhận giọng nói tiếng Việt
   └── Claude API         trợ lý AI chọn lệnh chỉnh sửa
```

Trợ lý AI hoạt động theo vòng lặp: trình duyệt gửi yêu cầu kèm trạng thái dự án → Claude chọn các lệnh
(ví dụ `remove_silence`, `add_text`, `set_aspect`) → trình duyệt thực hiện và gửi kết quả lại → Claude tiếp tục
cho tới khi xong. Danh sách lệnh nằm trong [`shared/agentTools.ts`](shared/agentTools.ts), phần thực thi trong
[`src/agent/tools.ts`](src/agent/tools.ts). Muốn thêm khả năng mới cho trợ lý, chỉ cần thêm lệnh vào hai file này.

## Triển khai lên Cloudflare

Bạn cần tài khoản Cloudflare, tài khoản GitHub và khóa API Claude (lấy tại [console.anthropic.com](https://console.anthropic.com) → **API Keys** → **Create Key**).
Cơ sở dữ liệu D1 và các bảng dữ liệu được **tạo tự động** ở lần deploy và lần mở trang đầu tiên.

### Lưu trữ file

Mặc định, video/nhạc/ảnh được lưu **ngay trong cơ sở dữ liệu D1** của trang: không cần cài gì, mỗi file tối đa 25MB,
gói miễn phí có 5GB. Khi cần nhiều chỗ hơn, có thể chuyển sang **kho GitHub riêng** hoặc **Cloudflare R2**.

Chuyển sang kho GitHub:

1. Tạo kho mới tại [github.com/new](https://github.com/new), tên `dungnhanh-storage`, chọn **Private**, tick **Add a README file** (kho phải có ít nhất 1 commit).
2. Tạo token tại [github.com/settings/personal-access-tokens/new](https://github.com/settings/personal-access-tokens/new):
   **Repository access → Only select repositories →** `dungnhanh-storage`; **Permissions → Contents → Read and write**. Bấm **Generate token** và chép lại.
3. Đăng nhập bằng tài khoản chủ trang, dán token và tên kho ở trang **Dự án → Nơi lưu video**, bấm **Kết nối**.

Giới hạn khi lưu trên GitHub: mỗi file tối đa **25MB**, cả kho nên dưới vài GB. Phù hợp clip ngắn cho nhóm nhỏ.
Muốn file lớn hơn (tới ~95MB) và tua mượt hơn, hãy dùng **Cloudflare R2**: bật R2 trong Dashboard, tạo bucket
`dungnhanh-media`, rồi bỏ dấu `//` ở dòng `r2_buckets` trong `wrangler.jsonc`. Khi có R2, ứng dụng tự dùng R2.

### Cách 1: Qua giao diện Cloudflare (không cần cài gì)

1. **Workers & Pages → Create → Import a repository**, chọn kho GitHub `dungnhanh`. Để mặc định: Build command trống, Deploy command `npx wrangler deploy`.
2. Mở địa chỉ `https://dungnhanh.<tên-bạn>.workers.dev` và **đăng ký tài khoản đầu tiên**: tài khoản này là chủ trang, không cần mã mời.
3. Ở trang **Dự án**, chủ trang thấy:
   - **Mã mời** (tự tạo): gửi cho bạn bè kèm link trang để họ đăng ký.
   - **Nơi lưu video**: dán token GitHub (phần Lưu trữ file ở trên) rồi bấm **Kết nối**.
4. (Không bắt buộc) Để bật trợ lý AI: vào **dungnhanh → Settings → Variables and Secrets → Add**, chọn loại **Secret**, tên `ANTHROPIC_API_KEY`, giá trị là khóa Claude, rồi bấm **Deploy**.

Từ đó, mỗi lần có mã mới trên nhánh `main`, Cloudflare tự build và cập nhật trang.

### Cách 2: Bằng dòng lệnh

Cần [Node.js](https://nodejs.org) 20 trở lên.

```bash
git clone https://github.com/Gabbie-git/dungnhanh.git
cd dungnhanh
npm install
npx wrangler login                          # đăng nhập Cloudflare
npx wrangler deploy                         # tự build, tự tạo D1, rồi đưa lên mạng
npx wrangler secret put ANTHROPIC_API_KEY   # dán khóa Claude (không bắt buộc)
# Mã mời và token GitHub: chủ trang chỉnh ngay trong ứng dụng (hoặc đặt secret INVITE_CODE / GITHUB_TOKEN)
```

## Chạy thử trên máy

```bash
cp .dev.vars.example .dev.vars    # rồi điền ANTHROPIC_API_KEY và INVITE_CODE
npx wrangler dev                  # cửa sổ 1: máy chủ API tại http://localhost:8787
npm run dev                       # cửa sổ 2: giao diện tại http://localhost:5173 (tự tải lại khi sửa code)
```

Phụ đề tự động dùng Workers AI nên cần `npx wrangler login` kể cả khi chạy trên máy.

## Chi phí và giới hạn

- **Cloudflare (gói miễn phí)**: 100.000 lượt gọi API/ngày, Workers AI 10.000 "neurons"/ngày
  (đủ cho vài chục phút phụ đề mỗi ngày). Nhóm bạn bè nhỏ thường không phải trả gì.
- **Claude**: tính theo lượng chữ. Mặc định dùng `claude-opus-5-5` ở mức suy nghĩ thấp; mỗi yêu cầu chỉnh sửa
  thường chỉ tốn vài xu Mỹ. Muốn rẻ hơn, đổi `CLAUDE_MODEL` trong `wrangler.jsonc` thành `claude-sonnet-5-5`
  hoặc `claude-haiku-5-5`.
- **Mỗi file tải lên tối đa 25MB khi lưu trên GitHub**, ~95MB khi dùng R2. Nên dùng video 720p ngắn.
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
  auto/          tự động dựng (chọn đoạn hay, cắt theo nhịp) và tự sáng tác nhạc nền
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
