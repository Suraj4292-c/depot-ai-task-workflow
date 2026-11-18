import { useState, useEffect, useMemo, useCallback } from 'react';
import { api, getToken, setToken, setUnauthorizedHandler } from './api.js';

const LANES = [
  { id: 'todo', name: 'Inbound', hint: 'Waiting for pickup', next: 'Load onto truck' },
  { id: 'doing', name: 'In transit', hint: 'On the move', next: 'Mark delivered' },
  { id: 'done', name: 'Delivered', hint: 'Signed for', next: 'Send back' },
];
const NEXT = { todo: 'doing', doing: 'done', done: 'todo' };
const today = () => new Date().toISOString().slice(0, 10);
const fmt = (d) => new Date(d + 'T00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

function Barcode({ id }) {
  let s = id * 9301 + 49297, x = 0;
  const bars = Array.from({ length: 30 }, (_, i) => {
    s = (s * 9301 + 49297) % 233280;
    const w = 1 + Math.floor((s / 233280) * 3);
    const el = <rect key={i} x={x} width={w} height="20" />;
    x += w + 1 + (i % 4 === 0 ? 1 : 0);
    return el;
  });
  return <svg className="barcode" viewBox={`0 0 ${x} 20`} preserveAspectRatio="none" aria-hidden="true">{bars}</svg>;
}

/* ---------------- sign in ---------------- */
function Auth({ onAuth }) {
  const [mode, setMode] = useState('login');
  const [f, setF] = useState({ name: '', email: '', password: '' });
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function submit(e) {
    e.preventDefault(); setBusy(true); setErr('');
    try { onAuth(await api.post(mode === 'login' ? '/auth/login' : '/auth/register', f)); }
    catch (x) { setErr(x.message); } finally { setBusy(false); }
  }
  return (
    <main className="auth">
      <div className="tape" />
      <h1 className="wordmark">Depot</h1>
      <p className="tagline">Every task is a parcel. Keep them moving.</p>
      <form className="label auth-form" onSubmit={submit}>
        <h2>{mode === 'login' ? 'Sign in to your depot' : 'Open a new depot'}</h2>
        {mode === 'register' && <label>Name<input value={f.name} onChange={set('name')} autoComplete="name" required /></label>}
        <label>Email<input type="email" value={f.email} onChange={set('email')} autoComplete="email" required /></label>
        <label>Password<input type="password" value={f.password} onChange={set('password')} minLength={6} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required /></label>
        {err && <p className="error" role="alert">{err}</p>}
        <button className="btn primary" disabled={busy}>{busy ? 'Working' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
        <button type="button" className="link" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setErr(''); }}>
          {mode === 'login' ? 'New here? Create an account' : 'Have an account? Sign in'}
        </button>
      </form>
    </main>
  );
}

