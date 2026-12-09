import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MediaItem, Project, ProjectData } from "../../shared/types";
import { emptyProjectData } from "../../shared/types";
import { api, uploadMedia } from "../api";
import { useAgent } from "../agent/useAgent";
import { autoSubtitles, removeSilence, type ToolContext } from "../agent/tools";
import { exportProject, outputSize } from "../ffmpeg";
import { clampProject, clipDuration, clipStarts, deleteRange, formatTime, splitAt, totalDuration, uid } from "../timeline";
import { AgentChat } from "./AgentChat";
import { AutoEditDialog } from "./AutoEditDialog";
import type { AutoResult } from "../auto/autoEdit";
import { Inspector } from "./Inspector";
import { MediaBin } from "./MediaBin";
import { Preview } from "./Preview";
import { Timeline, type Selection } from "./Timeline";

interface Props {
  projectId: string;
  onBack: () => void;
  autoOpen?: boolean;
}

interface ExportState {
  progress: number;
  label: string;
  url?: string;
  error?: string;
  fileName?: string;
}

export function Editor({ projectId, onBack, autoOpen }: Props) {
  const [showAuto, setShowAuto] = useState(!!autoOpen);
  const [pendingExport, setPendingExport] = useState(false);
  const [project, setProject] = useState<Project | null>(null);
  const [mediaList, setMediaList] = useState<MediaItem[]>([]);
  const [data, setDataState] = useState<ProjectData>(emptyProjectData());
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [selection, setSelection] = useState<Selection>(null);
  const [zoom, setZoom] = useState(40);
  const [status, setStatus] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "dirty" | "error">("saved");
  const [exp, setExp] = useState<ExportState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const media = useMemo(() => new Map(mediaList.map((m) => [m.id, m])), [mediaList]);
  const dataRef = useRef(data);
  const undo = useRef<ProjectData[]>([]);
  const redo = useRef<ProjectData[]>([]);

  // ---------- tải dự án ----------
  useEffect(() => {
    Promise.all([api.getProject(projectId), api.listMedia()])
      .then(([p, m]) => {
        setProject(p.project);
        const d = { ...emptyProjectData(), ...p.project.data };
        dataRef.current = d;
        setDataState(d);
        setMediaList(m.media);
      })
      .catch((e) => setLoadError((e as Error).message));
  }, [projectId]);

  const setData = useCallback((d: ProjectData, record = true) => {
    if (record) {
      undo.current.push(dataRef.current);
      if (undo.current.length > 100) undo.current.shift();
      redo.current = [];
    }
    dataRef.current = d;
    setDataState(d);
    setSaveState("dirty");
  }, []);

  const doUndo = () => {
    const prev = undo.current.pop();
    if (!prev) return;
    redo.current.push(dataRef.current);
    setData(prev, false);
  };
  const doRedo = () => {
    const next = redo.current.pop();
    if (!next) return;
    undo.current.push(dataRef.current);
    setData(next, false);
  };

  // ---------- tự động lưu ----------
  useEffect(() => {
    if (saveState !== "dirty" || !project) return;
    const t = setTimeout(async () => {
      setSaveState("saving");
      try {
        await api.saveProject(project.id, { data: dataRef.current });
        setSaveState((s) => (s === "saving" ? "saved" : s));
      } catch {
        setSaveState("error");
      }
    }, 1200);
    return () => clearTimeout(t);
  }, [data, saveState, project]);

  const total = totalDuration(data);
  useEffect(() => {
    if (time > total) setTime(total);
  }, [total, time]);

  // ---------- xuất video ----------
  const exportVideo = useCallback(
    async (quality: "fast" | "normal"): Promise<string> => {
      setPlaying(false);
      setExp({ progress: 0, label: "Đang chuẩn bị…" });
      try {
        const blob = await exportProject(dataRef.current, media, {
          quality,
          onProgress: (p, label) => setExp((e) => (e ? { ...e, progress: p, label } : e)),
        });
        const name = `${(project?.name ?? "video").replace(/[\\/:*?"<>|]/g, "")}.mp4`;
        const url = URL.createObjectURL(blob);
        setExp({ progress: 1, label: "Đang lưu lên đám mây…", url, fileName: name });
        const { w, h } = outputSize(dataRef.current.aspect, quality);
        try {
          const item = await uploadMedia(blob, { name, kind: "video", duration: totalDuration(dataRef.current), width: w, height: h });
          setMediaList((l) => [item, ...l]);
          setExp({ progress: 1, label: "Đã xuất xong và lưu vào thư viện.", url, fileName: name });
        } catch (e) {
          setExp({ progress: 1, label: `Đã xuất xong (chưa lưu lên đám mây được: ${(e as Error).message}).`, url, fileName: name });
        }
        return `Đã xuất video ${w}x${h} (${(blob.size / 1048576).toFixed(1)}MB). Người dùng có thể bấm nút Tải về.`;
      } catch (e) {
        setExp({ progress: 0, label: "", error: (e as Error).message });
        throw e;
      }
    },
    [media, project],
  );

  // ---------- tự động dựng ----------
  const onAutoDone = (r: AutoResult, exportNow: boolean) => {
    setMediaList((l) => [...r.newMedia, ...l.filter((m) => !r.newMedia.some((n) => n.id === m.id))]);
    setData(r.data);
    setSelection(null);
    setTime(0);
    setShowAuto(false);
    setStatus(r.summary);
    setTimeout(() => setStatus((s) => (s === r.summary ? null : s)), 6000);
    if (exportNow) setPendingExport(true);
  };
  useEffect(() => {
    if (!pendingExport) return;
    // đợi tới khi file nhạc mới đã có trong danh sách
    if (!dataRef.current.music.every((m) => media.has(m.mediaId))) return;
    setPendingExport(false);
    exportVideo("normal").catch(() => {});
  }, [pendingExport, media, exportVideo]);

  // ---------- trợ lý AI ----------
  const ctxRef = useRef<ToolContext>(null as unknown as ToolContext);
  ctxRef.current = {
    getData: () => dataRef.current,
    setData: (d) => setData(d),
    media,
    setStatus,
    exportVideo,
  };
  const agent = useAgent(ctxRef);

  // ---------- thao tác tay ----------
  const addClip = (m: MediaItem) =>
    setData({ ...dataRef.current, clips: [...dataRef.current.clips, { id: uid(), mediaId: m.id, in: 0, out: m.kind === "image" ? 3 : m.duration, speed: 1, volume: 1 }] });
  const addMusic = (m: MediaItem) =>
    setData({ ...dataRef.current, music: [...dataRef.current.music, { id: uid(), mediaId: m.id, start: 0, offset: 0, volume: 0.5 }] });
  const addText = () => {
    const t = { id: uid(), text: "Nhập chữ ở đây", start: time, end: Math.min(total || time + 3, time + 3), position: "center" as const, size: 7, color: "#ffffff", subtitle: false };
    setData({ ...dataRef.current, texts: [...dataRef.current.texts, t] });
    setSelection({ type: "text", id: t.id });
  };
  const deleteSelected = () => {
    if (!selection) return;
    const d = dataRef.current;
    if (selection.type === "clip") {
      const i = d.clips.findIndex((c) => c.id === selection.id);
      if (i >= 0) {
        const st = clipStarts(d)[i];
        setData(clampProject(deleteRange(d, st, st + clipDuration(d.clips[i]))));
      }
    } else if (selection.type === "text") setData({ ...d, texts: d.texts.filter((t) => t.id !== selection.id) });
    else setData({ ...d, music: d.music.filter((m) => m.id !== selection.id) });
    setSelection(null);
  };
  const runBusy = async (fn: () => Promise<string>) => {
    if (status) return;
    try {
      const msg = await fn();
      setStatus(msg);
      setTimeout(() => setStatus(null), 4000);
    } catch (e) {
      setStatus(`Lỗi: ${(e as Error).message}`);
      setTimeout(() => setStatus(null), 6000);
    }
  };

  // phím tắt
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space") {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if ((e.key === "Delete" || e.key === "Backspace") && selection) deleteSelected();
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) doRedo();
        else doUndo();
      } else if (e.key.toLowerCase() === "s" && !e.ctrlKey && !e.metaKey) setData(splitAt(dataRef.current, time));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (loadError) return <div className="center-page"><p className="error">{loadError}</p><button className="btn" onClick={onBack}>Quay lại</button></div>;
  if (!project) return <div className="center-page">Đang mở dự án…</div>;

  return (
    <div className="editor">
      <header className="topbar">
        <button className="btn ghost" onClick={onBack}>← Dự án</button>
        <input
          className="project-name"
          defaultValue={project.name}
          onBlur={(e) => {
            const name = e.target.value.trim() || "Dự án";
            setProject({ ...project, name });
            api.saveProject(project.id, { name }).catch(() => {});
          }}
        />
        <span className={`save-state ${saveState}`}>
          {saveState === "saved" ? "✓ Đã lưu" : saveState === "saving" ? "Đang lưu…" : saveState === "error" ? "⚠ Chưa lưu được" : "•"}
        </span>
        <div className="spacer" />
        <button className="btn magic" onClick={() => setShowAuto(true)}>✨ Tự động dựng</button>
        <button className="btn" onClick={() => runBusy(() => removeSilence(ctxRef.current, -35, 0.6))} disabled={!!status || !data.clips.length}>✂ Cắt im lặng</button>
        <button className="btn" onClick={() => runBusy(() => autoSubtitles(ctxRef.current, "bottom"))} disabled={!!status || !data.clips.length}>💬 Phụ đề tự động</button>
        <button className="btn primary" onClick={() => runBusy(() => exportVideo("normal"))} disabled={!!exp && !exp.url && !exp.error || !data.clips.length}>⬇ Xuất video</button>
      </header>

      <div className="workspace">
        <MediaBin
          media={mediaList}
          onUploaded={(m) => setMediaList((l) => [m, ...l])}
          onDeleted={(id) => setMediaList((l) => l.filter((m) => m.id !== id))}
          onAddToTimeline={addClip}
          onAddMusic={addMusic}
        />

        <div className="center">
          <Preview data={data} media={media} time={time} playing={playing} onTime={setTime} onEnded={() => setPlaying(false)} />
          <div className="transport">
            <button className="btn round" onClick={() => setPlaying((p) => !p)} disabled={!data.clips.length}>{playing ? "❚❚" : "▶"}</button>
            <span className="timecode">{formatTime(time)} / {formatTime(total)}</span>
            {status && !agent.busy && <span className="status">{status}</span>}
          </div>
          <Inspector data={data} media={media} selection={selection} onChange={(d) => setData(d)} />
        </div>

        <AgentChat chat={agent.chat} busy={agent.busy} status={status} onSend={agent.send} onReset={agent.reset} />
      </div>

      <div className="timeline-bar">
        <div className="tl-tools">
          <button onClick={doUndo} title="Hoàn tác (Ctrl+Z)">↶</button>
          <button onClick={doRedo} title="Làm lại (Ctrl+Shift+Z)">↷</button>
          <button onClick={() => setData(splitAt(dataRef.current, time))} title="Cắt tại vị trí đang đứng (phím S)">✂ Cắt</button>
          <button onClick={addText}>T Thêm chữ</button>
          <button onClick={deleteSelected} disabled={!selection}>🗑 Xóa</button>
          <div className="spacer" />
          <span>Thu phóng</span>
          <input type="range" min={5} max={150} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} />
        </div>
        <Timeline data={data} media={media} time={time} zoom={zoom} selection={selection} onSeek={(t) => { setPlaying(false); setTime(t); }} onSelect={setSelection} />
      </div>

      {showAuto && (
        <AutoEditDialog
          media={mediaList}
          onUploaded={(m) => setMediaList((l) => [m, ...l])}
          onDone={onAutoDone}
          onClose={() => setShowAuto(false)}
        />
      )}

      {exp && (
        <div className="modal-backdrop">
          <div className="modal">
            <h3>Xuất video</h3>
            {exp.error ? (
              <p className="error">{exp.error}</p>
            ) : (
              <>
                <progress value={exp.progress} max={1} />
                <p>{exp.label} {!exp.url && `${Math.round(exp.progress * 100)}%`}</p>
                {!exp.url && <p className="hint">Video được xử lý ngay trên máy bạn, đừng đóng tab nhé. Lần đầu cần tải bộ xử lý (~30MB).</p>}
              </>
            )}
            <div className="modal-actions">
              {exp.url && <a className="btn primary" href={exp.url} download={exp.fileName}>⬇ Tải về máy</a>}
              {(exp.url || exp.error) && <button className="btn" onClick={() => setExp(null)}>Đóng</button>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
