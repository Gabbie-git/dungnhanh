import { useEffect, useRef, useState } from "react";
import type { ChatItem } from "../agent/useAgent";
import { aiEnabled } from "../api";

const SUGGESTIONS = [
  "Cắt bỏ các đoạn im lặng",
  "Tạo phụ đề tiếng Việt",
  "Chuyển sang khổ dọc cho TikTok",
  "Thêm tiêu đề \"Vlog Đà Lạt\" ở 3 giây đầu",
  "Thêm nhạc nền nhỏ nhỏ thôi",
  "Tăng tốc toàn bộ lên 1.5 lần",
  "Xuất video",
];

interface Props {
  chat: ChatItem[];
  busy: boolean;
  status: string | null;
  onSend: (text: string) => void;
  onReset: () => void;
}

export function AgentChat({ chat, busy, status, onSend, onReset }: Props) {
  const [text, setText] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [chat.length, status]);

  const submit = (t: string) => {
    if (!t.trim() || busy) return;
    onSend(t.trim());
    setText("");
  };

  return (
    <div className="panel agent">
      <div className="panel-title">
        🤖 Trợ lý AI
        {chat.length > 0 && (
          <button className="link" onClick={onReset} disabled={busy}>
            Cuộc trò chuyện mới
          </button>
        )}
      </div>
      <div className="chat" ref={listRef}>
        {!aiEnabled && (
          <div className="msg error">
            Trợ lý AI chưa được bật (chưa có khóa Claude). Bạn vẫn chỉnh tay được, và các nút Cắt im lặng, Phụ đề tự động,
            Xuất video ở trên vẫn hoạt động.
          </div>
        )}
        {aiEnabled && chat.length === 0 && (
          <div className="chat-empty">
            <p>Nói cho mình biết bạn muốn chỉnh video thế nào, mình sẽ tự làm. Ví dụ:</p>
            <div className="chips">
              {SUGGESTIONS.map((s) => (
                <button key={s} onClick={() => submit(s)} disabled={busy}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {chat.map((m) => (
          <div key={m.id} className={`msg ${m.role}`}>
            {m.role === "action" ? "✓ " : m.role === "error" ? "⚠ " : ""}
            {m.text}
          </div>
        ))}
        {busy && <div className="msg thinking">{status ?? "Đang làm…"}</div>}
      </div>
      <form
        className="chat-input"
        onSubmit={(e) => {
          e.preventDefault();
          submit(text);
        }}
      >
        <textarea
          value={text}
          placeholder="VD: cắt 5 giây đầu, thêm chữ 'Chào cả nhà' màu vàng…"
          rows={2}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit(text);
            }
          }}
        />
        <button className="btn primary" disabled={busy || !text.trim() || !aiEnabled}>
          Gửi
        </button>
      </form>
    </div>
  );
}
