import { useEffect, useState } from "react";
import type { ProjectSummary, User } from "../shared/types";
import { emptyProjectData } from "../shared/types";
import { api, type MeResponse } from "./api";
import { Editor } from "./components/Editor";

function AuthPage({ onLogin, firstUser }: { onLogin: (u: User) => void; firstUser: boolean }) {
  const [mode, setMode] = useState<"login" | "register">(firstUser ? "register" : "login");
  const [form, setForm] = useState({ email: "", name: "", password: "", invite: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = mode === "login" ? await api.login(form.email, form.password) : await api.register(form);
      onLogin(res.user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="center-page">
      <form className="card auth" onSubmit={submit}>
        <h1>🎬 Dựng Nhanh</h1>
        <p className="hint">Chỉnh video bằng tiếng Việt, có trợ lý AI làm giúp.</p>
        <div className="tabs">
          <button type="button" className={mode === "login" ? "active" : ""} onClick={() => setMode("login")}>Đăng nhập</button>
          <button type="button" className={mode === "register" ? "active" : ""} onClick={() => setMode("register")}>Đăng ký</button>
        </div>
        {mode === "register" && <input placeholder="Tên của bạn" value={form.name} onChange={set("name")} />}
        <input type="email" placeholder="Email" value={form.email} onChange={set("email")} required autoComplete="email" />
        <input type="password" placeholder="Mật khẩu" value={form.password} onChange={set("password")} required autoComplete={mode === "login" ? "current-password" : "new-password"} />
        {mode === "register" && firstUser && (
          <p className="hint">Bạn là người đầu tiên: tài khoản này sẽ là chủ trang, không cần mã mời.</p>
        )}
        {mode === "register" && !firstUser && (
          <input placeholder="Mã mời (hỏi người lập trang)" value={form.invite} onChange={set("invite")} required />
        )}
        {error && <p className="error">{error}</p>}
        <button className="btn primary block" disabled={busy}>{busy ? "Đang xử lý…" : mode === "login" ? "Đăng nhập" : "Tạo tài khoản"}</button>
      </form>
    </div>
  );
}

function OwnerPanel({ me, onChanged }: { me: MeResponse; onChanged: () => void }) {
  const [token, setToken] = useState("");
  const [repo, setRepo] = useState(me.githubRepo ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await api.saveSettings({ github_token: token, github_repo: repo });
      setToken("");
      setMsg({ ok: true, text: "Đã kết nối GitHub. Giờ bạn tải video lên được rồi." });
      onChanged();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card owner-panel">
      <div className="owner-row">
        <div>
          <b>Mã mời cho bạn bè:</b> <code className="invite">{me.inviteCode}</code>
          <div className="hint">Gửi link trang này kèm mã mời để bạn bè đăng ký.</div>
        </div>
        <button className="btn ghost" onClick={async () => { await api.saveSettings({ new_invite: true }); onChanged(); }}>Đổi mã</button>
      </div>
      <div className="owner-row">
        <div>
          <b>Nơi lưu video:</b>{" "}
          {me.storage ? (
            <span className="ok">
              ✓ {me.storage.kind === "github" ? `GitHub (${me.githubRepo})` : me.storage.kind === "d1" ? "Cơ sở dữ liệu của trang (có sẵn, tối đa 25MB mỗi file)" : "Cloudflare R2"}
            </span>
          ) : (
            <span className="error">chưa kết nối, chưa tải video lên được</span>
          )}
        </div>
        {me.storage?.kind !== "r2" && <button className="btn ghost" onClick={() => setOpen((o) => !o)}>{open ? "Ẩn" : "Chuyển sang GitHub"}</button>}
      </div>
      {open && me.storage?.kind !== "r2" && (
        <div className="owner-form">
          <label className="field">
            <span>Kho GitHub (dạng ten-tai-khoan/ten-kho)</span>
            <input value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="Gabbie-git/dungnhanh-storage" />
          </label>
          <label className="field">
            <span>Token GitHub (bắt đầu bằng github_pat_)</span>
            <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Dán token vào đây" autoComplete="off" />
          </label>
          <button className="btn primary" onClick={save} disabled={busy || !token.trim()}>{busy ? "Đang kiểm tra…" : "Kết nối"}</button>
        </div>
      )}
      {msg && <p className={msg.ok ? "ok" : "error"}>{msg.text}</p>}
    </div>
  );
}

function ProjectsPage({ user, me, onOpen, onLogout, onRefresh }: { user: User; me: MeResponse; onOpen: (id: string, auto?: boolean) => void; onLogout: () => void; onRefresh: () => void }) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.listProjects().then((r) => setProjects(r.projects)).catch((e) => setError((e as Error).message));
  }, []);

  const create = async () => {
    const name = prompt("Tên dự án:", `Video ${new Date().toLocaleDateString("vi-VN")}`);
    if (name === null) return;
    try {
      const r = await api.createProject(name || "Dự án mới", emptyProjectData());
      onOpen(r.project.id);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const createAuto = async () => {
    try {
      const r = await api.createProject(`Video tự động ${new Date().toLocaleDateString("vi-VN")}`, emptyProjectData());
      onOpen(r.project.id, true);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const remove = async (p: ProjectSummary) => {
    if (!confirm(`Xóa dự án "${p.name}"? (File trong thư viện vẫn được giữ)`)) return;
    await api.deleteProject(p.id);
    setProjects((l) => l?.filter((x) => x.id !== p.id) ?? null);
  };

  return (
    <div className="projects-page">
      <header className="topbar">
        <h2>🎬 Dựng Nhanh</h2>
        <div className="spacer" />
        <span>Xin chào, {user.name}</span>
        <button className="btn ghost" onClick={onLogout}>Đăng xuất</button>
      </header>
      <main>
        {me.owner && <OwnerPanel me={me} onChanged={onRefresh} />}
        <div className="projects-head">
          <h3>Dự án của bạn</h3>
          <div className="projects-actions">
            <button className="btn magic" onClick={createAuto}>✨ Tạo video tự động</button>
            <button className="btn primary" onClick={create}>+ Dự án mới</button>
          </div>
        </div>
        {error && <p className="error">{error}</p>}
        {projects === null ? (
          <p>Đang tải…</p>
        ) : projects.length === 0 ? (
          <div className="card empty">
            <p>Chưa có dự án nào. Bấm <b>+ Dự án mới</b>, tải video lên rồi nhờ trợ lý AI chỉnh giúp.</p>
          </div>
        ) : (
          <ul className="project-grid">
            {projects.map((p) => (
              <li key={p.id} className="card" onClick={() => onOpen(p.id)}>
                <div className="project-icon">🎞</div>
                <div className="project-title">{p.name}</div>
                <div className="hint">Sửa lần cuối {new Date(p.updated_at).toLocaleString("vi-VN")}</div>
                <button className="icon-btn del" title="Xóa" onClick={(e) => { e.stopPropagation(); remove(p); }}>🗑</button>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}

export function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [me, setMe] = useState<MeResponse | null>(null);
  const refresh = () =>
    api.me().then((r) => {
      setMe(r);
      setUser(r.user);
    });
  const [projectId, setProjectId] = useState<string | null>(() => new URLSearchParams(location.search).get("p"));
  const [autoOpen, setAutoOpen] = useState(false);

  useEffect(() => {
    refresh().catch(() => setUser(null));
  }, []);

  useEffect(() => {
    const url = projectId ? `?p=${projectId}` : location.pathname;
    history.replaceState(null, "", url);
  }, [projectId]);

  if (user === undefined) return <div className="center-page">Đang tải…</div>;
  if (!user) return <AuthPage firstUser={!!me?.firstUser} onLogin={() => refresh()} />;
  if (projectId) return <Editor key={projectId} projectId={projectId} autoOpen={autoOpen} onBack={() => { setProjectId(null); setAutoOpen(false); }} />;
  return (
    <ProjectsPage
      user={user}
      me={me ?? { user, storage: null }}
      onRefresh={() => refresh()}
      onOpen={(id, auto) => {
        setAutoOpen(!!auto);
        setProjectId(id);
      }}
      onLogout={async () => {
        await api.logout();
        setUser(null);
      }}
    />
  );
}
