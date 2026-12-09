import type { MediaItem, ProjectData, TextPosition } from "../../shared/types";
import type { Selection } from "./Timeline";

interface Props {
  data: ProjectData;
  media: Map<string, MediaItem>;
  selection: Selection;
  onChange: (d: ProjectData) => void;
}

const Num = ({ label, value, onChange, step = 0.1, min, max }: { label: string; value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number }) => (
  <label className="field">
    <span>{label}</span>
    <input type="number" value={Number(value.toFixed(2))} step={step} min={min} max={max} onChange={(e) => onChange(Number(e.target.value))} />
  </label>
);

const Range = ({ label, value, onChange, min, max, step }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number; step: number }) => (
  <label className="field">
    <span>{label}: {value}</span>
    <input type="range" value={value} min={min} max={max} step={step} onChange={(e) => onChange(Number(e.target.value))} />
  </label>
);

export function Inspector({ data, media, selection, onChange }: Props) {
  if (selection?.type === "clip") {
    const c = data.clips.find((x) => x.id === selection.id);
    if (!c) return null;
    const m = media.get(c.mediaId);
    const set = (p: Partial<typeof c>) => onChange({ ...data, clips: data.clips.map((x) => (x.id === c.id ? { ...x, ...p } : x)) });
    const max = m?.kind === "image" ? 600 : m?.duration ?? c.out;
    return (
      <div className="inspector">
        <div className="panel-title">Đoạn video: {m?.name}</div>
        <div className="row">
          <Num label={m?.kind === "image" ? "Bắt đầu" : "Từ giây (gốc)"} value={c.in} min={0} max={c.out - 0.1} onChange={(v) => set({ in: Math.max(0, Math.min(v, c.out - 0.1)) })} />
          <Num label={m?.kind === "image" ? "Thời lượng" : "Đến giây (gốc)"} value={c.out} min={c.in + 0.1} max={max} onChange={(v) => set({ out: Math.min(max, Math.max(v, c.in + 0.1)) })} />
        </div>
        <Range label="Tốc độ" value={c.speed} min={0.25} max={4} step={0.25} onChange={(v) => set({ speed: v })} />
        {m?.kind === "video" && <Range label="Âm lượng gốc" value={c.volume} min={0} max={2} step={0.1} onChange={(v) => set({ volume: v })} />}
      </div>
    );
  }
  if (selection?.type === "text") {
    const t = data.texts.find((x) => x.id === selection.id);
    if (!t) return null;
    const set = (p: Partial<typeof t>) => onChange({ ...data, texts: data.texts.map((x) => (x.id === t.id ? { ...x, ...p } : x)) });
    return (
      <div className="inspector">
        <div className="panel-title">{t.subtitle ? "Phụ đề" : "Chữ"}</div>
        <textarea value={t.text} rows={2} onChange={(e) => set({ text: e.target.value })} />
        <div className="row">
          <Num label="Bắt đầu (s)" value={t.start} min={0} onChange={(v) => set({ start: v })} />
          <Num label="Kết thúc (s)" value={t.end} min={0} onChange={(v) => set({ end: v })} />
        </div>
        <div className="row">
          <label className="field">
            <span>Vị trí</span>
            <select value={t.position} onChange={(e) => set({ position: e.target.value as TextPosition })}>
              <option value="top">Trên</option>
              <option value="center">Giữa</option>
              <option value="bottom">Dưới</option>
            </select>
          </label>
          <label className="field">
            <span>Màu</span>
            <input type="color" value={t.color} onChange={(e) => set({ color: e.target.value })} />
          </label>
        </div>
        <Range label="Cỡ chữ" value={t.size} min={2} max={20} step={0.5} onChange={(v) => set({ size: v })} />
      </div>
    );
  }
  if (selection?.type === "music") {
    const mu = data.music.find((x) => x.id === selection.id);
    if (!mu) return null;
    const set = (p: Partial<typeof mu>) => onChange({ ...data, music: data.music.map((x) => (x.id === mu.id ? { ...x, ...p } : x)) });
    return (
      <div className="inspector">
        <div className="panel-title">Nhạc nền: {media.get(mu.mediaId)?.name}</div>
        <div className="row">
          <Num label="Bắt đầu ở giây" value={mu.start} min={0} onChange={(v) => set({ start: Math.max(0, v) })} />
          <Num label="Bỏ qua đầu bài (s)" value={mu.offset} min={0} onChange={(v) => set({ offset: Math.max(0, v) })} />
        </div>
        <Range label="Âm lượng" value={mu.volume} min={0} max={2} step={0.05} onChange={(v) => set({ volume: v })} />
      </div>
    );
  }
  return (
    <div className="inspector">
      <div className="panel-title">Cài đặt video</div>
      <div className="row">
        <label className="field">
          <span>Khổ hình</span>
          <select value={data.aspect} onChange={(e) => onChange({ ...data, aspect: e.target.value as ProjectData["aspect"] })}>
            <option value="9:16">Dọc 9:16 (TikTok, Reels)</option>
            <option value="16:9">Ngang 16:9 (YouTube)</option>
            <option value="1:1">Vuông 1:1</option>
          </select>
        </label>
        <label className="field">
          <span>Chuyển cảnh</span>
          <select value={data.transition} onChange={(e) => onChange({ ...data, transition: e.target.value as ProjectData["transition"] })}>
            <option value="none">Cắt thẳng</option>
            <option value="fade">Mờ dần</option>
          </select>
        </label>
      </div>
      <p className="hint">Bấm vào một đoạn trên timeline để chỉnh chi tiết.</p>
    </div>
  );
}
