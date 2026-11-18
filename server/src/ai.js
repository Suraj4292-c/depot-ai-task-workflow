// AI service. Uses Claude when ANTHROPIC_API_KEY is set; otherwise falls back to a
// deterministic local engine so the app always works (and is testable offline).
const KEY = () => process.env.ANTHROPIC_API_KEY;
const MODEL = () => process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-5';

async function ask(system, user) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': KEY(), 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: MODEL(), max_tokens: 700, system, messages: [{ role: 'user', content: user }] }),
  });
  if (!r.ok) throw new Error(`Claude API ${r.status}`);
  const j = await r.json();
  return j.content.map((c) => c.text || '').join('');
}
const json = (t) => JSON.parse(t.match(/[\[{][\s\S]*[\]}]/)[0]);
const iso = (d) => d.toISOString().slice(0, 10);

// ---------- local fallbacks ----------
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
export function localParse(text, now = new Date()) {
  let t = ` ${text.trim()} `;
  let priority = 'medium';
  if (/\b(urgent|asap|critical|important|high priority)\b/i.test(t)) priority = 'high';
  else if (/\b(someday|maybe|low priority|whenever|later)\b/i.test(t)) priority = 'low';
  let due = null;
  const d = new Date(now);
  const strip = (re) => { t = t.replace(re, ' '); };
  let m;
  if (/\btoday\b/i.test(t)) { due = iso(d); strip(/\btoday\b/i); }
  else if (/\btomorrow\b/i.test(t)) { d.setDate(d.getDate() + 1); due = iso(d); strip(/\btomorrow\b/i); }
  else if (/\bnext week\b/i.test(t)) { d.setDate(d.getDate() + 7); due = iso(d); strip(/\bnext week\b/i); }
  else if ((m = t.match(/\bin (\d+) days?\b/i))) { d.setDate(d.getDate() + +m[1]); due = iso(d); strip(m[0]); }
  else if ((m = t.match(new RegExp(`\\b(?:by |on |next )?(${DAYS.join('|')})\\b`, 'i')))) {
    const diff = ((DAYS.indexOf(m[1].toLowerCase()) - d.getDay() + 7) % 7) || 7;
    d.setDate(d.getDate() + diff); due = iso(d); strip(m[0]);
  }
  strip(/\b(urgent|asap|critical|high priority|low priority|priority)\b/i);
  const title = t.replace(/\s+/g, ' ').replace(/^[\s,.-]+|[\s,.-]+$/g, '');
  return { title: title ? title[0].toUpperCase() + title.slice(1) : text.trim(), priority, due };
}
export function localBreakdown(title) {
  return [`Define what "done" looks like for: ${title}`, 'Gather the inputs and people needed', 'Produce a first version', 'Review it and fix the gaps', 'Ship it and tell whoever is waiting'];
}
export function localInsights(s) {
  const lines = [`You have ${s.todo + s.doing} open parcels and have delivered ${s.doneWeek} in the last 7 days.`];
  if (s.overdue) lines.push(`${s.overdue} ${s.overdue === 1 ? 'is' : 'are'} overdue: clear these first.`);
  if (s.doing > 4) lines.push(`${s.doing} are in transit at once. Finish a few before pulling more in.`);
  if (s.highOpen) lines.push(`${s.highOpen} high-priority item${s.highOpen > 1 ? 's' : ''} still open.`);
  if (lines.length === 1) lines.push('Nothing is stuck. Keep the lanes moving.');
  return lines.join(' ');
}

// ---------- public API ----------
async function withFallback(fn, fallback) {
  if (!KEY()) return { source: 'local', ...(await fallback()) };
  try { return { source: 'claude', ...(await fn()) }; }
  catch (e) { console.warn('AI fallback:', e.message); return { source: 'local', ...(await fallback()) }; }
}

export const parseTask = (text) => withFallback(
  async () => {
    const out = json(await ask(
      `Today is ${iso(new Date())}. Turn the user's note into one task. Reply ONLY with JSON: {"title":string,"priority":"low"|"medium"|"high","due":"YYYY-MM-DD"|null}.`, text));
    return { title: String(out.title).slice(0, 200), priority: ['low', 'medium', 'high'].includes(out.priority) ? out.priority : 'medium', due: /^\d{4}-\d{2}-\d{2}$/.test(out.due) ? out.due : null };
  },
  async () => localParse(text));

export const breakdown = (title, notes = '') => withFallback(
  async () => ({ steps: json(await ask('Break the task into 3-6 short, concrete subtasks. Reply ONLY with a JSON array of strings.', `${title}\n${notes}`)).map((s) => String(s).slice(0, 160)).slice(0, 8) }),
  async () => ({ steps: localBreakdown(title) }));

export const insights = (stats, tasks) => withFallback(
  async () => ({ text: (await ask('You are a calm operations coach. In under 60 words, summarise workload health and recommend the single next action. Plain text, no lists.', JSON.stringify({ stats, open: tasks.slice(0, 25) }))).trim() }),
  async () => ({ text: localInsights(stats) }));
