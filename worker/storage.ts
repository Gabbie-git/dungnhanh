// Nơi lưu file video/nhạc/ảnh. Hỗ trợ 2 kiểu, tự chọn theo cấu hình:
//  1. Cloudflare R2  (nếu có binding MEDIA trong wrangler.jsonc): nhanh, file tới ~95MB.
//  2. Kho GitHub     (nếu đặt GITHUB_TOKEN + GITHUB_REPO): miễn phí, không cần R2, file tối đa ~25MB.

export interface StorageEnv {
  MEDIA?: R2Bucket;
  GITHUB_TOKEN?: string;
  GITHUB_REPO?: string; // dạng "chu-so-huu/ten-kho"
  GITHUB_BRANCH?: string;
  /** chỉ dùng khi chạy thử với máy chủ giả lập */
  GITHUB_API_URL?: string;
}

export interface Storage {
  kind: "r2" | "github" | "d1";
  maxBytes: number;
  put(key: string, body: ReadableStream | ArrayBuffer, mime: string, size: number): Promise<number>;
  /** Trả về Response (hỗ trợ Range) hoặc null nếu không có. */
  get(key: string, request: Request, mime: string): Promise<Response | null>;
  delete(key: string): Promise<void>;
}

export class StorageError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function parseRange(header: string | null, size: number): { start: number; end: number } | null {
  const m = header?.match(/^bytes=(\d*)-(\d*)$/);
  if (!m) return null;
  let start: number, end: number;
  if (m[1] === "") {
    const n = Number(m[2]);
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(size - 1, Number(m[2]));
  }
  if (start > end || start >= size) return null;
  return { start, end };
}

function r2Storage(bucket: R2Bucket): Storage {
  return {
    kind: "r2",
    maxBytes: 95 * 1024 * 1024,
    async put(key, body, mime) {
      const obj = await bucket.put(key, body, { httpMetadata: { contentType: mime } });
      return obj.size;
    },
    async get(key, request) {
      const obj = await bucket.get(key, { range: request.headers });
      if (!obj) return null;
      const headers = new Headers();
      obj.writeHttpMetadata(headers);
      headers.set("etag", obj.httpEtag);
      headers.set("accept-ranges", "bytes");
      headers.set("cache-control", "private, max-age=86400");
      const r = obj.range as { offset?: number; length?: number; suffix?: number } | undefined;
      if (r && request.headers.has("range")) {
        let start: number, len: number;
        if (r.suffix !== undefined) {
          len = Math.min(r.suffix, obj.size);
          start = obj.size - len;
        } else {
          start = r.offset ?? 0;
          len = r.length ?? obj.size - start;
        }
        headers.set("content-range", `bytes ${start}-${start + len - 1}/${obj.size}`);
        headers.set("content-length", String(len));
        return new Response(obj.body, { status: 206, headers });
      }
      headers.set("content-length", String(obj.size));
      return new Response(obj.body, { status: 200, headers });
    },
    async delete(key) {
      await bucket.delete(key);
    },
  };
}

function toBase64(bytes: Uint8Array) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}

