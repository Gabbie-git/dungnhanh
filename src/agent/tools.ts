// Thực thi các lệnh mà trợ lý AI gọi (xem shared/agentTools.ts) trên dữ liệu dự án.
import type { AgentToolName } from "../../shared/agentTools";
import type { MediaItem, ProjectData, TextOverlay, TextPosition } from "../../shared/types";
import { api } from "../api";
import { detectSilence, extractAudio } from "../ffmpeg";
import {
  clampProject, clipDuration, clipStarts, deleteRange, deleteRanges, keepRange, round, splitAt, totalDuration, uid,
} from "../timeline";

export interface ToolContext {
  getData: () => ProjectData;
  setData: (d: ProjectData) => void;
  media: Map<string, MediaItem>;
  setStatus: (s: string | null) => void;
  exportVideo: (quality: "fast" | "normal") => Promise<string>;
}

type Input = Record<string, unknown>;
const n = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const s = (v: unknown) => (typeof v === "string" ? v : null);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const pos = (v: unknown): TextPosition | null => (v === "top" || v === "center" || v === "bottom" ? v : null);

/** Mô tả dự án ngắn gọn cho Claude đọc. */
export function describeProject(d: ProjectData, media: Map<string, MediaItem>): string {
  const starts = clipStarts(d);
  const lib = [...media.values()].map(
    (m) => `- [${m.id}] ${m.kind} "${m.name}"${m.duration ? ` ${round(m.duration, 1)}s` : ""}${m.width ? ` ${m.width}x${m.height}` : ""}`,
  );
  const clips = d.clips.map((c, i) => {
    const m = media.get(c.mediaId);
    return `- #${i} [${c.id}] "${m?.name ?? "?"}" timeline ${round(starts[i])}s→${round(starts[i] + clipDuration(c))}s (gốc ${round(c.in)}→${round(c.out)}s, tốc độ ${c.speed}x, âm lượng ${c.volume})`;
  });
  const subs = d.texts.filter((t) => t.subtitle);
  const texts = d.texts
    .filter((t) => !t.subtitle)
    .map((t) => `- [${t.id}] "${t.text}" ${round(t.start)}→${round(t.end)}s, ${t.position}, cỡ ${t.size}, màu ${t.color}`);
  const music = d.music.map((m) => `- [${m.id}] "${media.get(m.mediaId)?.name ?? "?"}" từ ${round(m.start)}s, âm lượng ${m.volume}`);
  return [
    `TRẠNG THÁI DỰ ÁN: khổ ${d.aspect}, chuyển cảnh ${d.transition}, tổng thời lượng ${round(totalDuration(d))}s`,
    `Thư viện media:\n${lib.join("\n") || "(trống)"}`,
    `Rãnh video:\n${clips.join("\n") || "(trống)"}`,
    `Chữ:\n${texts.join("\n") || "(không có)"}`,
    `Phụ đề tự động: ${subs.length ? `${subs.length} dòng` : "chưa có"}${subs.length ? `\n${subs.slice(0, 40).map((t) => `- ${round(t.start)}→${round(t.end)}s: ${t.text}`).join("\n")}` : ""}`,
    `Nhạc nền:\n${music.join("\n") || "(không có)"}`,
  ].join("\n\n");
}

