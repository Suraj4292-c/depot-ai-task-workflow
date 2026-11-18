import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { db } from './db.js';
import * as ai from './ai.js';

const SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) throw new Error('JWT_SECRET is required in production');

const fail = (status, message) => Object.assign(new Error(message), { status });
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const str = (v, max, name) => {
  if (typeof v !== 'string' || !v.trim()) throw fail(400, `${name} is required`);
  return v.trim().slice(0, max);
};
const pick = (v, allowed, name) => { if (!allowed.includes(v)) throw fail(400, `${name} must be one of ${allowed.join(', ')}`); return v; };
const dateOrNull = (v) => { if (v == null || v === '') return null; if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw fail(400, 'due must be YYYY-MM-DD'); return v; };

// ---- simple per-user rate limit for the AI endpoints (swap for Redis when scaling out) ----
const hits = new Map();
const aiLimit = (req, _res, next) => {
  const now = Date.now(), k = req.user.id;
  const recent = (hits.get(k) || []).filter((t) => now - t < 60_000);
  if (recent.length >= 20) return next(fail(429, 'Too many AI requests. Try again in a minute.'));
  hits.set(k, [...recent, now]); next();
};

const auth = (req, _res, next) => {
  try { req.user = jwt.verify((req.headers.authorization || '').replace('Bearer ', ''), SECRET); next(); }
  catch { next(fail(401, 'Please sign in again')); }
};
const sign = (u) => ({ token: jwt.sign({ id: u.id }, SECRET, { expiresIn: '7d' }), user: { id: u.id, name: u.name, email: u.email } });

export const router = Router();

// ---------------- auth ----------------
router.post('/auth/register', wrap((req, res) => {
  const name = str(req.body.name, 60, 'name');
  const email = str(req.body.email, 120, 'email').toLowerCase();
  const password = str(req.body.password, 100, 'password');
  if (!/^\S+@\S+\.\S+$/.test(email)) throw fail(400, 'Enter a valid email');
  if (password.length < 6) throw fail(400, 'Password needs at least 6 characters');
  if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) throw fail(409, 'That email already has an account');
  const id = db.prepare('INSERT INTO users(name,email,password_hash) VALUES(?,?,?)').run(name, email, bcrypt.hashSync(password, 10)).lastInsertRowid;
  const ins = db.prepare('INSERT INTO tasks(user_id,title,status,priority,position) VALUES(?,?,?,?,?)');
  [['Welcome to Depot: drag me to In transit', 'todo', 'low'], ['Try Print a label with "Send invoice to Mia tomorrow, urgent"', 'todo', 'medium'], ['Open me and press Break it down', 'doing', 'high']]
    .forEach(([t, s, p], i) => ins.run(id, t, s, p, Date.now() + i));
  res.status(201).json(sign({ id, name, email }));
}));

router.post('/auth/login', wrap((req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE email=?').get(String(req.body.email || '').toLowerCase());
  if (!u || !bcrypt.compareSync(String(req.body.password || ''), u.password_hash)) throw fail(401, 'Email or password is wrong');
  res.json(sign(u));
}));

router.use(auth);

// ---------------- tasks ----------------
const load = (userId, id) => {
  const rows = db.prepare(`SELECT * FROM tasks WHERE user_id=? ${id ? 'AND id=?' : ''} ORDER BY position`).all(...(id ? [userId, id] : [userId]));
  const subs = db.prepare('SELECT s.* FROM subtasks s JOIN tasks t ON t.id=s.task_id WHERE t.user_id=? ORDER BY s.id').all(userId);
  const by = {}; subs.forEach((s) => (by[s.task_id] ||= []).push({ ...s, done: !!s.done }));
  return rows.map((t) => ({ ...t, subtasks: by[t.id] || [] }));
};
const owned = (req) => {
  const t = db.prepare('SELECT * FROM tasks WHERE id=? AND user_id=?').get(+req.params.id, req.user.id);
  if (!t) throw fail(404, 'Task not found');
  return t;
};

router.get('/tasks', wrap((req, res) => res.json(load(req.user.id))));

router.post('/tasks', wrap((req, res) => {
  const b = req.body;
  const id = db.prepare('INSERT INTO tasks(user_id,title,notes,status,priority,due,position) VALUES(?,?,?,?,?,?,?)').run(
    req.user.id, str(b.title, 200, 'title'), String(b.notes || '').slice(0, 2000),
    pick(b.status || 'todo', ['todo', 'doing', 'done'], 'status'), pick(b.priority || 'medium', ['low', 'medium', 'high'], 'priority'),
    dateOrNull(b.due), Date.now()).lastInsertRowid;
  res.status(201).json(load(req.user.id, id)[0]);
}));

