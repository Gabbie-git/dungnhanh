import { useState } from "react";
import type { Aspect, MediaItem } from "../../shared/types";
import { mediaUrl } from "../api";
import { autoEdit, type AutoResult } from "../auto/autoEdit";
import { MOODS, type Mood } from "../auto/music";
import { uploadLocalFile } from "../media";

interface Props {
  media: MediaItem[];
  onUploaded: (m: MediaItem) => void;
  onDone: (r: AutoResult, exportNow: boolean) => void;
  onClose: () => void;
}

const LENGTHS = [
  { v: 0, label: "Tự động" },
  { v: 15, label: "15 giây" },
  { v: 30, label: "30 giây" },
  { v: 60, label: "1 phút" },
];

export function AutoEditDialog({ media, onUploaded, onDone, onClose }: Props) {
  const visuals = media.filter((m) => m.kind === "video" || m.kind === "image");
  const audios = media.filter((m) => m.kind === "audio" && !m.name.startsWith("Nhạc tự tạo"));
  const [selected, setSelected] = useState<Set<string>>(() => new Set(visuals.map((m) => m.id)));
  const [length, setLength] = useState(30);
  const [mood, setMood] = useState<Mood | "auto">("auto");
  const [musicId, setMusicId] = useState<string | null>(null);
  const [aspect, setAspect] = useState<Aspect>("9:16");
  const [title, setTitle] = useState("");
  const [exportNow, setExportNow] = useState(true);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const upload = async (files: FileList) => {
    setError(null);
    for (const f of Array.from(files)) {
      try {
        setUploading(`Đang tải lên ${f.name}…`);
        const item = await uploadLocalFile(f, (p) => setUploading(`Đang tải lên ${f.name}… ${Math.round(p * 100)}%`));
        onUploaded(item);
        if (item.kind !== "audio") setSelected((s) => new Set(s).add(item.id));
        else setMusicId(item.id);
      } catch (e) {
        setError((e as Error).message);
      }
    }
    setUploading(null);
  };

  const start = async () => {
    setError(null);
    // giữ thứ tự cũ → mới để video kể chuyện theo thời gian
    const chosen = visuals.filter((m) => selected.has(m.id)).sort((a, b) => a.created_at - b.created_at);
    try {
      setStatus("Đang chuẩn bị…");
      const r = await autoEdit({ videos: chosen, targetLength: length, mood, musicMediaId: musicId, title, aspect }, setStatus);
      onDone(r, exportNow);
    } catch (e) {
      setError((e as Error).message);
      setStatus(null);
    }
  };

  const busy = !!status || !!uploading;

  return (
    <div className="modal-backdrop">
      <div className="modal auto-modal">
        <h3>✨ Tạo video tự động</h3>
        <p className="hint">Chọn video, app sẽ tự lấy đoạn hay nhất, cắt khớp nhịp nhạc, thêm nhạc nền và tiêu đề.</p>

        <div className="auto-section">
          <div className="auto-label">1. Video và ảnh</div>
          <label className="btn block">
            ⬆ Tải thêm video, ảnh
            <input type="file" multiple accept="video/*,image/*,audio/*" hidden disabled={busy} onChange={(e) => e.target.files && upload(e.target.files)} />
          </label>
          {uploading && <p className="hint">{uploading}</p>}
          {visuals.length === 0 ? (
            <p className="hint">Chưa có video nào. Bấm nút trên để tải lên.</p>
          ) : (
            <div className="auto-grid">
              {visuals.map((m) => (
                <label key={m.id} className={`auto-item ${selected.has(m.id) ? "on" : ""}`}>
                  <input type="checkbox" checked={selected.has(m.id)} onChange={() => toggle(m.id)} disabled={busy} />
                  {m.kind === "image" ? <img src={mediaUrl(m.id)} alt="" /> : <video src={`${mediaUrl(m.id)}#t=0.5`} preload="metadata" muted />}
                  <span>{m.name}</span>
                </label>
              ))}
            </div>
          )}
        </div>

        <div className="auto-section">
          <div className="auto-label">2. Độ dài</div>
          <div className="seg">
            {LENGTHS.map((l) => (
              <button key={l.v} className={length === l.v ? "on" : ""} onClick={() => setLength(l.v)} disabled={busy}>{l.label}</button>
            ))}
          </div>
        </div>

        <div className="auto-section">
          <div className="auto-label">3. Nhạc nền</div>
          <div className="seg wrap">
            <button className={!musicId && mood === "auto" ? "on" : ""} onClick={() => { setMusicId(null); setMood("auto"); }} disabled={busy}>🎲 Tự chọn hợp video</button>
            {(Object.keys(MOODS) as Mood[]).map((k) => (
              <button key={k} className={!musicId && mood === k ? "on" : ""} onClick={() => { setMusicId(null); setMood(k); }} disabled={busy} title={MOODS[k].desc}>
                {MOODS[k].label}
              </button>
            ))}
            {audios.map((a) => (
              <button key={a.id} className={musicId === a.id ? "on" : ""} onClick={() => setMusicId(a.id)} disabled={busy}>🎵 {a.name}</button>
            ))}
          </div>
          <p className="hint">Nhạc do app tự sáng tác nên không lo bản quyền. Muốn dùng bài riêng, tải file nhạc lên ở bước 1.</p>
        </div>

        <div className="auto-section row">
          <label className="field">
            <span>4. Khổ hình</span>
            <select value={aspect} onChange={(e) => setAspect(e.target.value as Aspect)} disabled={busy}>
              <option value="9:16">Dọc 9:16 (TikTok, Reels)</option>
              <option value="16:9">Ngang 16:9 (YouTube)</option>
              <option value="1:1">Vuông 1:1</option>
            </select>
          </label>
          <label className="field">
            <span>5. Tiêu đề (không bắt buộc)</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="VD: Đà Lạt mộng mơ" disabled={busy} />
          </label>
        </div>

        <label className="check">
          <input type="checkbox" checked={exportNow} onChange={(e) => setExportNow(e.target.checked)} disabled={busy} /> Dựng xong thì xuất video MP4 luôn
        </label>

        {error && <p className="error">{error}</p>}
        {status && <p className="status">⏳ {status}</p>}

        <div className="modal-actions">
          <button className="btn" onClick={onClose} disabled={!!status}>Để sau</button>
          <button className="btn primary" onClick={start} disabled={busy || selected.size === 0}>✨ Bắt đầu dựng</button>
        </div>
      </div>
    </div>
  );
}