export async function runTool(name: AgentToolName, input: Input, ctx: ToolContext): Promise<string> {
  const d = ctx.getData();
  const update = (nd: ProjectData) => ctx.setData(clampProject(nd));
  const total = totalDuration(d);

  switch (name) {
    case "add_media_to_timeline": {
      const m = ctx.media.get(String(input.media_id));
      if (!m) return "Lỗi: không tìm thấy media này trong thư viện.";
      if (m.kind === "audio") return "Lỗi: đây là file âm thanh, hãy dùng add_music.";
      const dur = m.kind === "image" ? clamp(n(input.image_duration, 3), 0.5, 60) : m.duration;
      update({ ...d, clips: [...d.clips, { id: uid(), mediaId: m.id, in: 0, out: dur, speed: 1, volume: 1 }] });
      return `Đã thêm "${m.name}" vào cuối timeline.`;
    }
    case "delete_range": {
      const a = clamp(n(input.start), 0, total), b = clamp(n(input.end), 0, total);
      if (b - a < 0.05) return "Lỗi: khoảng thời gian không hợp lệ.";
      update(deleteRange(d, a, b));
      return `Đã xóa ${round(a)}s→${round(b)}s.`;
    }
    case "keep_range": {
      const a = clamp(n(input.start), 0, total), b = clamp(n(input.end), 0, total);
      if (b - a < 0.1) return "Lỗi: khoảng thời gian không hợp lệ.";
      update(keepRange(d, a, b));
      return `Chỉ giữ lại ${round(a)}s→${round(b)}s.`;
    }
    case "split_at": {
      update(splitAt(d, n(input.time)));
      return `Đã cắt tại ${round(n(input.time))}s.`;
    }
    case "delete_clip": {
      if (!d.clips.some((c) => c.id === input.clip_id)) return "Lỗi: không tìm thấy đoạn.";
      const i = d.clips.findIndex((c) => c.id === input.clip_id);
      const st = clipStarts(d)[i];
      update(deleteRange(d, st, st + clipDuration(d.clips[i])));
      return "Đã xóa đoạn.";
    }
    case "move_clip": {
      const i = d.clips.findIndex((c) => c.id === input.clip_id);
      if (i < 0) return "Lỗi: không tìm thấy đoạn.";
      const clips = [...d.clips];
      const [c] = clips.splice(i, 1);
      clips.splice(clamp(Math.round(n(input.to_index)), 0, clips.length), 0, c);
      update({ ...d, clips });
      return "Đã đổi vị trí đoạn.";
    }
    case "set_speed": {
      const sp = clamp(n(input.speed, 1), 0.25, 4);
      const id = s(input.clip_id);
      update({ ...d, clips: d.clips.map((c) => (!id || c.id === id ? { ...c, speed: sp } : c)) });
      return `Đã đặt tốc độ ${sp}x.`;
    }
    case "set_clip_volume": {
      const v = clamp(n(input.volume, 1), 0, 2);
      const id = s(input.clip_id);
      update({ ...d, clips: d.clips.map((c) => (!id || c.id === id ? { ...c, volume: v } : c)) });
      return `Đã đặt âm lượng tiếng gốc ${v}.`;
    }
    case "add_text": {
      const t: TextOverlay = {
        id: uid(),
        text: String(input.text ?? "").slice(0, 300),
        start: clamp(n(input.start), 0, total),
        end: clamp(n(input.end, total), 0, total),
        position: pos(input.position) ?? "center",
        size: clamp(n(input.size, 7), 2, 20),
        color: s(input.color) ?? "#ffffff",
        subtitle: false,
      };
      if (t.end <= t.start) t.end = Math.min(total, t.start + 3);
      update({ ...d, texts: [...d.texts, t] });
      return `Đã thêm chữ "${t.text}" (${round(t.start)}→${round(t.end)}s).`;
    }
    case "update_text": {
      const t = d.texts.find((x) => x.id === input.text_id);
      if (!t) return "Lỗi: không tìm thấy lớp chữ.";
      const nt: TextOverlay = {
        ...t,
        text: s(input.text) ?? t.text,
        start: input.start == null ? t.start : n(input.start),
        end: input.end == null ? t.end : n(input.end),
        position: pos(input.position) ?? t.position,
        size: input.size == null ? t.size : clamp(n(input.size), 2, 20),
        color: s(input.color) ?? t.color,
      };
      update({ ...d, texts: d.texts.map((x) => (x.id === t.id ? nt : x)) });
      return "Đã sửa lớp chữ.";
    }
    case "delete_text":
      update({ ...d, texts: d.texts.filter((x) => x.id !== input.text_id) });
      return "Đã xóa lớp chữ.";
    case "clear_texts":
      update({ ...d, texts: input.subtitles_only ? d.texts.filter((t) => !t.subtitle) : [] });
      return input.subtitles_only ? "Đã xóa phụ đề." : "Đã xóa toàn bộ chữ.";
    case "style_subtitles": {
      const p = pos(input.position);
      update({
        ...d,
        texts: d.texts.map((t) =>
          t.subtitle
            ? {
                ...t,
                position: p ?? t.position,
                size: input.size == null ? t.size : clamp(n(input.size), 2, 20),
                color: s(input.color) ?? t.color,
              }
            : t,
        ),
      });
      return "Đã đổi kiểu phụ đề.";
    }
    case "add_music": {
      const m = ctx.media.get(String(input.media_id));
      if (!m || m.kind === "image") return "Lỗi: không tìm thấy file âm thanh này.";
      update({
        ...d,
        music: [...d.music, { id: uid(), mediaId: m.id, start: clamp(n(input.start), 0, total), offset: 0, volume: clamp(n(input.volume, 0.5), 0, 2) }],
      });
      return `Đã thêm nhạc "${m.name}".`;
    }
    case "set_music_volume": {
      const v = clamp(n(input.volume, 0.5), 0, 2);
      const id = s(input.music_id);
      update({ ...d, music: d.music.map((m) => (!id || m.id === id ? { ...m, volume: v } : m)) });
      return `Đã đặt âm lượng nhạc ${v}.`;
    }
    case "remove_music": {
      const id = s(input.music_id);
      update({ ...d, music: id ? d.music.filter((m) => m.id !== id) : [] });
      return "Đã bỏ nhạc nền.";
    }
    case "set_aspect": {
      const a = input.aspect;
      if (a !== "9:16" && a !== "16:9" && a !== "1:1") return "Lỗi: khổ hình không hợp lệ.";
      update({ ...d, aspect: a });
      return `Đã đổi khổ hình sang ${a}.`;
    }
    case "set_transition":
      update({ ...d, transition: input.transition === "fade" ? "fade" : "none" });
      return "Đã đổi chuyển cảnh.";
    case "remove_silence":
      return removeSilence(ctx, n(input.threshold_db, -35), clamp(n(input.min_duration, 0.6), 0.2, 10));
    case "auto_subtitles":
      return autoSubtitles(ctx, pos(input.position) ?? "bottom");
    case "export_video":
      return ctx.exportVideo(input.quality === "normal" ? "normal" : "fast");
    default:
      return `Lỗi: không có công cụ ${name}.`;
  }
}