/* ---------------- label printer (AI smart add) ---------------- */
function Printer({ onCreate }) {
  const [text, setText] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  async function print(e) {
    e.preventDefault(); if (!text.trim()) return;
    setBusy(true); setErr('');
    try {
      const parsed = await api.post('/ai/parse', { text });
      await onCreate({ title: parsed.title, priority: parsed.priority, due: parsed.due }, parsed.source);
      setText('');
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  }
  return (
    <form className="printer" onSubmit={print}>
      <label htmlFor="smart">Print a label</label>
      <input id="smart" value={text} onChange={(e) => setText(e.target.value)} maxLength={400}
        placeholder='Say it plainly: "Book venue by friday, urgent"' />
      <button className="btn primary" disabled={busy || !text.trim()}>{busy ? 'Printing' : 'Print label'}</button>
      {err && <p className="error" role="alert">{err}</p>}
    </form>
  );
}

/* ---------------- parcel card ---------------- */
function Parcel({ t, fresh, onOpen, onAdvance }) {
  const overdue = t.status !== 'done' && t.due && t.due < today();
  const done = t.subtasks.filter((s) => s.done).length;
  return (
    <article className={`label parcel p-${t.priority} ${fresh ? 'fresh' : ''} ${t.status === 'done' ? 'is-done' : ''}`}
      draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', String(t.id))}>
      {t.priority === 'high' && <span className="stamp">Rush</span>}
      <button className="parcel-title" onClick={() => onOpen(t)}>{t.title}</button>
      <div className="parcel-meta">
        {t.due && <span className={overdue ? 'late' : ''}>{overdue ? 'Late since' : 'Deliver by'} {fmt(t.due)}</span>}
        {t.subtasks.length > 0 && <span>{done}/{t.subtasks.length} stops</span>}
      </div>
      <div className="parcel-foot">
        <Barcode id={t.id} />
        <span className="tracking">#{String(t.id).padStart(4, '0')}</span>
        <button className="btn small" onClick={() => onAdvance(t)}>{LANES.find((l) => l.id === t.status).next}</button>
      </div>
    </article>
  );
}

/* ---------------- detail drawer ---------------- */
function Drawer({ task, onClose, onSave, onDelete, onReplace }) {
  const [d, setD] = useState(task); const [sub, setSub] = useState(''); const [aiBusy, setAiBusy] = useState(false); const [msg, setMsg] = useState('');
  useEffect(() => setD((p) => ({ ...p, subtasks: task.subtasks })), [task.subtasks]);
  const set = (k) => (e) => setD({ ...d, [k]: e.target.value });
  const save = () => onSave(task.id, { title: d.title, notes: d.notes, priority: d.priority, status: d.status, due: d.due || null }).then(onClose);
  async function addSub(e) { e.preventDefault(); if (!sub.trim()) return; onReplace(await api.post(`/tasks/${task.id}/subtasks`, { title: sub })); setSub(''); }
  async function breakIt() {
    setAiBusy(true); setMsg('');
    try {
      const r = await api.post('/ai/breakdown', { taskId: task.id });
      onReplace(await api.post(`/tasks/${task.id}/subtasks`, { titles: r.steps }));
      setMsg(r.source === 'claude' ? 'Planned by Claude.' : 'Planned by the built-in planner. Add an API key for Claude.');
    } catch (x) { setMsg(x.message); } finally { setAiBusy(false); }
  }
  return (
    <div className="scrim" onClick={onClose}>
      <aside className="drawer" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Task details">
        <header><span className="tracking">Parcel #{String(task.id).padStart(4, '0')}</span><button className="link" onClick={onClose}>Close</button></header>
        <label>Title<input value={d.title} onChange={set('title')} /></label>
        <label>Notes<textarea rows={3} value={d.notes} onChange={set('notes')} /></label>
        <div className="row">
          <label>Lane<select value={d.status} onChange={set('status')}>{LANES.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
          <label>Priority<select value={d.priority} onChange={set('priority')}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High (rush)</option></select></label>
          <label>Deliver by<input type="date" value={d.due || ''} onChange={set('due')} /></label>
        </div>
        <section>
          <div className="row between"><h3>Stops</h3><button className="btn small" onClick={breakIt} disabled={aiBusy}>{aiBusy ? 'Planning' : 'Break it down'}</button></div>
          {msg && <p className="hint">{msg}</p>}
          <ul className="stops">
            {task.subtasks.map((s) => (
              <li key={s.id}>
                <label className="check"><input type="checkbox" checked={s.done} onChange={async (e) => onReplace(await api.patch(`/subtasks/${s.id}`, { done: e.target.checked }))} />{s.title}</label>
                <button className="link" aria-label={`Remove ${s.title}`} onClick={async () => onReplace(await api.del(`/subtasks/${s.id}`))}>Remove</button>
              </li>
            ))}
          </ul>
          <form className="row" onSubmit={addSub}><input value={sub} onChange={(e) => setSub(e.target.value)} placeholder="Add a stop" /><button className="btn small">Add stop</button></form>
        </section>
        <footer><button className="btn danger" onClick={() => onDelete(task.id).then(onClose)}>Delete parcel</button><button className="btn primary" onClick={save}>Save changes</button></footer>
      </aside>
    </div>
  );
}

/* ---------------- app ---------------- */
export default function App() {
  const [user, setUser] = useState(() => JSON.parse(localStorage.getItem('depot_user') || 'null'));
  const [tasks, setTasks] = useState([]); const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(null); const [fresh, setFresh] = useState(null);
  const [q, setQ] = useState(''); const [report, setReport] = useState(null); const [stats, setStats] = useState(null);
  const [toast, setToast] = useState(''); const [over, setOver] = useState(null);

  const logout = useCallback(() => { setToken(null); localStorage.removeItem('depot_user'); setUser(null); setTasks([]); }, []);
  useEffect(() => setUnauthorizedHandler(logout), [logout]);
  const refresh = useCallback(async () => { const [t, s] = await Promise.all([api.get('/tasks'), api.get('/stats')]); setTasks(t); setStats(s); }, []);
  useEffect(() => { if (!user) return; setLoading(true); refresh().catch(() => {}).finally(() => setLoading(false)); }, [user, refresh]);
  useEffect(() => { if (toast) { const id = setTimeout(() => setToast(''), 3500); return () => clearTimeout(id); } }, [toast]);

  const replace = (t) => { setTasks((ts) => ts.map((x) => (x.id === t.id ? t : x))); setOpen((o) => (o && o.id === t.id ? t : o)); api.get('/stats').then(setStats); };
  const move = async (id, status) => {
    const prev = tasks;
    setTasks((ts) => ts.map((t) => (t.id === id ? { ...t, status, position: Date.now() } : t)));
    try { replace(await api.patch(`/tasks/${id}`, { status })); } catch (e) { setTasks(prev); setToast(e.message); }
  };
  const create = async (body, source) => {
    const t = await api.post('/tasks', body);
    setTasks((ts) => [...ts, t]); setFresh(t.id); api.get('/stats').then(setStats);
    setToast(`Label printed${source === 'claude' ? ' with Claude' : ''}: ${t.title}`);
  };
  const save = async (id, patch) => replace(await api.patch(`/tasks/${id}`, patch));
  const remove = async (id) => { await api.del(`/tasks/${id}`); setTasks((ts) => ts.filter((t) => t.id !== id)); api.get('/stats').then(setStats); };
  const askReport = async () => { setReport({ loading: true }); try { setReport(await api.post('/ai/insights')); } catch (e) { setReport({ text: e.message }); } };

  const visible = useMemo(() => tasks.filter((t) => t.title.toLowerCase().includes(q.toLowerCase())), [tasks, q]);
  if (!user) return <Auth onAuth={({ token, user }) => { setToken(token); localStorage.setItem('depot_user', JSON.stringify(user)); setUser(user); }} />;

  return (
    <div className="app">
      <header className="top">
        <div><h1 className="wordmark small">Depot</h1><div className="tape thin" /></div>
        <input className="search" type="search" placeholder="Find a parcel" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search tasks" />
        <button className="btn" onClick={askReport}>Depot report</button>
        <button className="link" onClick={logout}>{user.name}: sign out</button>
      </header>

      {report && (
        <section className="label report" aria-live="polite">
          <button className="link" onClick={() => setReport(null)}>Dismiss</button>
          {report.loading ? <p>Counting parcels</p> : <p>{report.text}</p>}
          {stats && <p className="tracking">{stats.todo} inbound, {stats.doing} in transit, {stats.done} delivered, {stats.overdue} late</p>}
        </section>
      )}

      <Printer onCreate={create} />

      <main className="lanes">
        {LANES.map((l) => {
          const items = visible.filter((t) => t.status === l.id).sort((a, b) => a.position - b.position);
          return (
            <section key={l.id} className={`lane ${over === l.id ? 'over' : ''}`}
              onDragOver={(e) => { e.preventDefault(); setOver(l.id); }} onDragLeave={() => setOver(null)}
              onDrop={(e) => { e.preventDefault(); setOver(null); const id = +e.dataTransfer.getData('text/plain'); const t = tasks.find((x) => x.id === id); if (t && t.status !== l.id) move(id, l.id); }}>
              <header className="lane-head"><h2>{l.name}</h2><span className="count">{items.length}</span><p>{l.hint}</p></header>
              {loading && <p className="hint">Loading</p>}
              {!loading && items.length === 0 && <p className="empty">{l.id === 'todo' ? 'Nothing waiting. Print a label above.' : 'Drag a parcel here.'}</p>}
              {items.map((t) => <Parcel key={t.id} t={t} fresh={fresh === t.id} onOpen={setOpen} onAdvance={(x) => move(x.id, NEXT[x.status])} />)}
            </section>
          );
        })}
      </main>

      {open && <Drawer key={open.id} task={tasks.find((t) => t.id === open.id) || open} onClose={() => setOpen(null)} onSave={save} onDelete={remove} onReplace={replace} />}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}
