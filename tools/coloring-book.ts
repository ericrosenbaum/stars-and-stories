/**
 * Coloring-book workshop: a local web GUI for designing the printed coloring book.
 *   npm run coloring-book        then open http://localhost:4322/
 *
 * Pages tab: write a brief, pick characters, add reference photos, see or
 * rewrite the exact prompt, generate versions, change one with a prompt of your
 * own or move / resize / erase pieces by hand, test-color it,
 * place the picture and caption on the sheet, and choose the version that goes
 * in the book. Book tab: order the pages, set trim/margins/captions and the house
 * style, preview the print layout, export a print-ready PDF.
 *
 * Design notes (shared with studio.ts):
 * - No framework; durable state is the filesystem (lib/coloring.ts), so the
 *   agent can also write page.json briefs directly and they show up here.
 * - Jobs are in-memory and may run in parallel (several pages can generate at
 *   once); SSE only signals "state changed" and clients re-fetch /api/state.
 * - Binds to localhost only. FAKE_GEMINI=1 stubs the paid image calls.
 * - Env: COLORING_PORT (default 4322).
 */
import 'dotenv/config';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { TOOLS_DIR, SITE_MEDIA_CHARACTERS_DIR } from './lib/paths.ts';
import {
  CB_EXPORTS_DIR, COLORING_MODEL_NAME,
  loadBook, saveBook, loadPage, loadPages, savePage, createPage, deletePage, deleteVersion,
  loadCast, composePrompt, composeEdit, addVersion, generateVersions, editVersion, versionPath,
  addRef, updateRef, deleteRef, refPath,
  buildSheets, renderSheet, sheetGeometry, cleanLayout, exportPdf,
  type Book, type Page,
} from './lib/coloring.ts';

const PORT = Number(process.env.COLORING_PORT || 4322);
const INDEX_HTML = path.join(TOOLS_DIR, 'coloring', 'index.html');
const CAST_SIZE = 60; // how many of the most-told characters the cast list offers

// ---------------------------------------------------------------------------
// Jobs + SSE
// ---------------------------------------------------------------------------

interface Job {
  id: string;
  kind: 'generate' | 'edit' | 'export';
  pageId?: string;
  label: string;
  status: 'running' | 'done' | 'error';
  error?: string;
  result?: unknown;
  startedAt: number;
}

const jobs = new Map<string, Job>();
const sseClients = new Set<http.ServerResponse>();
let rev = 0; // bumped on every change; clients use it to bust preview caches
const sheetCache = new Map<string, Buffer>();

function changed(): void {
  rev++;
  sheetCache.clear();
  for (const res of sseClients) res.write('event: state\ndata: {}\n\n');
}

setInterval(() => {
  for (const res of sseClients) res.write(': ping\n\n');
}, 25000).unref();

function startJob(kind: Job['kind'], pageId: string | undefined, label: string, fn: (job: Job) => Promise<unknown>): Job {
  const job: Job = { id: crypto.randomUUID(), kind, pageId, label, status: 'running', startedAt: Date.now() };
  jobs.set(job.id, job);
  changed();
  void (async () => {
    try {
      job.result = await fn(job);
      job.status = 'done';
      // Finished generations speak for themselves (new versions appear); keep only exports and errors around.
      if (kind !== 'export') jobs.delete(job.id);
    } catch (e: any) {
      job.status = 'error';
      job.error = e?.message || String(e);
      console.error(`[${kind}] failed: ${job.error}`);
    }
    changed();
  })();
  return job;
}

