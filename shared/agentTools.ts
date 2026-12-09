// Danh sách "công cụ" mà trợ lý AI được phép dùng để chỉnh video.
// Máy chủ gửi danh sách này cho Claude; trình duyệt thực thi từng lệnh (xem src/agent/applyTool.ts).

interface ToolDef {
  name: string;
  description: string;
  input_schema: {
    type: "object";
    properties: Record<string, unknown>;
    required: string[];
    additionalProperties: false;
  };
}

const num = (description: string) => ({ type: "number", description });
const nullableNum = (description: string) => ({ anyOf: [{ type: "number" }, { type: "null" }], description });
const nullableStr = (description: string) => ({ anyOf: [{ type: "string" }, { type: "null" }], description });
const nullablePos = (description: string) => ({
  anyOf: [{ type: "string", enum: ["top", "center", "bottom"] }, { type: "null" }],
  description,
});
const str = (description: string) => ({ type: "string", description });

function tool(name: string, description: string, properties: Record<string, unknown> = {}): ToolDef {
  return {
    name,
    description,
    input_schema: {
      type: "object",
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    },
  };
}

export const AGENT_TOOLS: ToolDef[] = [
  tool("add_media_to_timeline", "Thêm một video hoặc ảnh từ thư viện vào cuối rãnh video chính.", {
    media_id: str("id của media trong thư viện"),
    image_duration: nullableNum("thời lượng hiển thị nếu là ảnh (giây), null nếu là video"),
  }),
  tool("delete_range", "Xóa một khoảng thời gian trên timeline (tính theo giây của video đã dựng). Các đoạn phía sau tự dồn lên.", {
    start: num("giây bắt đầu trên timeline"),
    end: num("giây kết thúc trên timeline"),
  }),
  tool("keep_range", "Chỉ giữ lại một khoảng thời gian trên timeline, xóa phần trước và sau.", {
    start: num("giây bắt đầu trên timeline"),
    end: num("giây kết thúc trên timeline"),
  }),
  tool("split_at", "Cắt đôi đoạn video tại một thời điểm trên timeline.", {
    time: num("giây trên timeline"),
  }),
  tool("delete_clip", "Xóa hẳn một đoạn khỏi rãnh video.", { clip_id: str("id đoạn") }),
  tool("move_clip", "Đổi vị trí một đoạn trong rãnh video.", {
    clip_id: str("id đoạn"),
    to_index: num("vị trí mới, bắt đầu từ 0"),
  }),
  tool("set_speed", "Đổi tốc độ phát (0.25 đến 4). clip_id = null để áp dụng cho mọi đoạn.", {
    clip_id: nullableStr("id đoạn, hoặc null cho tất cả"),
    speed: num("tốc độ, 1 là bình thường, 2 là nhanh gấp đôi"),
  }),
  tool("set_clip_volume", "Đổi âm lượng tiếng gốc của video (0 = tắt tiếng, 1 = bình thường, tối đa 2). clip_id = null cho tất cả.", {
    clip_id: nullableStr("id đoạn, hoặc null cho tất cả"),
    volume: num("âm lượng 0..2"),
  }),
  tool("add_text", "Thêm chữ/tiêu đề lên video.", {
    text: str("nội dung chữ, tiếng Việt có dấu"),
    start: num("giây bắt đầu trên timeline"),
    end: num("giây kết thúc trên timeline"),
    position: { type: "string", enum: ["top", "center", "bottom"], description: "vị trí" },
    size: num("cỡ chữ theo % chiều cao khung hình, thường 4 đến 10"),
    color: str("màu dạng #RRGGBB"),
  }),
  tool("update_text", "Sửa một lớp chữ đã có. Trường nào để null thì giữ nguyên.", {
    text_id: str("id lớp chữ"),
    text: nullableStr("nội dung mới"),
    start: nullableNum("giây bắt đầu mới"),
    end: nullableNum("giây kết thúc mới"),
    position: nullablePos("vị trí mới"),
    size: nullableNum("cỡ chữ mới"),
    color: nullableStr("màu mới #RRGGBB"),
  }),
  tool("delete_text", "Xóa một lớp chữ.", { text_id: str("id lớp chữ") }),
  tool("clear_texts", "Xóa nhiều lớp chữ một lúc.", {
    subtitles_only: { type: "boolean", description: "true = chỉ xóa phụ đề tự động, false = xóa tất cả chữ" },
  }),
  tool("style_subtitles", "Đổi kiểu cho toàn bộ phụ đề tự động.", {
    position: nullablePos("vị trí, null = giữ nguyên"),
    size: nullableNum("cỡ chữ, null = giữ nguyên"),
    color: nullableStr("màu #RRGGBB, null = giữ nguyên"),
  }),
  tool("add_music", "Thêm nhạc nền từ thư viện (file âm thanh hoặc video).", {
    media_id: str("id media"),
    start: num("giây bắt đầu trên timeline, thường 0"),
    volume: num("âm lượng 0..2, nhạc nền thường 0.3 đến 0.6"),
  }),
  tool("set_music_volume", "Đổi âm lượng nhạc nền. music_id = null cho tất cả.", {
    music_id: nullableStr("id nhạc hoặc null"),
    volume: num("âm lượng 0..2"),
  }),
  tool("remove_music", "Bỏ nhạc nền. music_id = null để bỏ tất cả.", {
    music_id: nullableStr("id nhạc hoặc null"),
  }),
  tool("set_aspect", "Đổi khổ hình: 9:16 (TikTok, Reels, Shorts), 16:9 (YouTube), 1:1 (Facebook, Instagram).", {
    aspect: { type: "string", enum: ["9:16", "16:9", "1:1"], description: "khổ hình" },
  }),
  tool("set_transition", "Chọn hiệu ứng chuyển cảnh giữa các đoạn.", {
    transition: { type: "string", enum: ["none", "fade"], description: "none = cắt thẳng, fade = mờ dần" },
  }),
  tool("remove_silence", "Tự động tìm và cắt bỏ các đoạn im lặng trong video. Chạy trong trình duyệt, có thể mất vài chục giây.", {
    threshold_db: num("ngưỡng im lặng theo dB, mặc định -35"),
    min_duration: num("chỉ cắt khoảng im lặng dài hơn số giây này, mặc định 0.6"),
  }),
  tool("auto_subtitles", "Tự nhận giọng nói tiếng Việt và tạo phụ đề cho toàn bộ video. Phụ đề cũ sẽ bị thay thế.", {
    position: { type: "string", enum: ["top", "center", "bottom"], description: "vị trí phụ đề, thường là bottom" },
  }),
  tool("export_video", "Xuất video thành file MP4 và lưu vào thư viện. Chỉ gọi khi người dùng muốn xuất/tải video.", {
    quality: { type: "string", enum: ["fast", "normal"], description: "fast = nhanh, normal = đẹp hơn" },
  }),
];