router.patch('/tasks/:id', wrap((req, res) => {
  const cur = owned(req), b = req.body;
  const status = b.status ? pick(b.status, ['todo', 'doing', 'done'], 'status') : cur.status;
  const completed = status === 'done' ? (cur.completed_at || new Date().toISOString()) : null;
  db.prepare('UPDATE tasks SET title=?,notes=?,status=?,priority=?,due=?,position=?,completed_at=? WHERE id=?').run(
    b.title !== undefined ? str(b.title, 200, 'title') : cur.title,
    b.notes !== undefined ? String(b.notes).slice(0, 2000) : cur.notes,
    status, b.priority ? pick(b.priority, ['low', 'medium', 'high'], 'priority') : cur.priority,
    b.due !== undefined ? dateOrNull(b.due) : cur.due,
    status !== cur.status ? Date.now() : cur.position, completed, cur.id);
  res.json(load(req.user.id, cur.id)[0]);
}));

router.delete('/tasks/:id', wrap((req, res) => { db.prepare('DELETE FROM tasks WHERE id=?').run(owned(req).id); res.status(204).end(); }));

// ---------------- subtasks ----------------
router.post('/tasks/:id/subtasks', wrap((req, res) => {
  const t = owned(req);
  const titles = (Array.isArray(req.body.titles) ? req.body.titles : [req.body.title]).map((x) => str(x, 160, 'title')).slice(0, 10);
  const ins = db.prepare('INSERT INTO subtasks(task_id,title) VALUES(?,?)');
  db.exec('BEGIN');
  try { titles.forEach((x) => ins.run(t.id, x)); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
  res.status(201).json(load(req.user.id, t.id)[0]);
}));
router.patch('/subtasks/:id', wrap((req, res) => {
  const s = db.prepare('SELECT s.*,t.user_id FROM subtasks s JOIN tasks t ON t.id=s.task_id WHERE s.id=?').get(+req.params.id);
  if (!s || s.user_id !== req.user.id) throw fail(404, 'Subtask not found');
  db.prepare('UPDATE subtasks SET done=? WHERE id=?').run(req.body.done ? 1 : 0, s.id);
  res.json(load(req.user.id, s.task_id)[0]);
}));
router.delete('/subtasks/:id', wrap((req, res) => {
  const s = db.prepare('SELECT s.*,t.user_id FROM subtasks s JOIN tasks t ON t.id=s.task_id WHERE s.id=?').get(+req.params.id);
  if (!s || s.user_id !== req.user.id) throw fail(404, 'Subtask not found');
  db.prepare('DELETE FROM subtasks WHERE id=?').run(s.id);
  res.json(load(req.user.id, s.task_id)[0]);
}));

// ---------------- stats + AI ----------------
const stats = (uid) => {
  const today = new Date().toISOString().slice(0, 10);
  const c = (s) => db.prepare('SELECT COUNT(*) n FROM tasks WHERE user_id=? AND status=?').get(uid, s).n;
  return {
    todo: c('todo'), doing: c('doing'), done: c('done'),
    overdue: db.prepare("SELECT COUNT(*) n FROM tasks WHERE user_id=? AND status!='done' AND due IS NOT NULL AND due<?").get(uid, today).n,
    highOpen: db.prepare("SELECT COUNT(*) n FROM tasks WHERE user_id=? AND status!='done' AND priority='high'").get(uid).n,
    doneWeek: db.prepare("SELECT COUNT(*) n FROM tasks WHERE user_id=? AND completed_at>=datetime('now','-7 days')").get(uid).n,
  };
};
router.get('/stats', wrap((req, res) => res.json(stats(req.user.id))));
router.post('/ai/parse', aiLimit, wrap(async (req, res) => res.json(await ai.parseTask(str(req.body.text, 400, 'text')))));
router.post('/ai/breakdown', aiLimit, wrap(async (req, res) => { const t = owned({ params: { id: req.body.taskId }, user: req.user }); res.json(await ai.breakdown(t.title, t.notes)); }));
router.post('/ai/insights', aiLimit, wrap(async (req, res) => {
  const open = load(req.user.id).filter((t) => t.status !== 'done').map(({ title, priority, due, status }) => ({ title, priority, due, status }));
  res.json(await ai.insights(stats(req.user.id), open));
}));
