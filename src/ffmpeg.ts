// Mọi xử lý video nặng (xuất file, tìm đoạn im lặng, tách âm thanh) chạy ngay trong trình duyệt
// bằng ffmpeg.wasm, nên không tốn chi phí máy chủ.
import { FFmpeg } from "@ffmpeg/ffmpeg";
import { fetchFile, toBlobURL } from "@ffmpeg/util";
import type { MediaItem, ProjectData, TextOverlay, VideoClip } from "../shared/types";
import { mediaUrl } from "./api";
import { clipDuration, totalDuration } from "./timeline";

const CORE_VERSION = "0.12.10";
const CDNS = [
  `https://cdn.jsdelivr.net/npm/@ffmpeg/core@${CORE_VERSION}/dist/esm`,
  `https://unpkg.com/@ffmpeg/core@${CORE_VERSION}/dist/esm`,
];

let ffPromise: Promise<FFmpeg> | null = null;
const logListeners = new Set<(line: string) => void>();
const progressListeners = new Set<(p: number) => void>();
const written = new Set<string>();
const audioInfo = new Map<string, boolean>();

export function getFFmpeg(): Promise<FFmpeg> {
  if (!ffPromise) {
    ffPromise = (async () => {
      const ff = new FFmpeg();
      ff.on("log", ({ message }) => logListeners.forEach((l) => l(message)));
      ff.on("progress", ({ progress }) => progressListeners.forEach((l) => l(progress)));
      let lastErr: unknown;
      for (const base of CDNS) {
        try {
          await ff.load({
            coreURL: await toBlobURL(`${base}/ffmpeg-core.js`, "text/javascript"),
            wasmURL: await toBlobURL(`${base}/ffmpeg-core.wasm`, "application/wasm"),
          });
          return ff;
        } catch (e) {
          lastErr = e;
        }
      }
      ffPromise = null;
      throw new Error(`Không tải được bộ xử lý video: ${String(lastErr)}`);
    })();
  }
  return ffPromise;
}

/** Chạy lệnh ffmpeg và gom log lại. */
async function run(ff: FFmpeg, args: string[], onProgress?: (p: number) => void): Promise<{ code: number; log: string[] }> {
  const log: string[] = [];
  const l = (line: string) => log.push(line);
  logListeners.add(l);
  const pl = onProgress ? (p: number) => onProgress(Math.min(1, Math.max(0, p))) : null;
  if (pl) progressListeners.add(pl);
  try {
    const code = await ff.exec(args);
    return { code, log };
  } finally {
    logListeners.delete(l);
    if (pl) progressListeners.delete(pl);
  }
}

async function ensureInput(ff: FFmpeg, mediaId: string): Promise<string> {
  const name = `in_${mediaId}`;
  if (!written.has(name)) {
    await ff.writeFile(name, await fetchFile(mediaUrl(mediaId)));
    written.add(name);
  }
  return name;
}

