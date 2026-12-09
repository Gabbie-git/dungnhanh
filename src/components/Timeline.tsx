import { useRef } from "react";
import type { MediaItem, ProjectData } from "../../shared/types";
import { clipDuration, clipStarts, formatTime, totalDuration } from "../timeline";

export type Selection = { type: "clip" | "text" | "music"; id: string } | null;

interface Props {
  data: ProjectData;
  media: Map<string, MediaItem>;
  time: number;
  zoom: number; // px mỗi giây
  selection: Selection;
  onSeek: (t: number) => void;
  onSelect: (s: Selection) => void;
}

export function Timeline({ data, media, time, zoom, selection, onSeek, onSelect }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const total = totalDuration(data);
  const musicEnd = Math.max(0, ...data.music.map((m) => m.start + Math.max(0, (media.get(m.mediaId)?.duration ?? 0) - m.offset)));
  const width = Math.max(total, 10) * zoom + 200;
  const starts = clipStarts(data);
  const step = zoom >= 80 ? 1 : zoom >= 30 ? 5 : zoom >= 10 ? 10 : 30;

  const seekFromEvent = (e: React.MouseEvent) => {
    const el = ref.current!;
    const x = e.clientX - el.getBoundingClientRect().left + el.scrollLeft - 8;
    onSeek(Math.max(0, Math.min(total, x / zoom)));
  };

  const dragSeek = (e: React.MouseEvent) => {
    seekFromEvent(e);
    const move = (ev: MouseEvent) => seekFromEvent(ev as unknown as React.MouseEvent);
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const sel = (type: "clip" | "text" | "music", id: string) => (e: React.MouseEvent) => {
    e.stopPropagation();
    onSelect({ type, id });
  };
  const isSel = (type: string, id: string) => selection?.type === type && selection.id === id;

  return (
    <div className="timeline" ref={ref}>
      <div className="tl-inner" style={{ width }}>
        <div className="tl-ruler" onMouseDown={dragSeek}>
          {Array.from({ length: Math.ceil(Math.max(total, 10) / step) + 1 }, (_, i) => (
            <span key={i} style={{ left: 8 + i * step * zoom }}>
              {formatTime(i * step).replace(/\.0$/, "")}
            </span>
          ))}
        </div>

        <div className="tl-track" onMouseDown={(e) => { onSelect(null); seekFromEvent(e); }}>
          {data.clips.map((c, i) => (
            <div
              key={c.id}
              className={`tl-item clip ${isSel("clip", c.id) ? "selected" : ""}`}
              style={{ left: 8 + starts[i] * zoom, width: Math.max(4, clipDuration(c) * zoom - 2) }}
              onMouseDown={sel("clip", c.id)}
              title={media.get(c.mediaId)?.name}
            >
              {media.get(c.mediaId)?.kind === "image" ? "🖼 " : ""}
              {media.get(c.mediaId)?.name ?? "?"}
              {c.speed !== 1 && <b> {c.speed}x</b>}
            </div>
          ))}
        </div>

        {[false, true].map((isSub) => (
          <div key={String(isSub)} className="tl-track" onMouseDown={(e) => { onSelect(null); seekFromEvent(e); }}>
            {data.texts
              .filter((t) => t.subtitle === isSub)
              .map((t) => (
                <div
                  key={t.id}
                  className={`tl-item text ${t.subtitle ? "sub" : ""} ${isSel("text", t.id) ? "selected" : ""}`}
                  style={{ left: 8 + t.start * zoom, width: Math.max(4, (t.end - t.start) * zoom - 1) }}
                  onMouseDown={sel("text", t.id)}
                  title={t.text}
                >
                  {t.text}
                </div>
              ))}
          </div>
        ))}

        <div className="tl-track" onMouseDown={(e) => { onSelect(null); seekFromEvent(e); }}>
          {data.music.map((m) => {
            const dur = Math.max(1, (media.get(m.mediaId)?.duration ?? total) - m.offset);
            return (
              <div
                key={m.id}
                className={`tl-item music ${isSel("music", m.id) ? "selected" : ""}`}
                style={{ left: 8 + m.start * zoom, width: Math.max(4, Math.min(dur, Math.max(total, musicEnd) - m.start) * zoom) }}
                onMouseDown={sel("music", m.id)}
              >
                ♪ {media.get(m.mediaId)?.name ?? "?"}
              </div>
            );
          })}
        </div>

        <div className="tl-playhead" style={{ left: 8 + time * zoom }} />
      </div>
    </div>
  );
}
