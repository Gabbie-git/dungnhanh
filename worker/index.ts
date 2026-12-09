// Máy chủ API chạy trên Cloudflare Workers.
// - /api/auth/*      đăng ký (cần mã mời), đăng nhập, đăng xuất
// - /api/projects/*  lưu dự án vào D1
// - /api/media/*     tải lên / phát / xóa video, nhạc, ảnh trong R2
// - /api/agent       chuyển yêu cầu của trợ lý AI tới Claude
// - /api/transcribe  nhận giọng nói tiếng Việt bằng Whisper (Workers AI)
// Mọi đường dẫn khác được phục vụ bởi giao diện React đã build trong ./dist.

import Anthropic from "@anthropic-ai/sdk";
import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { AGENT_SYSTEM_PROMPT, AGENT_TOOLS } from "../shared/agentTools";

export interface Env {
  DB: D1Database;
  MEDIA: R2Bucket;
  AI: Ai;
  ASSETS: Fetcher;
  ANTHROPIC_API_KEY: string;
  INVITE_CODE?: string;
  CLAUDE_MODEL?: string;
}

interface SessionUser {
  id: string;
  email: string;
  name: string;
}

const SESSION_DAYS = 30;
const NON_STRICT_TOOLS = new Set(["split_at", "delete_clip", "delete_text", "remove_music", "set_transition"]);
const MAX_UPLOAD_BYTES = 95 * 1024 * 1024; // gói miễn phí của Workers giới hạn body ~100MB

// Tự tạo bảng trong D1 ở lần chạy đầu (giống schema.sql), nên không cần chạy lệnh khởi tạo riêng.
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS users ( id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, password_hash TEXT NOT NULL, salt TEXT NOT NULL, created_at INTEGER NOT NULL )",
  "CREATE TABLE IF NOT EXISTS sessions ( token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL )",
  "CREATE TABLE IF NOT EXISTS projects ( id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, data TEXT NOT NULL, updated_at INTEGER NOT NULL )",
  "CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id, updated_at DESC)",
  "CREATE TABLE IF NOT EXISTS media ( id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, kind TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, duration REAL NOT NULL DEFAULT 0, width INTEGER NOT NULL DEFAULT 0, height INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL )",
  "CREATE INDEX IF NOT EXISTS idx_media_user ON media(user_id, created_at DESC)",
];
let schemaReady: Promise<unknown> | null = null;
function ensureSchema(env: Env) {
  schemaReady ??= env.DB.batch(SCHEMA.map((q) => env.DB.prepare(q))).catch((e) => {
    schemaReady = null;
    throw e;
  });
  return schemaReady;
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const json = (data: unknown, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });

const newId = () => crypto.randomUUID().replace(/-/g, "").slice(0, 20);

// ---------- Mật khẩu & phiên đăng nhập ----------

const toHex = (buf: ArrayBuffer | Uint8Array) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function hashPassword(password: string, saltHex: string): Promise<string> {
  const salt = new Uint8Array(saltHex.match(/.{2}/g)!.map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 100_000 }, key, 256);
  return toHex(bits);
}

function timingSafeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function sessionCookie(token: string, maxAge: number, request: Request) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `dn_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

async function createSession(env: Env, userId: string) {
  const token = toHex(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.prepare("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(token, userId, Date.now() + SESSION_DAYS * 86400_000)
    .run();
  return token;
}

function getCookie(request: Request, name: string) {
  const cookie = request.headers.get("cookie") ?? "";
  const m = cookie.match(new RegExp(`(?:^|; )${name}=([^;]+)`));
  return m ? m[1] : null;
}

async function getUser(request: Request, env: Env): Promise<SessionUser | null> {
  const token = getCookie(request, "dn_session");
  if (!token) return null;
  return env.DB.prepare(
    "SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ?",
  )
    .bind(token, Date.now())
    .first<SessionUser>();
}

async function requireUser(request: Request, env: Env) {
  const user = await getUser(request, env);
  if (!user) throw new HttpError(401, "Bạn cần đăng nhập.");
  return user;
}

async function readJson<T>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    throw new HttpError(400, "Dữ liệu gửi lên không hợp lệ.");
  }
}

// ---------- Xử lý các API ----------

async function handleAuth(request: Request, env: Env, action: string) {
  if (action === "me" && request.method === "GET") {
    return json({ user: await getUser(request, env) });
  }
  if (action === "logout" && request.method === "POST") {
    const token = getCookie(request, "dn_session");
    if (token) await env.DB.prepare("DELETE FROM sessions WHERE token = ?").bind(token).run();
    return json({ ok: true }, 200, { "set-cookie": sessionCookie("", 0, request) });
  }
  if (action === "register" && request.method === "POST") {
    const body = await readJson<{ email?: string; name?: string; password?: string; invite?: string }>(request);
    const email = (body.email ?? "").trim().toLowerCase();
    const name = (body.name ?? "").trim() || email.split("@")[0];
    const password = body.password ?? "";
    if (!env.INVITE_CODE) throw new HttpError(500, "Máy chủ chưa đặt INVITE_CODE.");
    if (!timingSafeEqual(body.invite ?? "", env.INVITE_CODE)) throw new HttpError(403, "Mã mời không đúng.");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, "Email không hợp lệ.");
    if (password.length < 6) throw new HttpError(400, "Mật khẩu cần ít nhất 6 ký tự.");
    const exists = await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
    if (exists) throw new HttpError(409, "Email này đã có tài khoản.");
    const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
    const id = newId();
    await env.DB.prepare("INSERT INTO users (id, email, name, password_hash, salt, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(id, email, name, await hashPassword(password, salt), salt, Date.now())
      .run();
    const token = await createSession(env, id);
    return json({ user: { id, email, name } }, 200, {
      "set-cookie": sessionCookie(token, SESSION_DAYS * 86400, request),
    });
  }
  if (action === "login" && request.method === "POST") {
    const body = await readJson<{ email?: string; password?: string }>(request);
    const email = (body.email ?? "").trim().toLowerCase();
    const row = await env.DB.prepare("SELECT id, email, name, password_hash, salt FROM users WHERE email = ?")
      .bind(email)
      .first<SessionUser & { password_hash: string; salt: string }>();
    if (!row || !timingSafeEqual(await hashPassword(body.password ?? "", row.salt), row.password_hash)) {
      throw new HttpError(401, "Sai email hoặc mật khẩu.");
    }
    const token = await createSession(env, row.id);
    return json({ user: { id: row.id, email: row.email, name: row.name } }, 200, {
      "set-cookie": sessionCookie(token, SESSION_DAYS * 86400, request),
    });
  }
  throw new HttpError(404, "Không tìm thấy.");
}

async function handleProjects(request: Request, env: Env, user: SessionUser, id?: string) {
  if (!id) {
    if (request.method === "GET") {
      const { results } = await env.DB.prepare(
        "SELECT id, name, updated_at FROM projects WHERE user_id = ? ORDER BY updated_at DESC",
      )
        .bind(user.id)
        .all();
      return json({ projects: results });
    }
    if (request.method === "POST") {
      const body = await readJson<{ name?: string; data?: unknown }>(request);
      const pid = newId();
      const now = Date.now();
      const name = (body.name ?? "").trim() || "Dự án mới";
      await env.DB.prepare("INSERT INTO projects (id, user_id, name, data, updated_at) VALUES (?, ?, ?, ?, ?)")
        .bind(pid, user.id, name, JSON.stringify(body.data ?? {}), now)
        .run();
      return json({ project: { id: pid, name, data: body.data ?? {}, updated_at: now } });
    }
  } else {
    if (request.method === "GET") {
      const row = await env.DB.prepare("SELECT id, name, data, updated_at FROM projects WHERE id = ? AND user_id = ?")
        .bind(id, user.id)
        .first<{ id: string; name: string; data: string; updated_at: number }>();
      if (!row) throw new HttpError(404, "Không tìm thấy dự án.");
      return json({ project: { ...row, data: JSON.parse(row.data) } });
    }
    if (request.method === "PUT") {
      const body = await readJson<{ name?: string; data?: unknown }>(request);
      const now = Date.now();
      const res = await env.DB.prepare(
        "UPDATE projects SET name = COALESCE(?, name), data = COALESCE(?, data), updated_at = ? WHERE id = ? AND user_id = ?",
      )
        .bind(body.name ?? null, body.data ? JSON.stringify(body.data) : null, now, id, user.id)
        .run();
      if (!res.meta.changes) throw new HttpError(404, "Không tìm thấy dự án.");
      return json({ ok: true, updated_at: now });
    }
    if (request.method === "DELETE") {
      await env.DB.prepare("DELETE FROM projects WHERE id = ? AND user_id = ?").bind(id, user.id).run();
      return json({ ok: true });
    }
  }
  throw new HttpError(405, "Phương thức không hỗ trợ.");
}

async function handleMedia(request: Request, env: Env, user: SessionUser, id?: string) {
  if (!id) {
    if (request.method === "GET") {
      const { results } = await env.DB.prepare(
        "SELECT id, name, kind, mime, size, duration, width, height, created_at FROM media WHERE user_id = ? ORDER BY created_at DESC",
      )
        .bind(user.id)
        .all();
      return json({ media: results });
    }
    if (request.method === "POST") {
      // Tải file lên: body là nội dung file, thông tin kèm theo trong query string.
      const url = new URL(request.url);
      const kind = url.searchParams.get("kind") ?? "";
      if (!["video", "audio", "image"].includes(kind)) throw new HttpError(400, "Loại file không hỗ trợ.");
      const size = Number(request.headers.get("content-length") ?? 0);
      if (size > MAX_UPLOAD_BYTES) throw new HttpError(413, "File quá lớn (tối đa ~95MB mỗi file).");
      if (!request.body) throw new HttpError(400, "Thiếu nội dung file.");
      const mid = newId();
      const mime = request.headers.get("content-type") || "application/octet-stream";
      const obj = await env.MEDIA.put(`${user.id}/${mid}`, request.body, { httpMetadata: { contentType: mime } });
      const item = {
        id: mid,
        name: (url.searchParams.get("name") ?? "file").slice(0, 200),
        kind,
        mime,
        size: obj.size,
        duration: Number(url.searchParams.get("duration") ?? 0) || 0,
        width: Number(url.searchParams.get("width") ?? 0) || 0,
        height: Number(url.searchParams.get("height") ?? 0) || 0,
        created_at: Date.now(),
      };
      await env.DB.prepare(
        "INSERT INTO media (id, user_id, name, kind, mime, size, duration, width, height, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
        .bind(item.id, user.id, item.name, item.kind, item.mime, item.size, item.duration, item.width, item.height, item.created_at)
        .run();
      return json({ media: item });
    }
  } else {
    const row = await env.DB.prepare("SELECT id, mime FROM media WHERE id = ? AND user_id = ?")
      .bind(id, user.id)
      .first<{ id: string; mime: string }>();
    if (!row) throw new HttpError(404, "Không tìm thấy file.");
    const key = `${user.id}/${id}`;
    if (request.method === "GET") {
      // Hỗ trợ Range để trình duyệt tua video được.
      const obj = await env.MEDIA.get(key, { range: request.headers });
      if (!obj) throw new HttpError(404, "Không tìm thấy file.");
      const headers = new Headers();
      obj.writeHttpMetadata(headers);
      headers.set("etag", obj.httpEtag);
      headers.set("accept-ranges", "bytes");
      headers.set("cache-control", "private, max-age=86400");
      let status = 200;
      const r = obj.range as { offset?: number; length?: number; suffix?: number } | undefined;
      if (r && request.headers.has("range")) {
        let start: number;
        let len: number;
        if (r.suffix !== undefined) {
          len = Math.min(r.suffix, obj.size);
          start = obj.size - len;
        } else {
          start = r.offset ?? 0;
          len = r.length ?? obj.size - start;
        }
        headers.set("content-range", `bytes ${start}-${start + len - 1}/${obj.size}`);
        headers.set("content-length", String(len));
        status = 206;
      } else {
        headers.set("content-length", String(obj.size));
      }
      return new Response(obj.body, { status, headers });
    }
    if (request.method === "DELETE") {
      await env.MEDIA.delete(key);
      await env.DB.prepare("DELETE FROM media WHERE id = ? AND user_id = ?").bind(id, user.id).run();
      return json({ ok: true });
    }
  }
  throw new HttpError(405, "Phương thức không hỗ trợ.");
}

async function handleAgent(request: Request, env: Env) {
  if (request.method !== "POST") throw new HttpError(405, "Phương thức không hỗ trợ.");
  if (!env.ANTHROPIC_API_KEY) throw new HttpError(500, "Máy chủ chưa đặt ANTHROPIC_API_KEY.");
  const body = await readJson<{ messages?: BetaMessageParam[] }>(request);
  const messages = body.messages;
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > 200) {
    throw new HttpError(400, "Cuộc trò chuyện không hợp lệ.");
  }

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  try {
    const response = await client.beta.messages.create({
      model: env.CLAUDE_MODEL || "claude-opus-5-5",
      max_tokens: 16000,
      system: [{ type: "text", text: AGENT_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
      // API cho tối đa 20 công cụ "strict"; các lệnh đơn giản không cần (trình duyệt vẫn tự kiểm tra đầu vào).
      tools: AGENT_TOOLS.map((t) => ({ ...t, strict: !NON_STRICT_TOOLS.has(t.name) })) as never,
      // Lệnh chỉnh video là việc đơn giản: mức "low" cho nhanh và rẻ.
      output_config: { effort: "low" },
      // Nếu bộ lọc an toàn từ chối nhầm, API tự chạy lại bằng mô hình dự phòng.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      messages,
    });
    // Trả nguyên khối nội dung để trình duyệt gửi lại đúng như cũ ở lượt sau.
    return json({ content: response.content, stop_reason: response.stop_reason });
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) throw new HttpError(429, "Trợ lý đang bận, thử lại sau ít giây nhé.");
    if (err instanceof Anthropic.AuthenticationError) throw new HttpError(500, "ANTHROPIC_API_KEY không hợp lệ.");
    if (err instanceof Anthropic.APIError) {
      console.error("Claude API error", err.status, err.message);
      throw new HttpError(502, `Lỗi khi gọi Claude: ${err.message}`);
    }
    throw err;
  }
}

function toBase64(bytes: Uint8Array) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}

async function handleTranscribe(request: Request, env: Env) {
  if (request.method !== "POST") throw new HttpError(405, "Phương thức không hỗ trợ.");
  const buf = new Uint8Array(await request.arrayBuffer());
  if (buf.length === 0) throw new HttpError(400, "Thiếu dữ liệu âm thanh.");
  if (buf.length > 20 * 1024 * 1024) throw new HttpError(413, "Đoạn âm thanh quá dài.");
  const language = new URL(request.url).searchParams.get("lang") || "vi";
  const result = (await env.AI.run("@cf/openai/whisper-large-v3-turbo" as never, {
    audio: toBase64(buf),
    language,
    vad_filter: true,
  } as never)) as { text?: string; segments?: { start: number; end: number; text: string }[] };
  const segments = (result.segments ?? []).map((s) => ({ start: s.start, end: s.end, text: s.text.trim() }));
  return json({ text: result.text ?? "", segments });
}

async function handleApi(request: Request, env: Env, path: string[]): Promise<Response> {
  const [section, id] = path;
  if (section === "auth") return handleAuth(request, env, id ?? "");
  const user = await requireUser(request, env);
  if (section === "projects") return handleProjects(request, env, user, id);
  if (section === "media") return handleMedia(request, env, user, id);
  if (section === "agent") return handleAgent(request, env);
  if (section === "transcribe") return handleTranscribe(request, env);
  throw new HttpError(404, "Không tìm thấy.");
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      const path = url.pathname.slice(5).split("/").filter(Boolean);
      try {
        // Chặn yêu cầu ghi từ trang web khác (CSRF).
        const origin = request.headers.get("origin");
        if (request.method !== "GET" && origin && new URL(origin).host !== url.host) {
          throw new HttpError(403, "Không được phép.");
        }
        await ensureSchema(env);
        return await handleApi(request, env, path);
      } catch (err) {
        if (err instanceof HttpError) return json({ error: err.message }, err.status);
        console.error(err);
        return json({ error: "Lỗi máy chủ, vui lòng thử lại." }, 500);
      }
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
