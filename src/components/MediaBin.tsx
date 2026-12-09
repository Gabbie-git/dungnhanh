import { useState } from "react";
import type { MediaItem } from "../../shared/types";
import { api, mediaUrl, storageInfo, uploadMedia } from "../api";
import { kindOf, probeFile } from "../media";

interface Props {
  media: MediaItem[];
  onUploaded: (m: MediaItem) => void;
  onDeleted: (id: string) => void;
  onAddToTimeline: (m: MediaItem) => void;
  onAddMusic: (m: MediaItem) => void;
}

const icon = { video: "🎞", audio: "🎵", image: "🖼" } as const;

export function MediaBin({ media, onUploaded, onDeleted, onAddToTimeline, onAddMusic }: Props) {
  const [uploads, setUploads] = useState<{ name: string; p: number }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);

  const handleFiles = async (files: FileList | File[]) => {
    setError(null);
    for (const file of Array.from(files)) {
      const kind = kindOf(file);
      if (!kind) {
        setError(`Không hỗ trợ file "${file.name}".`);
        continue;
      }
      if (storageInfo && file.size > storageInfo.maxBytes) {
        setError(`"${file.name}" lớn hơn ${Math.round(storageInfo.maxBytes / 1048576)}MB. Hãy nén hoặc cắt ngắn bớt rồi tải lại.`);
        continue;
      }
      setUploads((u) => [...u, { name: file.name, p: 0 }]);
      try {
        const meta = await probeFile(file, kind);
        const item = await uploadMedia(file, { name: file.name, kind, ...meta }, (p) =>
          setUploads((u) => u.map((x) => (x.name === file.name ? { ...x, p } : x))),
        );
        onUploaded(item);
      } catch (e) {
        setError(`${file.name}: ${(e as Error).message}`);
      } finally {
        setUploads((u) => u.filter((x) => x.name !== file.name));
      }
    }
  };

  const remove = async (m: MediaItem) => {
    if (!confirm(`Xóa "${m.name}" khỏi kho lưu trữ?`)) return;
    try {
      await api.deleteMedia(m.id);
      onDeleted(m.id);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div
      className={`panel media-bin ${drag ? "drag" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        handleFiles(e.dataTransfer.files);
      }}
    >
      <div className="panel-title">Thư viện</div>
      <label className="btn primary block">
        ⬆ Tải video, nhạc, ảnh
        <input type="file" multiple accept="video/*,audio/*,image/*" hidden onChange={(e) => e.target.files && handleFiles(e.target.files)} />
      </label>
      <p className="hint">
        Hoặc kéo thả file vào đây.{" "}
        {storageInfo
          ? `File được lưu trên ${storageInfo.kind === "github" ? "GitHub" : storageInfo.kind === "d1" ? "máy chủ" : "Cloudflare R2"} (tối đa ${Math.round(storageInfo.maxBytes / 1048576)}MB mỗi file), mở ở máy nào cũng có.`
          : "Máy chủ chưa cài nơi lưu file nên chưa tải lên được."}
      </p>
      {error && <p className="error">{error}</p>}
      {uploads.map((u) => (
        <div key={u.name} className="upload">
          <span>{u.name}</span>
          <progress value={u.p} max={1} />
        </div>
      ))}
      <ul className="media-list">
        {media.map((m) => (
          <li key={m.id}>
            <div className="thumb">
              {m.kind === "image" ? <img src={mediaUrl(m.id)} alt="" loading="lazy" /> : m.kind === "video" ? <video src={`${mediaUrl(m.id)}#t=0.5`} preload="metadata" muted /> : <span>{icon.audio}</span>}
            </div>
            <div className="media-info">
              <div className="media-name" title={m.name}>{icon[m.kind]} {m.name}</div>
              <div className="media-meta">{m.duration ? `${m.duration.toFixed(1)}s · ` : ""}{(m.size / 1048576).toFixed(1)}MB</div>
              <div className="media-actions">
                {m.kind !== "audio" && <button onClick={() => onAddToTimeline(m)}>+ Timeline</button>}
                {m.kind !== "image" && <button onClick={() => onAddMusic(m)}>+ Nhạc</button>}
                <a href={mediaUrl(m.id)} download={m.name} className="icon-btn" title="Tải về">⬇</a>
                <button className="icon-btn" title="Xóa" onClick={() => remove(m)}>🗑</button>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
