// Các phép tính thuần trên dữ liệu dự án (không đụng tới giao diện).
import type { ProjectData, VideoClip } from "../shared/types";

export const uid = () => Math.random().toString(36).slice(2, 10);

export const clipDuration = (c: VideoClip) => Math.max(0, (c.out - c.in) / (c.speed || 1));

export const totalDuration = (d: ProjectData) => d.clips.reduce((s, c) => s + clipDuration(c), 0);

/** Thời điểm bắt đầu của từng đoạn trên timeline. */
export function clipStarts(d: ProjectData): number[] {
  const starts: number[] = [];
  let t = 0;
  for (const c of d.clips) {
    starts.push(t);
    t += clipDuration(c);
  }
  return starts;
}

/** Tìm đoạn đang phát tại thời điểm t và vị trí tương ứng trong file gốc. */
export function locate(d: ProjectData, t: number): { index: number; clip: VideoClip; source: number; clipStart: number } | null {
  let start = 0;
  for (let i = 0; i < d.clips.length; i++) {
    const c = d.clips[i];
    const dur = clipDuration(c);
    if (t < start + dur || i === d.clips.length - 1) {
      const local = Math.min(Math.max(0, t - start), dur);
      return { index: i, clip: c, source: c.in + local * c.speed, clipStart: start };
    }
    start += dur;
  }
  return null;
}

export const round = (n: number, p = 2) => Math.round(n * 10 ** p) / 10 ** p;

export function formatTime(t: number) {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
}

/** Cắt đôi đoạn tại thời điểm t trên timeline. */
export function splitAt(d: ProjectData, t: number): ProjectData {
  const loc = locate(d, t);
  if (!loc) return d;
  const { index, clip, source } = loc;
  if (source - clip.in < 0.05 || clip.out - source < 0.05) return d;
  const a: VideoClip = { ...clip, out: source };
  const b: VideoClip = { ...clip, id: uid(), in: source };
  const clips = [...d.clips];
  clips.splice(index, 1, a, b);
  return { ...d, clips };
}

/** Xóa khoảng [start, end] trên timeline; chữ phía sau được dời lên theo. */
export function deleteRange(d: ProjectData, start: number, end: number): ProjectData {
  if (end <= start) return d;
  let out = splitAt(splitAt(d, end), start);
  const starts = clipStarts(out);
  const clips = out.clips.filter((c, i) => {
    const mid = starts[i] + clipDuration(c) / 2;
    return !(mid > start && mid < end);
  });
  const removed = Math.min(end, totalDuration(out)) - start;
  const texts = out.texts
    .map((tx) => {
      if (tx.end <= start) return tx;
      if (tx.start >= end) return { ...tx, start: tx.start - removed, end: tx.end - removed };
      // chữ nằm chồng lên vùng bị xóa: cắt bớt
      const ns = tx.start < start ? tx.start : start;
      const ne = tx.end > end ? tx.end - removed : start;
      return { ...tx, start: ns, end: ne };
    })
    .filter((tx) => tx.end - tx.start > 0.1);
  out = { ...out, clips, texts };
  return out;
}

export function keepRange(d: ProjectData, start: number, end: number): ProjectData {
  const total = totalDuration(d);
  let out = deleteRange(d, end, total);
  out = deleteRange(out, 0, start);
  return out;
}

/** Xóa nhiều khoảng (giây timeline) cùng lúc, xử lý từ cuối về đầu. */
export function deleteRanges(d: ProjectData, ranges: [number, number][]): ProjectData {
  const sorted = [...ranges].sort((a, b) => b[0] - a[0]);
  return sorted.reduce((acc, [s, e]) => deleteRange(acc, s, e), d);
}

export function clampProject(d: ProjectData): ProjectData {
  const total = totalDuration(d);
  return {
    ...d,
    texts: d.texts
      .map((t) => ({ ...t, start: Math.max(0, t.start), end: Math.min(total || t.end, t.end) }))
      .filter((t) => t.end > t.start),
  };
}
