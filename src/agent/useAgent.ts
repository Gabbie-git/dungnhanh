// Vòng lặp trợ lý: gửi yêu cầu → Claude chọn công cụ → trình duyệt thực thi → gửi kết quả lại → lặp tới khi xong.
import { useCallback, useRef, useState } from "react";
import type { AgentToolName } from "../../shared/agentTools";
import { api, type AgentBlock } from "../api";
import { describeProject, runTool, type ToolContext } from "./tools";

export interface ChatItem {
  id: number;
  role: "user" | "assistant" | "action" | "error";
  text: string;
}

const MAX_STEPS = 8;
const MAX_HISTORY = 60;

export function useAgent(ctxRef: React.RefObject<ToolContext>) {
  const [chat, setChat] = useState<ChatItem[]>([]);
  const [busy, setBusy] = useState(false);
  const history = useRef<unknown[]>([]);
  const nextId = useRef(1);

  const push = (role: ChatItem["role"], text: string) =>
    setChat((c) => [...c, { id: nextId.current++, role, text }]);

  const send = useCallback(async (text: string) => {
    const ctx = ctxRef.current;
    if (!ctx || !text.trim()) return;
    push("user", text);
    setBusy(true);
    if (history.current.length > MAX_HISTORY) history.current = [];
    const msgs = history.current;
    msgs.push({
      role: "user",
      content: [{ type: "text", text: `${describeProject(ctx.getData(), ctx.media)}\n\nYÊU CẦU CỦA NGƯỜI DÙNG: ${text}` }],
    });
    try {
      for (let step = 0; step < MAX_STEPS; step++) {
        const res = await api.agent(msgs);
        if (res.stop_reason === "refusal") {
          msgs.pop();
          push("error", "Trợ lý không thể thực hiện yêu cầu này. Bạn thử diễn đạt cách khác nhé.");
          break;
        }
        // Giữ nguyên toàn bộ nội dung (kể cả khối suy nghĩ) để gửi lại đúng như cũ.
        msgs.push({ role: "assistant", content: res.content });
        for (const b of res.content) if (b.type === "text" && (b as { text: string }).text.trim()) push("assistant", (b as { text: string }).text);
        const uses = res.content.filter((b): b is Extract<AgentBlock, { type: "tool_use" }> => b.type === "tool_use");
        if (!uses.length) break;
        const results: unknown[] = [];
        for (const u of uses) {
          let out: string;
          let isError = false;
          try {
            out = await runTool(u.name as AgentToolName, u.input ?? {}, ctx);
            isError = out.startsWith("Lỗi");
          } catch (e) {
            out = `Lỗi: ${(e as Error).message}`;
            isError = true;
          }
          push(isError ? "error" : "action", out);
          results.push({ type: "tool_result", tool_use_id: u.id, content: out, is_error: isError });
        }
        msgs.push({ role: "user", content: [...results, { type: "text", text: describeProject(ctx.getData(), ctx.media) }] });
      }
    } catch (e) {
      push("error", (e as Error).message);
    } finally {
      ctx.setStatus(null);
      setBusy(false);
    }
  }, [ctxRef]);

  const reset = useCallback(() => {
    history.current = [];
    setChat([]);
  }, []);

  return { chat, busy, send, reset };
}
