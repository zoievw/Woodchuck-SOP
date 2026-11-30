// Private HR documents. Every request needs the HR passcode (X-Passcode == HR_PASSCODE).
//   GET            list documents
//   GET ?file=name download one
//   POST           upload (raw bytes, X-Filename header)
//   DELETE ?file=  delete one
import { get, put, list, del } from '@vercel/blob';

const PREFIX = 'hr-docs/';
const ATTEMPTS_FILE = 'hr-docs-attempts.json';
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_FAILS = 10;
const WINDOW_MS = 15 * 60 * 1000;
const ALLOWED = /\.(pdf|docx?|xlsx?|pptx?|csv|txt|png|jpe?g)$/i;

async function recentFails() {
  const r = await get(ATTEMPTS_FILE, { access: 'private', useCache: false });
  if (!r || r.statusCode !== 200 || !r.stream) return [];
  try {
    const d = JSON.parse(await new Response(r.stream).text());
    return (d.fails || []).filter(t => Date.now() - t < WINDOW_MS);
  } catch { return []; }
}

async function recordFail(fails) {
  await put(ATTEMPTS_FILE, JSON.stringify({ fails: [...fails, Date.now()] }), {
    access: 'private', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json',
  });
}

function cleanName(raw) {
  return String(raw || '')
    .replace(/[\\/]+/g, '-')
    .replace(/[\u0000-\u001f<>:"|?*#%]+/g, '')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 150);
}

async function rawBody(req) {
  if (Buffer.isBuffer(req.body)) return req.body;
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BYTES) break;
    chunks.push(c);
  }
  return size > MAX_BYTES ? null : Buffer.concat(chunks);
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const required = process.env.HR_PASSCODE;
  if (!required) {
    res.status(403).json({ error: 'Private HR documents are not switched on yet (HR_PASSCODE is not set in Vercel).' });
    return;
  }
  try {
    const fails = await recentFails();
    if (fails.length >= MAX_FAILS) {
      res.status(429).json({ error: 'Too many wrong passcode tries. Please wait 15 minutes.' });
      return;
    }
    const provided = req.headers['x-passcode'] || '';
    if (provided !== required) {
      if (provided) await recordFail(fails);
      res.status(401).json({ error: 'Incorrect passcode.' });
      return;
    }

    const file = req.query && req.query.file ? cleanName(req.query.file) : '';

    if (req.method === 'GET' && !file) {
      const { blobs } = await list({ prefix: PREFIX, limit: 1000 });
      const docs = blobs
        .map(b => ({ name: b.pathname.slice(PREFIX.length), size: b.size, uploaded: b.uploadedAt }))
        .sort((a, b) => a.name.localeCompare(b.name));
      res.status(200).json({ docs });
      return;
    }

    if (req.method === 'GET') {
      const r = await get(PREFIX + file, { access: 'private', useCache: false });
      if (!r || r.statusCode !== 200 || !r.stream) {
        res.status(404).json({ error: 'File not found.' });
        return;
      }
      const buf = Buffer.from(await new Response(r.stream).arrayBuffer());
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(file));
      res.status(200).send(buf);
      return;
    }

    if (req.method === 'POST') {
      let name = '';
      try { name = cleanName(decodeURIComponent(req.headers['x-filename'] || '')); } catch { name = ''; }
      if (!name || !ALLOWED.test(name)) {
        res.status(400).json({ error: 'Please upload a PDF, Word, Excel, PowerPoint, text, or image file.' });
        return;
      }
      const body = await rawBody(req);
      if (!body || body.length > MAX_BYTES) {
        res.status(413).json({ error: 'That file is larger than 4 MB.' });
        return;
      }
      if (!body.length) {
        res.status(400).json({ error: 'That file is empty.' });
        return;
      }
      const existing = await list({ prefix: PREFIX + name, limit: 10 });
      if (existing.blobs.some(b => b.pathname === PREFIX + name)) {
        res.status(409).json({ error: 'A file with that name already exists. Delete it first or rename the new one.' });
        return;
      }
      await put(PREFIX + name, body, {
        access: 'private', addRandomSuffix: false, contentType: 'application/octet-stream',
      });
      res.status(200).json({ ok: true, name });
      return;
    }

    if (req.method === 'DELETE' && file) {
      const found = await list({ prefix: PREFIX + file, limit: 10 });
      const match = found.blobs.find(b => b.pathname === PREFIX + file);
      if (!match) {
        res.status(404).json({ error: 'File not found.' });
        return;
      }
      await del(match.url);
      res.status(200).json({ ok: true });
      return;
    }

    res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    res.status(500).json({ error: 'Something went wrong.', detail: String(e && e.message || e) });
  }
}