async function hasAudio(ff: FFmpeg, mediaId: string): Promise<boolean> {
  if (audioInfo.has(mediaId)) return audioInfo.get(mediaId)!;
  const input = await ensureInput(ff, mediaId);
  const { log } = await run(ff, ["-hide_banner", "-i", input]);
  const yes = log.some((l) => /Stream #.*Audio:/.test(l));
  audioInfo.set(mediaId, yes);
  return yes;
}

function atempoChain(speed: number): string[] {
  const parts: string[] = [];
  let s = speed;
  while (s > 2) {
    parts.push("atempo=2");
    s /= 2;
  }
  while (s < 0.5) {
    parts.push("atempo=0.5");
    s /= 0.5;
  }
  if (Math.abs(s - 1) > 0.001) parts.push(`atempo=${s.toFixed(4)}`);
  return parts;
}

// ---------- Tìm đoạn im lặng ----------

/** Trả về các khoảng im lặng (giây, tính trong file gốc) của một đoạn video. */
export async function detectSilence(clip: VideoClip, thresholdDb: number, minDuration: number): Promise<[number, number][]> {
  const ff = await getFFmpeg();
  if (!(await hasAudio(ff, clip.mediaId))) return [];
  const input = await ensureInput(ff, clip.mediaId);
  const { log } = await run(ff, [
    "-hide_banner",
    "-ss", String(clip.in),
    "-t", String(clip.out - clip.in),
    "-i", input,
    "-vn",
    "-af", `silencedetect=noise=${thresholdDb}dB:d=${minDuration}`,
    "-f", "null", "-",
  ]);
  const ranges: [number, number][] = [];
  let cur: number | null = null;
  for (const line of log) {
    const s = line.match(/silence_start: (-?[\d.]+)/);
    if (s) cur = Math.max(0, parseFloat(s[1]));
    const e = line.match(/silence_end: ([\d.]+)/);
    if (e && cur !== null) {
      ranges.push([clip.in + cur, clip.in + parseFloat(e[1])]);
      cur = null;
    }
  }
  if (cur !== null) ranges.push([clip.in + cur, clip.out]);
  return ranges;
}

// ---------- Tách âm thanh để nhận giọng nói ----------

/** Tách âm thanh (WAV 16kHz mono) của một khoảng trong file gốc. */
export async function extractAudio(mediaId: string, from: number, duration: number): Promise<Uint8Array | null> {
  const ff = await getFFmpeg();
  if (!(await hasAudio(ff, mediaId))) return null;
  const input = await ensureInput(ff, mediaId);
  const out = `aud_${mediaId}.wav`;
  const { code } = await run(ff, [
    "-hide_banner", "-y",
    "-ss", String(from),
    "-t", String(duration),
    "-i", input,
    "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le",
    out,
  ]);
  if (code !== 0) return null;
  const data = (await ff.readFile(out)) as Uint8Array;
  await ff.deleteFile(out);
  return data;
}

// ---------- Xuất video ----------

export function outputSize(aspect: ProjectData["aspect"], quality: "fast" | "normal") {
  const short = quality === "fast" ? 540 : 720;
  const long = Math.round((short * 16) / 9 / 2) * 2;
  if (aspect === "9:16") return { w: short, h: long };
  if (aspect === "16:9") return { w: long, h: short };
  return { w: short, h: short };
}

function wrapText(text: string, maxChars: number): string {
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      if (!word) continue;
      if (line && (line + " " + word).length > maxChars) {
        lines.push(line);
        line = word;
      } else line = line ? `${line} ${word}` : word;
    }
    lines.push(line);
  }
  return lines.join("\n");
}

/** Mỗi dòng chữ là một lớp drawtext riêng để căn giữa từng dòng. */
function drawtextFilters(t: TextOverlay, lines: number, fileBase: string, w: number, h: number): string[] {
  const fontsize = Math.round((t.size / 100) * h);
  const lineH = Math.round(fontsize * 1.25);
  const block = lines * lineH;
  const top = t.position === "top" ? Math.round(h * 0.08) : t.position === "center" ? Math.round((h - block) / 2) : h - Math.round(h * 0.1) - block;
  const color = /^#[0-9a-fA-F]{6}$/.test(t.color) ? `0x${t.color.slice(1)}` : "white";
  return Array.from({ length: lines }, (_, i) =>
    [
      `drawtext=fontfile=/font.ttf`,
      `textfile=${fileBase}_${i}.txt`,
      `fontsize=${fontsize}`,
      `fontcolor=${color}`,
      `borderw=${Math.max(2, Math.round(fontsize * 0.08))}`,
      `bordercolor=black`,
      `x=(w-text_w)/2`,
      `y=${top + i * lineH}`,
      `enable='between(t,${t.start.toFixed(3)},${t.end.toFixed(3)})'`,
    ].join(":"),
  );
}

export interface ExportOptions {
  quality: "fast" | "normal";
  onProgress?: (p: number, label: string) => void;
}

