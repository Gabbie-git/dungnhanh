// Tự động dựng: chọn đoạn hay nhất của mỗi video, cắt khớp nhịp nhạc, thêm nhạc nền và tiêu đề.
// Chạy hoàn toàn trên trình duyệt, không cần khóa AI.
import type { Aspect, MediaItem, ProjectData, TextOverlay, VideoClip } from "../../shared/types";
import { uploadMedia } from "../api";
import { loudnessProfile, wavToM4a } from "../ffmpeg";
import { uid } from "../timeline";
import { MOODS, renderMusic, toWav, type Mood } from "./music";

export interface AutoOptions {
  videos: MediaItem[];
  /** độ dài mong muốn (giây), 0 = tự quyết */
  targetLength: number;
  mood: Mood | "auto";
  /** id file nhạc của người dùng, nếu muốn dùng nhạc riêng thay vì nhạc tự tạo */
  musicMediaId: string | null;
  title: string;
  aspect: Aspect;
}

export interface AutoResult {
  data: ProjectData;
  newMedia: MediaItem[];
  summary: string;
}

const SKIP_START = 0.4; // bỏ phần đầu hay bị rung tay

interface Analysis {
  media: MediaItem;
  loud: number[]; // LUFS mỗi 0,1s
  hasSound: boolean;
  talky: boolean;
}

/** Tìm cửa sổ dài `win` giây có âm thanh sôi nổi nhất. */
function bestWindow(a: Analysis, win: number): number {
  const dur = a.media.duration;
  const usable = dur - SKIP_START;
  if (win >= usable) return Math.max(0, dur - win);
  if (!a.hasSound) return SKIP_START + (usable - win) / 2; // không có tiếng: lấy đoạn giữa
  const step = 0.1;
  const n = Math.round(win / step);
  const first = Math.round(SKIP_START / step);
  const vals = a.loud.map((v) => Math.max(v, -70));
  let best = first;
  let bestScore = -Infinity;
  let sum = 0;
  for (let i = first; i < vals.length; i++) {
    sum += vals[i];
    if (i - first >= n) sum -= vals[i - n];
    if (i - first >= n - 1) {
      const start = i - n + 1;
      // ưu tiên nhẹ đoạn gần giữa để tránh đầu/cuối
      const center = (start + n / 2) * step / dur;
      const score = sum / n - Math.abs(center - 0.5) * 4;
      if (score > bestScore) {
        bestScore = score;
        best = start;
      }
    }
  }
  return Math.min(best * step, dur - win);
}

function pickMood(list: Analysis[], total: number): Mood {
  const avgLen = total / Math.max(1, list.length);
  const loudness = list.filter((a) => a.hasSound).map((a) => a.loud.reduce((s, v) => s + Math.max(v, -70), 0) / Math.max(1, a.loud.length));
  const avgLoud = loudness.length ? loudness.reduce((s, v) => s + v, 0) / loudness.length : -60;
  if (list.length >= 6 || avgLen < 4 || avgLoud > -18) return "soi_dong";
  if (avgLoud < -35 && avgLen > 8) return "nhe_nhang";
  return "vui";
}

export async function autoEdit(opts: AutoOptions, onStatus: (s: string) => void): Promise<AutoResult> {
  const videos = opts.videos.filter((m) => m.kind === "video" || m.kind === "image");
  if (!videos.length) throw new Error("Hãy chọn ít nhất 1 video hoặc ảnh.");

  // 1) Phân tích âm thanh của từng video
  const list: Analysis[] = [];
  for (let i = 0; i < videos.length; i++) {
    const m = videos[i];
    onStatus(`Đang xem video ${i + 1}/${videos.length}…`);
    const loud = m.kind === "video" ? await loudnessProfile(m.id, 0, m.duration) : [];
    const audible = loud.filter((v) => v > -40).length;
    list.push({ media: m, loud, hasSound: loud.length > 0 && audible > loud.length * 0.1, talky: loud.length > 0 && audible > loud.length * 0.5 });
  }

  const available = list.reduce((s, a) => s + (a.media.kind === "image" ? 3 : Math.max(0, a.media.duration - SKIP_START)), 0);
  const mood: Mood = opts.mood === "auto" ? pickMood(list, available) : opts.mood;
  const beat = 60 / MOODS[mood].bpm;
  const target = opts.targetLength > 0 ? Math.min(opts.targetLength, available) : Math.min(available, Math.max(15, Math.min(45, available * 0.4)));

  // 2) Chia thời lượng cho từng video, làm tròn theo nhịp (2 phách) để cảnh đổi đúng nhịp nhạc
  const share = target / list.length;
  const snap = (sec: number) => Math.max(beat * 2, Math.round(sec / (beat * 2)) * beat * 2);
  const clips: VideoClip[] = [];
  let used = 0;
  for (const a of list) {
    const max = a.media.kind === "image" ? 4 : Math.max(0.5, a.media.duration - SKIP_START);
    let win = Math.min(max, snap(share));
    if (win > max) win = max;
    if (win < 0.5) continue;
    if (a.media.kind === "image") {
      clips.push({ id: uid(), mediaId: a.media.id, in: 0, out: Math.min(win, 4), speed: 1, volume: 0 });
      used += Math.min(win, 4);
      continue;
    }
    const start = bestWindow(a, win);
    clips.push({ id: uid(), mediaId: a.media.id, in: start, out: Math.min(a.media.duration, start + win), speed: 1, volume: 1 });
    used += win;
  }

  // 3) Âm lượng: video có lời nói thì giữ tiếng, nhạc nhỏ; không thì nhạc to, tiếng gốc nhỏ
  const anyTalk = list.some((a) => a.talky);
  for (const c of clips) {
    const a = list.find((x) => x.media.id === c.mediaId)!;
    if (a.media.kind === "video") c.volume = a.talky ? 1 : anyTalk ? 0.5 : 0.15;
  }
  const musicVolume = anyTalk ? 0.25 : 0.85;

  // 4) Nhạc nền
  const newMedia: MediaItem[] = [];
  let musicId = opts.musicMediaId;
  if (!musicId) {
    onStatus(`Đang sáng tác nhạc "${MOODS[mood].label}"…`);
    const buf = await renderMusic(mood, used + 1);
    onStatus("Đang lưu nhạc…");
    const m4a = await wavToM4a(toWav(buf));
    const item = await uploadMedia(new Blob([m4a as BlobPart], { type: "audio/mp4" }), {
      name: `Nhạc tự tạo - ${MOODS[mood].label}.m4a`,
      kind: "audio",
      duration: buf.duration,
      width: 0,
      height: 0,
    });
    newMedia.push(item);
    musicId = item.id;
  }

  // 5) Tiêu đề
  const texts: TextOverlay[] = [];
  if (opts.title.trim()) {
    texts.push({
      id: uid(),
      text: opts.title.trim(),
      start: 0,
      end: Math.min(used, Math.max(2.5, beat * 8)),
      position: opts.aspect === "16:9" ? "center" : "top",
      size: 7,
      color: "#ffffff",
      subtitle: false,
    });
  }

  const data: ProjectData = {
    aspect: opts.aspect,
    transition: mood === "soi_dong" ? "none" : "fade",
    clips,
    texts,
    music: [{ id: uid(), mediaId: musicId, start: 0, offset: 0, volume: musicVolume }],
  };
  const summary = `Đã dựng ${clips.length} cảnh, dài ${used.toFixed(0)} giây, nhạc ${opts.musicMediaId ? "của bạn" : `"${MOODS[mood].label}"`} ${MOODS[mood].bpm} nhịp/phút.`;
  return { data, newMedia, summary };
}