function githubStorage(token: string, repo: string, branch?: string, apiBase = "https://api.github.com"): Storage {
  const api = (path: string) => `${apiBase}/repos/${repo}/contents/media/${path}`;
  const headers = (accept = "application/vnd.github+json") => ({
    authorization: `Bearer ${token}`,
    accept,
    "user-agent": "dungnhanh-video-editor",
    "x-github-api-version": "2022-11-28",
  });
  const ref = branch ? `?ref=${encodeURIComponent(branch)}` : "";

  async function fail(res: Response, action: string): Promise<never> {
    const text = await res.text().catch(() => "");
    console.error(`GitHub ${action} ${res.status}: ${text.slice(0, 300)}`);
    if (res.status === 401) throw new StorageError(500, "GITHUB_TOKEN không hợp lệ hoặc đã hết hạn.");
    if (res.status === 403 || res.status === 404)
      throw new StorageError(500, `Không truy cập được kho ${repo}. Kiểm tra GITHUB_REPO và quyền "Contents: Read and write" của token.`);
    if (res.status === 422) throw new StorageError(413, "GitHub từ chối file này (có thể quá lớn).");
    throw new StorageError(502, `Lỗi khi ${action} trên GitHub (${res.status}).`);
  }

  return {
    kind: "github",
    maxBytes: 25 * 1024 * 1024,
    async put(key, body) {
      const bytes = new Uint8Array(body instanceof ArrayBuffer ? body : await new Response(body).arrayBuffer());
      const res = await fetch(api(key), {
        method: "PUT",
        headers: { ...headers(), "content-type": "application/json" },
        body: JSON.stringify({ message: `Tải lên ${key}`, content: toBase64(bytes), ...(branch ? { branch } : {}) }),
      });
      if (!res.ok) await fail(res, "lưu file");
      return bytes.length;
    },
    async get(key, request, mime) {
      const range = request.headers.get("range");
      const res = await fetch(api(key) + ref, {
        headers: { ...headers("application/vnd.github.raw"), ...(range ? { range } : {}) },
      });
      if (res.status === 404) return null;
      if (!res.ok && res.status !== 206) await fail(res, "đọc file");
      const out = new Headers({
        "content-type": mime,
        "accept-ranges": "bytes",
        "cache-control": "private, max-age=86400",
      });
      if (res.status === 206) {
        for (const h of ["content-range", "content-length"]) {
          const v = res.headers.get(h);
          if (v) out.set(h, v);
        }
        return new Response(res.body, { status: 206, headers: out });
      }
      // GitHub trả cả file: tự cắt theo Range để trình duyệt tua video được.
      const buf = await res.arrayBuffer();
      const r = parseRange(range, buf.byteLength);
      if (r) {
        out.set("content-range", `bytes ${r.start}-${r.end}/${buf.byteLength}`);
        out.set("content-length", String(r.end - r.start + 1));
        return new Response(buf.slice(r.start, r.end + 1), { status: 206, headers: out });
      }
      out.set("content-length", String(buf.byteLength));
      return new Response(buf, { status: 200, headers: out });
    },
    async delete(key) {
      const meta = await fetch(api(key) + ref, { headers: headers() });
      if (meta.status === 404) return;
      if (!meta.ok) await fail(meta, "xóa file");
      const { sha } = (await meta.json()) as { sha: string };
      const res = await fetch(api(key), {
        method: "DELETE",
        headers: { ...headers(), "content-type": "application/json" },
        body: JSON.stringify({ message: `Xóa ${key}`, sha, ...(branch ? { branch } : {}) }),
      });
      if (!res.ok && res.status !== 404) await fail(res, "xóa file");
    },
  };
}

// Lưu file ngay trong cơ sở dữ liệu D1 (chia thành từng mảnh 1,5MB). Không cần cài đặt gì thêm.
const CHUNK = 1_500_000;
export function d1Storage(db: D1Database): Storage {
  return {
    kind: "d1",
    maxBytes: 25 * 1024 * 1024,
    async put(key, body) {
      const bytes = new Uint8Array(body instanceof ArrayBuffer ? body : await new Response(body).arrayBuffer());
      const stmts: D1PreparedStatement[] = [db.prepare("DELETE FROM media_chunks WHERE key = ?").bind(key)];
      for (let i = 0, idx = 0; i < bytes.length; i += CHUNK, idx++) {
        stmts.push(db.prepare("INSERT INTO media_chunks (key, idx, data) VALUES (?, ?, ?)").bind(key, idx, bytes.slice(i, i + CHUNK)));
      }
      // ghi từng nhóm nhỏ để không vượt giới hạn một lần gửi
      for (let i = 0; i < stmts.length; i += 4) await db.batch(stmts.slice(i, i + 4));
      return bytes.length;
    },
    async get(key, request, mime) {
      const meta = await db
        .prepare("SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(data)), 0) AS size FROM media_chunks WHERE key = ?")
        .bind(key)
        .first<{ n: number; size: number }>();
      if (!meta || meta.n === 0) return null;
      const size = meta.size;
      const r = parseRange(request.headers.get("range"), size);
      const start = r ? r.start : 0;
      const end = r ? r.end : size - 1;
      const first = Math.floor(start / CHUNK);
      const last = Math.floor(end / CHUNK);
      const headers = new Headers({
        "content-type": mime,
        "accept-ranges": "bytes",
        "cache-control": "private, max-age=86400",
        "content-length": String(end - start + 1),
      });
      if (r) headers.set("content-range", `bytes ${start}-${end}/${size}`);
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          for (let idx = first; idx <= last; idx++) {
            const row = await db.prepare("SELECT data FROM media_chunks WHERE key = ? AND idx = ?").bind(key, idx).first<{ data: ArrayBuffer | number[] }>();
            if (!row) break;
            const buf = row.data instanceof ArrayBuffer ? new Uint8Array(row.data) : new Uint8Array(row.data);
            const base = idx * CHUNK;
            controller.enqueue(buf.subarray(Math.max(0, start - base), Math.min(buf.length, end - base + 1)));
          }
          controller.close();
        },
      });
      return new Response(stream, { status: r ? 206 : 200, headers });
    },
    async delete(key) {
      await db.prepare("DELETE FROM media_chunks WHERE key = ?").bind(key).run();
    },
  };
}

export function getStorage(env: StorageEnv): Storage | null {
  if (env.MEDIA) return r2Storage(env.MEDIA);
  if (env.GITHUB_TOKEN && env.GITHUB_REPO) return githubStorage(env.GITHUB_TOKEN, env.GITHUB_REPO.trim(), env.GITHUB_BRANCH, env.GITHUB_API_URL);
  return null;
}
