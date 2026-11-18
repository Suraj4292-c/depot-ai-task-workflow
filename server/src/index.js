import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import { router } from './routes.js';

export const app = express();
app.use(cors());
app.use(express.json({ limit: '50kb' }));
app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.use('/api', router);

// Serve the built React app in production (single deployable unit)
const dist = path.resolve('../client/dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err, _req, res, _next) => {
  if (!err.status) console.error(err);
  res.status(err.status || 500).json({ error: err.status ? err.message : 'Something went wrong on our side' });
});

if (process.env.NODE_ENV !== 'test') {
  const port = process.env.PORT || 3001;
  app.listen(port, () => console.log(`Depot API on http://localhost:${port}`));
}
