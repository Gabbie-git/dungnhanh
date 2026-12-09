import { useEffect, useRef } from "react";
import type { MediaItem, ProjectData } from "../../shared/types";
import { mediaUrl } from "../api";
import { locate, totalDuration } from "../timeline";

interface Props {
  data: ProjectData;
  media: Map<string, MediaItem>;
  time: number;
  playing: boolean;
  onTime: (t: number) => void;
  onEnded: () => void;
}

export function Preview({ data, media, time, playing, onTime, onEnded }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRefs = useRef(new Map<string, HTMLAudioElement>());
  const total = totalDuration(data);
  const loc = data.clips.length ? locate(data, time) : null;
  const curMedia = loc ? media.get(loc.clip.mediaId) : undefined;

  // Đồng hồ phát: chạy theo thời gian thực, video/nhạc được đồng bộ theo đồng hồ này.
  const timeRef = useRef(time);
  timeRef.current = time;
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const t0 = performance.now();
    const start = timeRef.current >= total - 0.05 ? 0 : timeRef.current;
    const tick = () => {
      const t = start + (performance.now() - t0) / 1000;
      if (t >= total) {
        onTime(total);
        onEnded();
        return;
      }
      onTime(t);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, total]);

  // Đồng bộ thẻ <video> với đoạn đang phát.
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !loc || curMedia?.kind !== "video") {
      v?.pause();
      return;
    }
    const src = mediaUrl(loc.clip.mediaId);
    if (!v.src.endsWith(src)) {
      v.src = src;
      v.currentTime = loc.source;
    }
    v.playbackRate = loc.clip.speed;
    v.volume = Math.min(1, loc.clip.volume);
    v.muted = loc.clip.volume === 0;
    const drift = Math.abs(v.currentTime - loc.source);
    if (!playing) {
      v.pause();
      if (drift > 0.04) v.currentTime = loc.source;
    } else {
      if (drift > 0.35) v.currentTime = loc.source;
      if (v.paused) v.play().catch(() => {});
    }
  });

  // Đồng bộ nhạc nền.
  useEffect(() => {
    const els = audioRefs.current;
    for (const m of data.music) {
      let a = els.get(m.id);
      if (!a) {
        a = new Audio(mediaUrl(m.mediaId));
        a.preload = "auto";
        els.set(m.id, a);
      }
      const local = time - m.start + m.offset;
      const inRange = time >= m.start && (!a.duration || local < a.duration);
      a.volume = Math.min(1, m.volume);
      if (playing && inRange) {
        if (Math.abs(a.currentTime - local) > 0.35) a.currentTime = local;
        if (a.paused) a.play().catch(() => {});
      } else {
        a.pause();
      }
    }
    for (const [id, a] of els) {
      if (!data.music.some((m) => m.id === id)) {
        a.pause();
        els.delete(id);
      }
    }
  });
  useEffect(() => () => audioRefs.current.forEach((a) => a.pause()), []);

  const ratio = data.aspect === "9:16" ? "9 / 16" : data.aspect === "16:9" ? "16 / 9" : "1 / 1";
  const texts = data.texts.filter((t) => time >= t.start && time < t.end);

  return (
    <div className="preview-wrap">
      <div className="stage" style={{ aspectRatio: ratio }}>
        <video ref={videoRef} playsInline style={{ display: curMedia?.kind === "video" ? "block" : "none" }} />
        {curMedia?.kind === "image" && <img src={mediaUrl(curMedia.id)} alt="" />}
        {!loc && <div className="stage-empty">Thêm video vào timeline để bắt đầu</div>}
        {texts.map((t) => (
          <div
            key={t.id}
            className={`overlay-text pos-${t.position}`}
            style={{ color: t.color, fontSize: `${t.size}cqh` }}
          >
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
