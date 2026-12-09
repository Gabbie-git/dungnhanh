import type { MediaKind } from "../shared/types";

export function kindOf(file: File): MediaKind | null {
  if (file.type.startsWith("video/")) return "video";
  if (file.type.startsWith("audio/")) return "audio";
  if (file.type.startsWith("image/")) return "image";
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (["mp4", "mov", "webm", "mkv", "m4v"].includes(ext)) return "video";
  if (["mp3", "wav", "m4a", "aac", "ogg", "flac"].includes(ext)) return "audio";
  if (["jpg", "jpeg", "png", "webp", "gif"].includes(ext)) return "image";
  return null;
}

/** Đọc thời lượng và kích thước của file ngay trên trình duyệt. */
export function probeFile(file: File, kind: MediaKind): Promise<{ duration: number; width: number; height: number }> {
  const url = URL.createObjectURL(file);
  return new Promise((resolve) => {
    const done = (r: { duration: number; width: number; height: number }) => {
      URL.revokeObjectURL(url);
      resolve(r);
    };
    if (kind === "image") {
      const img = new Image();
      img.onload = () => done({ duration: 0, width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => done({ duration: 0, width: 0, height: 0 });
      img.src = url;
      return;
    }
    const el = document.createElement(kind === "audio" ? "audio" : "video");
    el.preload = "metadata";
    el.onloadedmetadata = () => {
      const v = el as HTMLVideoElement;
      done({
        duration: Number.isFinite(el.duration) ? el.duration : 0,
        width: v.videoWidth || 0,
        height: v.videoHeight || 0,
      });
    };
    el.onerror = () => done({ duration: 0, width: 0, height: 0 });
    el.src = url;
  });
}

/** Đọc thông tin rồi tải 1 file lên kho. */
export async function uploadLocalFile(file: File, onProgress?: (p: number) => void) {
  const { uploadMedia, storageInfo } = await import("./api");
  const kind = kindOf(file);
  if (!kind) throw new Error(`Không hỗ trợ file "${file.name}".`);
  if (storageInfo && file.size > storageInfo.maxBytes) {
    throw new Error(`"${file.name}" lớn hơn ${Math.round(storageInfo.maxBytes / 1048576)}MB. Hãy nén hoặc cắt ngắn bớt rồi tải lại.`);
  }
  const meta = await probeFile(file, kind);
  return uploadMedia(file, { name: file.name, kind, ...meta }, onProgress);
}