export async function exportProject(data: ProjectData, media: Map<string, MediaItem>, opts: ExportOptions): Promise<Blob> {
  if (data.clips.length === 0) throw new Error("Chưa có đoạn video nào trên timeline.");
  const report = opts.onProgress ?? (() => {});
  report(0, "Đang tải bộ xử lý video…");
  const ff = await getFFmpeg();
  const { w, h } = outputSize(data.aspect, opts.quality);
  const preset = opts.quality === "fast" ? "ultrafast" : "veryfast";
  const crf = opts.quality === "fast" ? "28" : "23";
  const total = totalDuration(data);
  const work = total * 2;
  let done = 0;

  // 1) Chuẩn hóa từng đoạn về cùng kích thước, khung hình, âm thanh.
  const segs: string[] = [];
  for (let i = 0; i < data.clips.length; i++) {
    const c = data.clips[i];
    const m = media.get(c.mediaId);
    if (!m) throw new Error("Thiếu file gốc của một đoạn video.");
    const dur = clipDuration(c);
    report(done / work, `Đang tải file ${i + 1}/${data.clips.length}…`);
    const input = await ensureInput(ff, c.mediaId);
    const isImage = m.kind === "image";
    const withAudio = !isImage && c.volume > 0 && (await hasAudio(ff, c.mediaId));
    const fade = data.transition === "fade" && dur > 1 ? 0.4 : 0;

    const vf = [
      `scale=${w}:${h}:force_original_aspect_ratio=decrease`,
      `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black`,
      "setsar=1",
      "fps=30",
      "format=yuv420p",
      isImage ? "setpts=PTS-STARTPTS" : `setpts=(PTS-STARTPTS)/${c.speed}`,
    ];
    if (fade) vf.push(`fade=t=in:st=0:d=${fade}`, `fade=t=out:st=${(dur - fade).toFixed(3)}:d=${fade}`);

    let af: string;
    if (withAudio) {
      const parts = ["aresample=44100", "aformat=channel_layouts=stereo", "asetpts=PTS-STARTPTS", ...atempoChain(c.speed), `volume=${c.volume}`];
      if (fade) parts.push(`afade=t=in:st=0:d=${fade}`, `afade=t=out:st=${(dur - fade).toFixed(3)}:d=${fade}`);
      af = `[0:a]${parts.join(",")}[a]`;
    } else {
      af = `anullsrc=r=44100:cl=stereo,atrim=duration=${dur.toFixed(3)}[a]`;
    }

    const inputArgs = isImage
      ? ["-loop", "1", "-t", dur.toFixed(3), "-i", input]
      : ["-ss", c.in.toFixed(3), "-t", (c.out - c.in).toFixed(3), "-i", input];
    const out = `seg_${i}.mp4`;
    report(done / work, `Đang xử lý đoạn ${i + 1}/${data.clips.length}…`);
    const { code, log } = await run(
      ff,
      [
        "-hide_banner", "-y", ...inputArgs,
        "-filter_complex", `[0:v]${vf.join(",")}[v];${af}`,
        "-map", "[v]", "-map", "[a]",
        "-c:v", "libx264", "-preset", preset, "-crf", crf,
        "-c:a", "aac", "-b:a", "128k", "-ar", "44100",
        "-t", dur.toFixed(3),
        out,
      ],
      (p) => report((done + p * dur) / work, `Đang xử lý đoạn ${i + 1}/${data.clips.length}…`),
    );
    if (code !== 0) throw new Error(`Xử lý đoạn ${i + 1} thất bại: ${log.slice(-3).join(" ")}`);
    segs.push(out);
    done += dur;
  }

  // 2) Nối các đoạn.
  report(done / work, "Đang nối các đoạn…");
  await ff.writeFile("list.txt", segs.map((s) => `file '${s}'`).join("\n"));
  let r = await run(ff, ["-hide_banner", "-y", "-f", "concat", "-safe", "0", "-i", "list.txt", "-c", "copy", "joined.mp4"]);
  if (r.code !== 0) throw new Error(`Nối video thất bại: ${r.log.slice(-3).join(" ")}`);

  // 3) Thêm chữ và nhạc nền.
  const texts = data.texts.filter((t) => t.text.trim() && t.end > t.start);
  const music = data.music.filter((m) => media.has(m.mediaId) && m.volume > 0 && m.start < total);
  let final = "joined.mp4";
  const drawFilters: string[] = [];
  if (texts.length || music.length) {
    if (texts.length) {
      const font = await fetchFile("/fonts/BeVietnamPro-Bold.ttf");
      await ff.writeFile("/font.ttf", font);
      for (let i = 0; i < texts.length; i++) {
        const t = texts[i];
        const fontsize = (t.size / 100) * h;
        const maxChars = Math.max(8, Math.floor((w * 0.9) / (fontsize * 0.55)));
        const lines = wrapText(t.text, maxChars).split("\n").filter(Boolean);
        for (let j = 0; j < lines.length; j++) await ff.writeFile(`/txt_${i}_${j}.txt`, lines[j]);
        drawFilters.push(...drawtextFilters(t, lines.length, `/txt_${i}`, w, h));
      }
    }
    const args = ["-hide_banner", "-y", "-i", "joined.mp4"];
    for (const m of music) {
      args.push("-ss", m.offset.toFixed(3), "-i", await ensureInput(ff, m.mediaId));
    }
    const filters: string[] = [];
    if (texts.length) filters.push(`[0:v]${drawFilters.join(",")}[v]`);
    if (music.length) {
      const labels: string[] = ["[0:a]"];
      music.forEach((m, i) => {
        const delay = Math.round(m.start * 1000);
        filters.push(
          `[${i + 1}:a]aresample=44100,aformat=channel_layouts=stereo,adelay=${delay}|${delay},volume=${m.volume}[m${i}]`,
        );
        labels.push(`[m${i}]`);
      });
      filters.push(`${labels.join("")}amix=inputs=${labels.length}:duration=first:normalize=0[a]`);
    }
    args.push("-filter_complex", filters.join(";"));
    args.push(...(texts.length ? ["-map", "[v]", "-c:v", "libx264", "-preset", preset, "-crf", crf] : ["-map", "0:v", "-c:v", "copy"]));
    args.push(...(music.length ? ["-map", "[a]", "-c:a", "aac", "-b:a", "160k"] : ["-map", "0:a", "-c:a", "copy"]));
    args.push("-t", total.toFixed(3), "-movflags", "+faststart", "final.mp4");
    report(done / work, "Đang thêm chữ và nhạc…");
    r = await run(ff, args, (p) => report((done + p * total) / work, "Đang thêm chữ và nhạc…"));
    if (r.code !== 0) throw new Error(`Thêm chữ/nhạc thất bại: ${r.log.slice(-3).join(" ")}`);
    final = "final.mp4";
  }

  const out = (await ff.readFile(final)) as Uint8Array;
  // dọn file tạm
  for (const f of [...segs, "list.txt", "joined.mp4", "final.mp4"]) await ff.deleteFile(f).catch(() => {});
  report(1, "Xong!");
  return new Blob([out as BlobPart], { type: "video/mp4" });
}

