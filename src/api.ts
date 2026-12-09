import type { MediaItem, MediaKind, Project, ProjectData, ProjectSummary, User } from "../shared/types";

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api/${path}`, {
    credentials: "same-origin",
    ...init,
    headers: init.body && typeof init.body === "string" ? { "content-type": "application/json", ...init.headers } : init.headers,
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(data.error || `Lỗi ${res.status}`);
  return data as T;
}

const post = (body: unknown, method = "POST"): RequestInit => ({ method, body: JSON.stringify(body) });

export type StorageInfo = { kind: "r2" | "github" | "d1"; maxBytes: number } | null;
export interface MeResponse {
  user: User | null;
  owner?: boolean;
  firstUser?: boolean;
  inviteCode?: string;
  githubRepo?: string;
  storage: StorageInfo;
  ai?: boolean;
}
/** Thông tin nơi lưu file, lấy từ máy chủ khi mở trang. */
export let storageInfo: StorageInfo = null;
/** Máy chủ đã có khóa Claude chưa. */
export let aiEnabled = true;

export const api = {
  me: async () => {
    const r = await call<MeResponse>("auth/me");
    storageInfo = r.storage;
    aiEnabled = r.ai !== false;
    return r;
  },
  login: (email: string, password: string) => call<{ user: User }>("auth/login", post({ email, password })),
  register: (b: { email: string; name: string; password: string; invite: string }) =>
    call<{ user: User }>("auth/register", post(b)),
  logout: () => call("auth/logout", { method: "POST" }),
  saveSettings: (b: { github_token?: string; github_repo?: string; new_invite?: boolean }) =>
    call<{ ok: true }>("settings", post(b, "PUT")),

  listProjects: () => call<{ projects: ProjectSummary[] }>("projects"),
  createProject: (name: string, data: ProjectData) => call<{ project: Project }>("projects", post({ name, data })),
  getProject: (id: string) => call<{ project: Project }>(`projects/${id}`),
  saveProject: (id: string, b: { name?: string; data?: ProjectData }) =>
    call<{ ok: true; updated_at: number }>(`projects/${id}`, post(b, "PUT")),
  deleteProject: (id: string) => call(`projects/${id}`, { method: "DELETE" }),

  listMedia: () => call<{ media: MediaItem[] }>("media"),
  deleteMedia: (id: string) => call(`media/${id}`, { method: "DELETE" }),

  agent: (messages: unknown[]) =>
    call<{ content: AgentBlock[]; stop_reason: string | null }>("agent", post({ messages })),

  transcribe: async (audio: Uint8Array) => {
    const res = await fetch("/api/transcribe?lang=vi", { method: "POST", body: audio as BodyInit });
    const data = (await res.json()) as { error?: string; segments?: { start: number; end: number; text: string }[] };
    if (!res.ok) throw new Error(data.error || `Lỗi ${res.status}`);
    return data.segments ?? [];
  },
};

export type AgentBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: string; [k: string]: unknown };

export const mediaUrl = (id: string) => `/api/media/${id}`;

/** Tải file lên đám mây, có báo tiến độ (0..1). */
export function uploadMedia(
  file: Blob,
  meta: { name: string; kind: MediaKind; duration: number; width: number; height: number },
  onProgress?: (p: number) => void,
): Promise<MediaItem> {
  return new Promise((resolve, reject) => {
    const q = new URLSearchParams({
      name: meta.name,
      kind: meta.kind,
      duration: String(meta.duration),
      width: String(meta.width),
      height: String(meta.height),
    });
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/media?${q}`);
    xhr.setRequestHeader("content-type", file.type || "application/octet-stream");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300) resolve(data.media);
        else reject(new Error(data.error || `Lỗi ${xhr.status}`));
      } catch {
        reject(new Error(`Lỗi ${xhr.status}`));
      }
    };
    xhr.onerror = () => reject(new Error("Mất kết nối khi tải lên."));
    xhr.send(file);
  });
}
