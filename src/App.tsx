import { useEffect, useState } from "react";
import type { ProjectSummary, User } from "../shared/types";
import { emptyProjectData } from "../shared/types";
import { api } from "./api";
import { Editor } from "./components/Editor";

function AuthPage({ onLogin }: { onLogin: (u: User) => void }) {
  const [mode, setMode] = useState<"login" | "register">("login");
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
        {mode === "register" && <input placeholder="Mã mời (hỏi người quản lý nhóm)" value={form.invite} onChange={set("invite")} required />}
        {error && <p className="error">{error}</p>}
        <button className="btn primary block" disabled={busy}>{busy ? "Đang xử lý…" : mode === "login" ? "Đăng nhập" : "Tạo tài khoản"}</button>
      </form>
    </div>
  );
}

function ProjectsPage({ user, onOpen, onLogout }: { user: User; onOpen: (id: string) => void; onLogout: () => void }) {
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
        <div className="projects-head">
          <h3>Dự án của bạn</h3>
          <button className="btn primary" onClick={create}>+ Dự án mới</button>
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
  const [projectId, setProjectId] = useState<string | null>(() => new URLSearchParams(location.search).get("p"));

  useEffect(() => {
    api.me().then((r) => setUser(r.user)).catch(() => setUser(null));
  }, []);

  useEffect(() => {
    const url = projectId ? `?p=${projectId}` : location.pathname;
    history.replaceState(null, "", url);
  }, [projectId]);

  if (user === undefined) return <div className="center-page">Đang tải…</div>;
  if (!user) return <AuthPage onLogin={setUser} />;
  if (projectId) return <Editor key={projectId} projectId={projectId} onBack={() => setProjectId(null)} />;
  return (
    <ProjectsPage
      user={user}
      onOpen={setProjectId}
      onLogout={async () => {
        await api.logout();
        setUser(null);
      }}
    />
  );
}