// ---------- Dùng cho chế độ tự động dựng ----------

/** Độ to (LUFS, mỗi 0,1 giây) của một khoảng trong file gốc. Trả về [] nếu không có tiếng. */
export async function loudnessProfile(mediaId: string, from: number, duration: number): Promise<number[]> {
  const ff = await getFFmpeg();
  if (!(await hasAudio(ff, mediaId))) return [];
  const input = await ensureInput(ff, mediaId);
  const { log } = await run(ff, [
    "-hide_banner",
    "-ss", String(from),
    "-t", String(duration),
    "-i", input,
    "-vn", "-af", "ebur128", "-f", "null", "-",
  ]);
  const values: number[] = [];
  for (const line of log) {
    const m = line.match(/t:\s*[\d.]+\s+.*?M:\s*(-?[\d.]+|-inf)/);
    if (m) values.push(m[1] === "-inf" ? -120 : parseFloat(m[1]));
  }
  return values;
}

/** Nén file WAV thành M4A (AAC) cho nhẹ. */
export async function wavToM4a(wav: Uint8Array): Promise<Uint8Array> {
  const ff = await getFFmpeg();
  await ff.writeFile("music_in.wav", wav);
  const { code, log } = await run(ff, ["-hide_banner", "-y", "-i", "music_in.wav", "-c:a", "aac", "-b:a", "160k", "music_out.m4a"]);
  if (code !== 0) throw new Error(`Không nén được nhạc: ${log.slice(-2).join(" ")}`);
  const out = (await ff.readFile("music_out.m4a")) as Uint8Array;
  await ff.deleteFile("music_in.wav").catch(() => {});
  await ff.deleteFile("music_out.m4a").catch(() => {});
  return out;
}