// ---------------------------------------------------------------------------
// HTTP plumbing
// ---------------------------------------------------------------------------

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readBody(req: http.IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new Error('Request body too large');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

async function readJson(req: http.IncomingMessage): Promise<any> {
  const body = await readBody(req, 1024 * 1024);
  return body.length ? JSON.parse(body.toString('utf8')) : {};
}

function sendImage(res: http.ServerResponse, data: Buffer, type: string, cache = true): void {
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': cache ? 'max-age=31536000, immutable' : 'no-store' });
  res.end(data);
}

const clampCount = (n: unknown) => Math.min(4, Math.max(1, Math.round(Number(n) || 3)));

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

function state() {
  const book = loadBook();
  const pages = loadPages(book);
  const featured = new Set(pages.flatMap((p) => p.characters));
  const all = loadCast();
  // The most-told characters, plus anyone already on a page.
  const cast = all.filter((c, i) => i < CAST_SIZE || featured.has(c.id) || c.hasRef);
  return {
    rev,
    book,
    pages,
    cast,
    sheets: buildSheets(book, pages).map((s, i) => (s.kind === 'art' ? { ...s, geo: sheetGeometry(book, pages.find((p) => p.id === s.pageId), i) } : s)),
    jobs: [...jobs.values()],
    exports: fs.existsSync(CB_EXPORTS_DIR)
      ? fs.readdirSync(CB_EXPORTS_DIR).filter((f) => f.endsWith('.pdf')).sort().reverse().slice(0, 5)
      : [],
    fake: !!process.env.FAKE_GEMINI && process.env.FAKE_GEMINI !== '0',
    model: COLORING_MODEL_NAME,
  };
}

const BOOK_FIELDS: (keyof Book)[] = ['title', 'subtitle', 'belongsTo', 'titlePage', 'trimIn', 'marginIn', 'gutterIn', 'bleedIn', 'singleSided', 'captions', 'font', 'imageSize', 'style', 'styleAnchors', 'pages'];
const PAGE_FIELDS: (keyof Page)[] = ['title', 'caption', 'characters', 'brief', 'detail', 'background', 'customPrompt', 'done', 'selected'];

function patch<T extends object>(target: T, body: any, fields: (keyof T)[]): void {
  for (const f of fields) if (body[f] !== undefined) (target as any)[f] = body[f];
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  const p = url.pathname;
  const seg = p.split('/').filter(Boolean).map(decodeURIComponent);
  const m = req.method;

  try {
    if (m === 'GET' && p === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      fs.createReadStream(INDEX_HTML).pipe(res);
      return;
    }
    if (m === 'GET' && p === '/api/state') return sendJson(res, 200, state());
    if (m === 'GET' && p === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write(': connected\nretry: 2000\n\n');
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    // Version image: /img/<pageId>/<n>[?w=<thumb width>]
    if (m === 'GET' && seg[0] === 'img' && seg.length === 3) {
      const page = loadPage(seg[1]);
      const v = page?.versions.find((x) => x.n === Number(seg[2]));
      if (!page || !v) return sendJson(res, 404, { error: 'Not found' });
      const w = Number(url.searchParams.get('w'));
      const file = versionPath(page.id, v);
      if (w > 0) return sendImage(res, await sharp(file).resize(Math.min(w, 1200)).webp({ quality: 80 }).toBuffer(), 'image/webp');
      return sendImage(res, fs.readFileSync(file), 'image/png');
    }
    // A page's reference photo: /ref/<pageId>/<file>[?w=<thumb width>]
    if (m === 'GET' && seg[0] === 'ref' && seg.length === 3) {
      const ref = loadPage(seg[1])?.refs?.find((r) => r.file === seg[2]);
      if (!ref) return sendJson(res, 404, { error: 'Not found' });
      const w = Number(url.searchParams.get('w'));
      const file = refPath(seg[1], ref.file);
      if (w > 0) return sendImage(res, await sharp(file).resize(Math.min(w, 1200)).webp({ quality: 80 }).toBuffer(), 'image/webp');
      return sendImage(res, fs.readFileSync(file), 'image/jpeg');
    }
    // Character portrait (the site's optimized webp).
    if (m === 'GET' && seg[0] === 'char' && seg.length === 2 && /^[A-Za-z0-9_-]+$/.test(seg[1])) {
      const file = path.join(SITE_MEDIA_CHARACTERS_DIR, `${seg[1]}.webp`);
      if (!fs.existsSync(file)) return sendJson(res, 404, { error: 'Not found' });
      return sendImage(res, fs.readFileSync(file), 'image/webp');
    }
    // Print-layout preview of one physical page: /sheet/<index>?w=<px>&rev=<rev>
    if (m === 'GET' && seg[0] === 'sheet' && seg.length === 2) {
      const book = loadBook();
      const pages = loadPages(book);
      const sheets = buildSheets(book, pages);
      const i = Number(seg[1]);
      if (!sheets[i]) return sendJson(res, 404, { error: 'Not found' });
      const w = Math.min(1600, Math.max(100, Number(url.searchParams.get('w')) || 400));
      const key = `${i}:${w}`;
      let buf = sheetCache.get(key);
      if (!buf) {
        const dpi = w / (book.trimIn.w + 2 * book.bleedIn);
        buf = await (await renderSheet(book, pages, sheets, i, dpi)).webp({ quality: 82 }).toBuffer();
        sheetCache.set(key, buf);
      }
      return sendImage(res, buf, 'image/webp', false);
    }
    if (m === 'GET' && seg[0] === 'exports' && seg.length === 2 && /^[a-z0-9_-]+\.pdf$/.test(seg[1])) {
      const file = path.join(CB_EXPORTS_DIR, seg[1]);
      if (!fs.existsSync(file)) return sendJson(res, 404, { error: 'Not found' });
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store' });
      fs.createReadStream(file).pipe(res);
      return;
    }

    if (m === 'GET' && seg[0] === 'api' && seg[1] === 'prompt' && seg.length === 3) {
      const page = loadPage(seg[2]);
      if (!page) return sendJson(res, 404, { error: 'Not found' });
      const { prompt, attached } = composePrompt(loadBook(), page);
      return sendJson(res, 200, { prompt, attached });
    }

    if (m === 'POST' && p === '/api/book') {
      const book = loadBook();
      patch(book, await readJson(req), BOOK_FIELDS);
      saveBook(book);
      changed();
      return sendJson(res, 200, {});
    }
    if (m === 'POST' && p === '/api/pages') {
      const page = createPage(await readJson(req));
      changed();
      return sendJson(res, 200, { id: page.id });
    }
    if (m === 'POST' && p === '/api/export') {
      if ([...jobs.values()].some((j) => j.kind === 'export' && j.status === 'running')) return sendJson(res, 409, { error: 'An export is already running.' });
      for (const j of [...jobs.values()]) if (j.kind === 'export') jobs.delete(j.id);
      const job = startJob('export', undefined, 'Exporting PDF…', async (job) => {
        const r = await exportPdf((msg) => {
          job.label = msg;
          for (const c of sseClients) c.write('event: state\ndata: {}\n\n');
        });
        return { ...r, file: path.basename(r.file) };
      });
      return sendJson(res, 202, { jobId: job.id });
    }
    if (m === 'POST' && seg[0] === 'api' && seg[1] === 'jobs' && seg[3] === 'dismiss') {
      jobs.delete(seg[2]);
      changed();
      return sendJson(res, 200, {});
    }

    // /api/pages/<id>[/<action>[/<n>]]
    if (seg[0] === 'api' && seg[1] === 'pages' && seg[2]) {
      const page = loadPage(seg[2]);
      if (!page) return sendJson(res, 404, { error: `No page "${seg[2]}"` });
      const action = seg[3];

      if (m === 'POST' && !action) {
        const body = await readJson(req);
        if (body.selected !== undefined && body.selected !== null && !page.versions.some((v) => v.n === body.selected)) {
          return sendJson(res, 400, { error: `No version ${body.selected}` });
        }
        patch(page, body, PAGE_FIELDS);
        if (body.layout !== undefined) page.layout = cleanLayout(body.layout);
        if (!page.caption) delete page.caption; // cleared: fall back to the title
        if (typeof page.customPrompt !== 'string' || !page.customPrompt.trim()) delete page.customPrompt; // cleared: back to the automatic prompt
        savePage(page);
        changed();
        return sendJson(res, 200, {});
      }
      if (m === 'DELETE' && !action) {
        deletePage(page.id);
        changed();
        return sendJson(res, 200, {});
      }
      if (m === 'POST' && action === 'generate') {
        const count = clampCount((await readJson(req)).count);
        const job = startJob('generate', page.id, `Drawing ${count} version${count > 1 ? 's' : ''}…`, () => generateVersions(page.id, count));
        return sendJson(res, 202, { jobId: job.id });
      }
      if (m === 'POST' && action === 'edit') {
        const body = await readJson(req);
        const n = Number(body.version);
        const instruction = String(body.instruction || '').trim();
        if (!page.versions.some((v) => v.n === n)) return sendJson(res, 400, { error: `No version ${body.version}` });
        if (!instruction) return sendJson(res, 400, { error: 'Say what to change.' });
        const count = clampCount(body.count);
        const opts = { exact: !!body.exact, chars: !!body.chars, photos: !!body.photos };
        const job = startJob('edit', page.id, `Redrawing v${n}…`, () => editVersion(page.id, n, instruction, count, opts));
        return sendJson(res, 202, { jobId: job.id });
      }
      // What an edit would send, without sending it.
      if (m === 'POST' && action === 'edit-prompt') {
        const body = await readJson(req);
        const n = Number(body.version);
        if (!page.versions.some((v) => v.n === n)) return sendJson(res, 400, { error: `No version ${body.version}` });
        const c = composeEdit(page, n, String(body.instruction || ''), { exact: !!body.exact, chars: !!body.chars, photos: !!body.photos });
        return sendJson(res, 200, { prompt: c.preamble ? `${c.preamble}\n\n${c.prompt}` : c.prompt, attached: c.attached });
      }
      if (m === 'POST' && action === 'refs' && !seg[4]) {
        const ref = await addRef(page.id, await readBody(req, 40 * 1024 * 1024));
        changed();
        return sendJson(res, 200, { file: ref.file });
      }
      if (m === 'POST' && action === 'refs' && seg[4]) {
        updateRef(page.id, seg[4], await readJson(req));
        changed();
        return sendJson(res, 200, {});
      }
      if (m === 'DELETE' && action === 'refs' && seg[4]) {
        deleteRef(page.id, seg[4]);
        changed();
        return sendJson(res, 200, {});
      }
      if (m === 'POST' && action === 'import') {
        const image = await readBody(req, 40 * 1024 * 1024);
        await sharp(image).metadata(); // rejects anything that is not an image
        const v = await addVersion(page.id, image, { kind: 'import', prompt: '' });
        changed();
        return sendJson(res, 200, { n: v.n });
      }
      // A version edited by hand in the browser (pieces moved / resized / erased): the PNG is the body.
      if (m === 'POST' && action === 'adjust') {
        const parent = Number(url.searchParams.get('parent'));
        if (!page.versions.some((v) => v.n === parent)) return sendJson(res, 400, { error: `No version ${parent}` });
        const image = await readBody(req, 80 * 1024 * 1024);
        await sharp(image).metadata();
        const v = await addVersion(page.id, image, { kind: 'adjust', prompt: '', parent });
        changed();
        return sendJson(res, 200, { n: v.n });
      }
      if (m === 'DELETE' && action === 'versions' && seg[4]) {
        deleteVersion(page.id, Number(seg[4]));
        changed();
        return sendJson(res, 200, {});
      }
    }

    sendJson(res, 404, { error: 'Not found' });
  } catch (e: any) {
    console.error(`[coloring-book] ${m} ${p} failed:`, e);
    if (!res.headersSent) sendJson(res, 500, { error: e?.message || String(e) });
    else res.end();
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`\nColoring-book workshop:  http://localhost:${PORT}/\n`);
});