export async function removeSilence(ctx: ToolContext, thresholdDb: number, minDuration: number): Promise<string> {
  const d = ctx.getData();
  const starts = clipStarts(d);
  const ranges: [number, number][] = [];
  const pad = 0.15;
  for (let i = 0; i < d.clips.length; i++) {
    const c = d.clips[i];
    if (ctx.media.get(c.mediaId)?.kind !== "video") continue;
    ctx.setStatus(`Đang tìm đoạn im lặng (${i + 1}/${d.clips.length})…`);
    for (const [a, b] of await detectSilence(c, thresholdDb, minDuration)) {
      const ta = starts[i] + (a - c.in) / c.speed + pad;
      const tb = starts[i] + (b - c.in) / c.speed - pad;
      if (tb - ta > 0.1) ranges.push([ta, tb]);
    }
  }
  ctx.setStatus(null);
  if (!ranges.length) return "Không tìm thấy đoạn im lặng nào đủ dài.";
  const before = totalDuration(d);
  const nd = deleteRanges(d, ranges);
  ctx.setData(clampProject(nd));
  return `Đã cắt ${ranges.length} đoạn im lặng, video ngắn đi ${round(before - totalDuration(nd), 1)} giây.`;
}

export async function autoSubtitles(ctx: ToolContext, position: TextPosition): Promise<string> {
  const d = ctx.getData();
  const starts = clipStarts(d);
  const subs: TextOverlay[] = [];
  const CHUNK = 45;
  for (let i = 0; i < d.clips.length; i++) {
    const c = d.clips[i];
    if (ctx.media.get(c.mediaId)?.kind !== "video" || c.volume === 0) continue;
    for (let from = c.in; from < c.out - 0.2; from += CHUNK) {
      const len = Math.min(CHUNK, c.out - from);
      ctx.setStatus(`Đang nghe và viết phụ đề (đoạn ${i + 1}/${d.clips.length})…`);
      const audio = await extractAudio(c.mediaId, from, len);
      if (!audio) break;
      const segs = await api.transcribe(audio);
      for (const sg of segs) {
        if (!sg.text) continue;
        const a = starts[i] + (from - c.in + sg.start) / c.speed;
        const b = Math.min(starts[i] + clipDuration(c), starts[i] + (from - c.in + sg.end) / c.speed);
        if (b - a < 0.2) continue;
        subs.push({ id: uid(), text: sg.text, start: round(a, 3), end: round(b, 3), position, size: 5, color: "#ffffff", subtitle: true });
      }
    }
  }
  ctx.setStatus(null);
  const cur = ctx.getData();
  ctx.setData({ ...cur, texts: [...cur.texts.filter((t) => !t.subtitle), ...subs] });
  return subs.length ? `Đã tạo ${subs.length} dòng phụ đề.` : "Không nghe thấy lời nói nào để làm phụ đề.";
}