export type AgentToolName =
  | "add_media_to_timeline" | "delete_range" | "keep_range" | "split_at" | "delete_clip" | "move_clip"
  | "set_speed" | "set_clip_volume" | "add_text" | "update_text" | "delete_text" | "clear_texts"
  | "style_subtitles" | "add_music" | "set_music_volume" | "remove_music" | "set_aspect"
  | "set_transition" | "remove_silence" | "auto_subtitles" | "export_video";

export const AGENT_SYSTEM_PROMPT = `Bạn là "Trợ lý Dựng Nhanh", trợ lý dựng video nói tiếng Việt, nằm bên trong một trình chỉnh video trên web.
Người dùng là người Việt, thường không rành kỹ thuật. Họ mô tả điều muốn làm bằng lời; bạn dùng các công cụ được cung cấp để chỉnh dự án.

Cách làm việc:
- Mỗi tin nhắn của người dùng kèm theo TRẠNG THÁI DỰ ÁN hiện tại (thư viện media, các đoạn video với thời điểm trên timeline, chữ, nhạc). Hãy dựa vào đó để tính thời gian chính xác.
- Thời gian trên timeline tính bằng giây của video đã dựng (sau khi cắt ghép, đã tính tốc độ).
- Gọi công cụ ngay khi yêu cầu đã rõ. Có thể gọi nhiều công cụ trong một lượt. Sau mỗi công cụ bạn sẽ nhận kết quả và trạng thái mới.
- Nếu yêu cầu mơ hồ nhưng có cách hiểu hợp lý, cứ làm theo cách hiểu đó rồi nói rõ bạn đã hiểu thế nào. Chỉ hỏi lại khi thật sự không thể đoán.
- Gợi ý mặc định: video TikTok/Reels/Shorts là khổ 9:16; nhạc nền khoảng 0.4 khi có lời nói, 0.8 khi không có; chữ tiêu đề cỡ 7, phụ đề cỡ 5.
- Khi muốn thêm nhạc mà thư viện chưa có file âm thanh, hãy nhắc người dùng tải nhạc lên trước.
- Không tự xuất video trừ khi người dùng yêu cầu xuất/tải/lưu video.
- Trả lời ngắn gọn, thân thiện, bằng tiếng Việt có dấu. Cuối cùng tóm tắt 1-3 dòng những gì đã làm. Không dùng thuật ngữ kỹ thuật như id.`;
