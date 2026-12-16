# Depot: AI-assisted task workflow board

Every task is a parcel moving through a sorting depot (Inbound → In transit → Delivered).
Full-stack mini SaaS: **React (Vite) + Node/Express + SQLite (built-in `node:sqlite`, no native compile; needs Node 22.9+)**, with AI features powered by Claude (optional) or a built-in local engine.

## Features
- Auth: register / login, bcrypt-hashed passwords, JWT sessions, per-user data isolation
- Kanban workflow with drag and drop, optimistic updates and rollback on error
- Parcel details: notes, priority (rush stamp), due dates with late detection, subtasks ("stops")
- **AI Print a label**: type "Book venue by friday, urgent" and get a structured task (title, priority, due date)
- **AI Break it down**: generates subtasks for any task
- **AI Depot report**: workload summary and next-action recommendation
- Works without an API key (deterministic local fallback), upgrades automatically when `ANTHROPIC_API_KEY` is set

## Quick start
```bash
npm install
cp .env.example server/.env     # optional: add ANTHROPIC_API_KEY
npm run dev                     # API :3001, web :5173
```
Open https://depot-ai-task-workflow.vercel.app and create an account. (live Demo)

Production (single deployable): `npm run build && NODE_ENV=production JWT_SECRET=... npm start`, then open http://localhost:3001.

Tests: `npm test`

## Architecture
```
client/  React SPA: api.js (fetch wrapper + 401 handling), App.jsx (state, board, drawer), styles.css
server/
  src/index.js   Express app, JSON limits, error middleware, serves client build
  src/routes.js  auth, tasks, subtasks, stats, AI endpoints; validation + ownership checks
  src/ai.js      Claude client + local fallbacks (parse / breakdown / insights)
  src/db.js      SQLite schema, indexes, constraints (the only file that knows the DB)
```

## REST API
| Method | Path | Purpose |
|---|---|---|
| POST | /api/auth/register, /api/auth/login | Get JWT |
| GET/POST | /api/tasks | List / create |
| PATCH/DELETE | /api/tasks/:id | Update (status moves set completed_at) / delete |
| POST | /api/tasks/:id/subtasks | Add one (`title`) or many (`titles`) |
| PATCH/DELETE | /api/subtasks/:id | Toggle / remove |
| GET | /api/stats | Counts, overdue, delivered this week |
| POST | /api/ai/parse, /breakdown, /insights | AI features (rate limited 20/min/user) |

## Scalability notes
- Stateless API (JWT): scale horizontally behind a load balancer.
- DB access is isolated in `db.js` and uses indexed queries (`user_id, status, position`); migrate SQLite → Postgres by swapping the driver and SQL placeholders.
- AI calls are isolated, timeout-safe and fall back gracefully; the in-memory rate limiter is the first thing to move to Redis.
- Next steps: pagination on `/tasks`, WebSocket live sync, team workspaces, background job queue for AI, refresh tokens.

## Deploy
Any Node host (Render, Railway, Fly): build command `npm install && npm run build`, start command `npm start`, set `JWT_SECRET` and (optionally) `ANTHROPIC_API_KEY`. Use a persistent disk and `DB_PATH` for SQLite.
