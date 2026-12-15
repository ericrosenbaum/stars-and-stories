/**
 * The coloring book: data model, prompt composition, colorability checks,
 * print rendering and PDF export. Driven by the workshop GUI
 * (`npm run coloring-book`, tools/coloring-book.ts).
 *
 * On disk (content/coloring-book/):
 *   book.json                 settings + page order (committed)
 *   pages/<id>/page.json      one page: brief, characters, version history (committed)
 *   pages/<id>/v-<n>.png      every generated / edited / imported version (gitignored)
 *   pages/<id>/ref-*.jpg      reference photos added to the page (gitignored)
 *   exports/*.pdf             print-ready PDFs (gitignored)
 *   .trash/                   deleted pages and versions (gitignored; nothing is hard-deleted)
 *
 * Like header images, a version only goes "in the book" by the user's explicit
 * choice (page.selected); generating never changes the selection.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { CONTENT_DIR, CONTENT_CHARACTERS, findCharacterImage, ensureDir } from './paths.ts';
import { generateImageFromPrompt, type RefImage, type FrameRef } from './gemini.ts';

export const CB_DIR = path.join(CONTENT_DIR, 'coloring-book');
export const CB_PAGES_DIR = path.join(CB_DIR, 'pages');
export const CB_EXPORTS_DIR = path.join(CB_DIR, 'exports');
const CB_TRASH_DIR = path.join(CB_DIR, '.trash');
const BOOK_JSON = path.join(CB_DIR, 'book.json');

/** The coloring book ALWAYS draws with this model, whatever GEMINI_IMAGE_MODEL says. */
export const COLORING_MODEL = 'gemini-nano-banana-3';
export const COLORING_MODEL_NAME = 'Nano Banana 3';

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

export type Detail = 'simple' | 'medium' | 'detailed';
export type Background = 'none' | 'accents' | 'scene';

export interface Book {
  title: string;
  subtitle: string;
  /** Printed on the title page after "This book belongs to"; empty = a line to write on. */
  belongsTo: string;
  titlePage: boolean;
  /** Trim size in inches. */
  trimIn: { w: number; h: number };
  marginIn: number;
  /** Extra margin on the binding edge. */
  gutterIn: number;
  /** 0 for none, 0.125 for printers that want bleed on every page. */
  bleedIn: number;
  /** Art on right-hand pages only, backs left blank (markers bleed through). */
  singleSided: boolean;
  captions: boolean;
  font: string;
  /** Generation size: '2K' (drafting, upscaled for print) or '4K'. */
  imageSize: string;
  /** The house style, sent with every generation. */
  style: string;
  /** Page ids whose chosen version is attached as a style reference. */
  styleAnchors: string[];
  /** Page order. */
  pages: string[];
}

export interface Checks {
  /** % of the page that is ink. */
  ink: number;
  /** % of the page that is mid-gray (shading). */
  gray: number;
  /** % of the page inside solid black areas. */
  solid: number;
  /** Enclosed areas to color. */
  regions: number;
  /** Areas too small for a crayon. */
  tiny: number;
  /** The model drew in color (it was desaturated on save). */
  color: boolean;
  /** A line runs along the image edge (usually a stray frame). */
  edgeLine: boolean;
  warnings: string[];
}

export interface Version {
  n: number;
  file: string;
  /** 'adjust' = pieces moved / resized / erased by hand in the workshop; no model involved. */
  kind: 'generate' | 'edit' | 'import' | 'adjust';
  prompt: string;
  instruction?: string;
  parent?: number;
  /** The images sent with the prompt, in the order the prompt numbers them. */
  attached?: string[];
  model?: string;
  createdAt: string;
  checks: Checks;
}

/** A reference picture (usually a photo) the user added to a page. */
export interface PageRef {
  file: string;
  /** What it shows / how to use it; goes into the prompt. */
  note: string;
  /** Sent with new drawings of the page. */
  use: boolean;
}

export type CaptionPlace = 'below' | 'above' | 'over' | 'none';

/**
 * Where things sit on the printed sheet. Purely a print-time placement: the
 * drawing itself is never touched. Offsets are fractions of the content-box width.
 */
export interface Layout {
  /** below / above reserve a strip for the caption; over prints it on the picture; none drops it. */
  capPlace?: CaptionPlace;
  capSize?: number;
  capX?: number;
  capY?: number;
  artScale?: number;
  artX?: number;
  artY?: number;
}

const clamp = (v: unknown, lo: number, hi: number, dflt: number) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.min(hi, Math.max(lo, Number(v))) : dflt);

/** Validate a layout from the GUI; undefined when it is all defaults. */
export function cleanLayout(input: any): Layout | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const out: Layout = {};
  if (['above', 'over', 'none'].includes(input.capPlace)) out.capPlace = input.capPlace;
  const num = (k: Exclude<keyof Layout, 'capPlace'>, lo: number, hi: number, dflt: number) => {
    const v = Math.round(clamp(input[k], lo, hi, dflt) * 10000) / 10000;
    if (v !== dflt) out[k] = v;
  };
  num('capSize', 0.4, 3, 1);
  num('capX', -1.5, 1.5, 0);
  num('capY', -2, 2, 0);
  num('artScale', 0.2, 2.5, 1);
  num('artX', -1.5, 1.5, 0);
  num('artY', -2, 2, 0);
  return Object.keys(out).length ? out : undefined;
}

export interface Page {
  id: string;
  title: string;
  /** Printed under the art when the book has captions on; falls back to the title. */
  caption?: string;
  layout?: Layout;
  /** Character ids from content/characters.json. */
  characters: string[];
  brief: string;
  detail: Detail;
  background: Background;
  refs?: PageRef[];
  /** A prompt written by hand: when set it is sent as is, instead of the one composed from the brief. */
  customPrompt?: string;
  done: boolean;
  /** The version that goes in the book — only ever set by the user. */
  selected: number | null;
  nextVersion: number;
  versions: Version[];
}

export const DEFAULT_STYLE =
  "A page from a children's coloring book: black line art on a pure white background. Bold, clean, smooth outlines of even weight, like a thick marker. Every shape is fully closed so it can be colored in, with large open areas of white. Friendly, rounded, cute cartoon drawing with big expressive eyes. No shading, no gray tones, no hatching or cross-hatching, no textures, no solid black areas except tiny details like pupils. No color. No text, letters, numbers, signature, border or frame. Portrait page with one clear subject, centered and large, the whole figure visible with a comfortable white margin on every side.";

const DETAIL_TEXT: Record<Detail, string> = {
  simple: 'Level of detail: very simple, for a young child — big chunky shapes, few lines, no small fiddly areas.',
  medium: 'Level of detail: moderate — clear large shapes with a handful of smaller details (buttons, whiskers, a pattern or two) to make it fun to color.',
  detailed: 'Level of detail: rich — plenty of patterns and small features to color, but every area still clearly enclosed and big enough for a colored pencil.',
};

const BACKGROUND_TEXT: Record<Background, string> = {
  none: 'Background: none at all — plain white behind the subject.',
  accents: 'Background: plain white, with only a few simple floating accents around the subject (such as outlined stars, sparkles or bubbles) and at most a single ground line.',
  scene: 'Background: a simple setting drawn in the same bold outlines, made of a few large colorable shapes — never busy, the subject stays clearly dominant.',
};

const DEFAULT_BOOK: Book = {
  title: "Izzy's Stars & Stories Coloring Book",
  subtitle: '',
  belongsTo: 'Izzy',
  titlePage: true,
  trimIn: { w: 8.5, h: 11 },
  marginIn: 0.5,
  gutterIn: 0.25,
  bleedIn: 0,
  singleSided: true,
  captions: true,
  font: 'Arial Rounded MT Bold',
  imageSize: '2K',
  style: DEFAULT_STYLE,
  styleAnchors: [],
  pages: [],
};

export function loadBook(): Book {
  if (!fs.existsSync(BOOK_JSON)) return structuredClone(DEFAULT_BOOK);
  return { ...structuredClone(DEFAULT_BOOK), ...JSON.parse(fs.readFileSync(BOOK_JSON, 'utf8')) };
}

export function saveBook(book: Book): void {
  ensureDir(CB_DIR);
  fs.writeFileSync(BOOK_JSON, JSON.stringify(book, null, 2) + '\n');
}

const pageDir = (id: string) => path.join(CB_PAGES_DIR, id);
const pageJson = (id: string) => path.join(pageDir(id), 'page.json');
export const versionPath = (id: string, v: Version) => path.join(pageDir(id), v.file);

export function loadPage(id: string): Page | null {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id) || !fs.existsSync(pageJson(id))) return null;
  return JSON.parse(fs.readFileSync(pageJson(id), 'utf8'));
}

export function savePage(page: Page): void {
  ensureDir(pageDir(page.id));
  fs.writeFileSync(pageJson(page.id), JSON.stringify(page, null, 2) + '\n');
}

/** Every page, in book order (pages missing from the order are appended). */
export function loadPages(book: Book): Page[] {
  const onDisk = fs.existsSync(CB_PAGES_DIR) ? fs.readdirSync(CB_PAGES_DIR).filter((d) => fs.existsSync(pageJson(d))) : [];
  const ids = [...book.pages.filter((id) => onDisk.includes(id)), ...onDisk.filter((id) => !book.pages.includes(id))];
  return ids.map((id) => loadPage(id)).filter((p): p is Page => !!p);
}

export function createPage(input: Partial<Pick<Page, 'title' | 'characters' | 'brief' | 'detail' | 'background'>>): Page {
  const book = loadBook();
  const title = (input.title || '').trim() || 'Untitled page';
  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'page';
  let id = base;
  for (let i = 2; fs.existsSync(pageDir(id)); i++) id = `${base}-${i}`;
  const page: Page = {
    id,
    title,
    characters: input.characters ?? [],
    brief: input.brief ?? '',
    detail: input.detail ?? 'medium',
    background: input.background ?? 'accents',
    done: false,
    selected: null,
    nextVersion: 1,
    versions: [],
  };
  savePage(page);
  book.pages = [...book.pages.filter((p) => p !== id), id];
  saveBook(book);
  return page;
}

function trash(src: string, name: string): void {
  if (!fs.existsSync(src)) return;
  ensureDir(CB_TRASH_DIR);
  fs.renameSync(src, path.join(CB_TRASH_DIR, `${new Date().toISOString().replace(/[:.]/g, '-')}_${name}`));
}

/** Pages are moved to .trash/, never hard-deleted. */
export function deletePage(id: string): void {
  if (!loadPage(id)) throw new Error(`No page "${id}"`);
  trash(pageDir(id), id);
  const book = loadBook();
  book.pages = book.pages.filter((p) => p !== id);
  book.styleAnchors = book.styleAnchors.filter((p) => p !== id);
  saveBook(book);
}

const REF_FILE = /^ref-[a-z0-9]+\.jpg$/;
export const refPath = (id: string, file: string) => path.join(pageDir(id), file);

async function readablePhoto(image: Buffer): Promise<Buffer> {
  try {
    return await sharp(image).rotate().resize(2048, 2048, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#fff' }).jpeg({ quality: 90 }).toBuffer();
  } catch {
    throw new Error('That photo could not be read (iPhone HEIC photos often cannot). Export it as a JPEG or PNG and add it again.');
  }
}

/** Add a reference picture to a page (stored upright, as a JPEG no larger than the model needs). */
export async function addRef(pageId: string, image: Buffer): Promise<PageRef> {
  const jpeg = await readablePhoto(image);
  const page = loadPage(pageId);
  if (!page) throw new Error(`No page "${pageId}"`);
  const ref: PageRef = { file: `ref-${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}.jpg`, note: '', use: true };
  fs.writeFileSync(refPath(pageId, ref.file), jpeg);
  page.refs = [...(page.refs ?? []), ref];
  savePage(page);
  return ref;
}

export function updateRef(pageId: string, file: string, fields: { note?: unknown; use?: unknown }): void {
  const page = loadPage(pageId);
  const ref = page?.refs?.find((r) => r.file === file);
  if (!page || !ref) throw new Error(`No reference "${file}" on page "${pageId}"`);
  if (fields.note !== undefined) ref.note = String(fields.note).trim();
  if (fields.use !== undefined) ref.use = !!fields.use;
  savePage(page);
}

export function deleteRef(pageId: string, file: string): void {
  const page = loadPage(pageId);
  if (!page || !REF_FILE.test(file) || !page.refs?.some((r) => r.file === file)) throw new Error(`No reference "${file}" on page "${pageId}"`);
  trash(refPath(pageId, file), `${pageId}_${file}`);
  page.refs = page.refs.filter((r) => r.file !== file);
  if (!page.refs.length) delete page.refs;
  savePage(page);
}

export function deleteVersion(id: string, n: number): Page {
  const page = loadPage(id);
  const v = page?.versions.find((x) => x.n === n);
  if (!page || !v) throw new Error(`No version ${n} on page "${id}"`);
  trash(versionPath(id, v), `${id}_${v.file}`);
  page.versions = page.versions.filter((x) => x.n !== n);
  if (page.selected === n) page.selected = null;
  savePage(page);
  return page;
}

// ---------------------------------------------------------------------------
// Characters
// ---------------------------------------------------------------------------

export interface CastMember {
  id: string;
  name: string;
  description: string;
  stories: number;
  hasRef: boolean;
}

let castCache: { mtime: number; cast: CastMember[] } | null = null;

/** The character registry, most-told first. */
export function loadCast(): CastMember[] {
  const mtime = fs.statSync(CONTENT_CHARACTERS).mtimeMs;
  if (castCache?.mtime !== mtime) {
    const all = JSON.parse(fs.readFileSync(CONTENT_CHARACTERS, 'utf8')) as { id: string; name: string; description?: string; storyIds?: string[] }[];
    const cast = all
      .map((c) => ({ id: c.id, name: c.name, description: c.description ?? '', stories: c.storyIds?.length ?? 0, hasRef: !!findCharacterImage(c.id) }))
      .sort((a, b) => b.stories - a.stories || a.name.localeCompare(b.name));
    castCache = { mtime, cast };
  }
  return castCache.cast;
}

const EXT_MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

// No trademarked characters by name in a prompt (the house copyright rule).
const NAME_SUBSTITUTES: [RegExp, string][] = [
  [/\bMickey(?: Mouse)?\b/g, 'a cheerful cartoon mouse'],
  [/\bMinnie(?: Mouse)?\b/g, 'a friendly animated mouse'],
  [/\bWinnie the Pooh\b/g, 'a gentle honey-loving teddy bear'],
];
const sanitizeNames = (s: string) => NAME_SUBSTITUTES.reduce((t, [re, sub]) => t.replace(re, sub), s);

function firstSentence(s: string, max = 220): string {
  const m = s.match(/^.*?[.!?](?=\s|$)/s);
  const out = (m ? m[0] : s).trim();
  return out.length > max ? `${out.slice(0, max).trim()}…` : out;
}

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------

interface Composed {
  prompt: string;
  refs: RefImage[];
  /** Style-guide pages, then the page's reference photos: sent after the character references. */
  anchors: FrameRef[];
  /** Every image sent, in order, described for the user. */
  attached: string[];
}

function loadRefs(members: CastMember[]): RefImage[] {
  return members.flatMap((c) => {
    const file = findCharacterImage(c.id);
    if (!file) return [];
    return [{ data: fs.readFileSync(file).toString('base64'), mimeType: EXT_MIME[path.extname(file).toLowerCase()] || 'image/png', type: 'character', name: c.name }];
  });
}

function loadAnchors(book: Book, exceptPage: string): FrameRef[] {
  return book.styleAnchors.flatMap((id) => {
    if (id === exceptPage) return [];
    const page = loadPage(id);
    const v = page?.versions.find((x) => x.n === page.selected);
    if (!page || !v || !fs.existsSync(versionPath(id, v))) return [];
    return [{ data: fs.readFileSync(versionPath(id, v)).toString('base64'), mimeType: 'image/png', label: page.title }];
  });
}

/** The page's reference photos that are switched on. */
function loadPhotos(page: Page): FrameRef[] {
  return (page.refs ?? []).flatMap((r) => {
    const file = refPath(page.id, r.file);
    if (!r.use || !fs.existsSync(file)) return [];
    return [{ data: fs.readFileSync(file).toString('base64'), mimeType: 'image/jpeg', label: r.note }];
  });
}

const describeAttached = (refs: RefImage[], anchors: FrameRef[], photos: FrameRef[]) => [
  ...refs.map((r) => `${r.name} (character picture)`),
  ...anchors.map((a) => `${a.label} (style guide page)`),
  ...photos.map((p) => `Reference photo${p.label ? `: ${p.label}` : ''}`),
];

function attachmentNotes(refs: RefImage[], anchors: FrameRef[], photos: FrameRef[], offset: number): string[] {
  const out: string[] = [];
  const ord = (i: number) => `image ${i + 1}`;
  if (refs.length) {
    out.push(
      `Character references — ${refs.map((r, i) => `${ord(offset + i)}: ${sanitizeNames(r.name)}`).join('; ')}. ` +
        'Wherever the text says "(as in the image reference)", draw that character faithfully from their own reference — the same body shape, face, features, clothing and markings (a toy stays that kind of toy) — but redrawn as clean coloring-book outlines. Ignore the colors, shading, lighting and background of the reference photos, and never blend two characters together.',
    );
  }
  if (anchors.length) {
    out.push(
      `Style references — ${anchors.map((_, i) => ord(offset + refs.length + i)).join(', ')} ${anchors.length === 1 ? 'is a finished page' : 'are finished pages'} from this same coloring book. ` +
        'Match their line weight, level of detail and drawing style exactly, so the pages belong together. Do NOT copy their subject, pose or composition.',
    );
  }
  if (photos.length) {
    out.push(
      `Reference photos — ${photos.map((p, i) => `${ord(offset + refs.length + anchors.length + i)}${p.label ? `: ${sanitizeNames(p.label)}` : ''}`).join('; ')}. ` +
        'Use them for what the subject really looks like — its shape, proportions, features and distinguishing details — redrawn as clean coloring-book outlines. Ignore the colors, shading, lighting and background of the photos unless the text asks for them.',
    );
  }
  return out;
}

/** The automatic prompt (and attachments) for a fresh version of a page, composed from its brief. */
export function composePrompt(book: Book, page: Page): Composed {
  const cast = loadCast();
  const members = page.characters.map((id) => cast.find((c) => c.id === id)).filter((c): c is CastMember => !!c);
  const refs = loadRefs(members);
  const anchors = loadAnchors(book, page.id);
  const photos = loadPhotos(page);
  const names = members.map((c) => (c.hasRef ? `${c.name} (as in the image reference)` : c.name));
  const subject = page.brief.trim() || (names.length ? `A friendly full-body portrait of ${names.join(' and ')}.` : page.title);
  const who = members.map((c) =>
    c.hasRef ? `- ${c.name} (as in the image reference)` : `- ${c.name}: ${firstSentence(c.description) || 'invent a charming design'}`,
  );
  const prompt = [
    ...attachmentNotes(refs, anchors, photos, 0),
    `Draw: ${subject}`,
    ...(who.length ? ['Characters in the picture:', ...who] : []),
    book.style.trim(),
    DETAIL_TEXT[page.detail],
    BACKGROUND_TEXT[page.background],
  ].join('\n\n').replace(/\n\n- /g, '\n- ');
  return { prompt: sanitizeNames(prompt), refs, anchors: [...anchors, ...photos], attached: describeAttached(refs, anchors, photos) };
}

export interface EditOptions {
  /** Send the instruction as the whole prompt, with nothing added around it. */
  exact?: boolean;
  /** Also attach the page's character pictures. */
  chars?: boolean;
  /** Also attach the page's reference photos. */
  photos?: boolean;
}

/**
 * The prompt for changing version `n` (always attached first, as image 1).
 * `preamble` + `prompt` is the full text sent; `exact` leaves the preamble empty.
 */
export function composeEdit(page: Page, n: number, instruction: string, opts: EditOptions = {}): Composed & { preamble: string } {
  const cast = loadCast();
  const members = opts.chars ? page.characters.map((id) => cast.find((c) => c.id === id)).filter((c): c is CastMember => !!c && c.hasRef) : [];
  const refs = loadRefs(members);
  const photos = opts.photos ? loadPhotos(page) : [];
  const attached = [`v${n} of this page (the drawing being changed)`, ...describeAttached(refs, [], photos)];
  if (opts.exact) return { prompt: sanitizeNames(instruction.trim()), preamble: '', refs, anchors: photos, attached };
  const preamble = [
    'Image 1 is an existing coloring-book page. EDIT it: reproduce it exactly — the same subject, pose, composition, framing and line style — and change ONLY what the instruction below asks for.',
    ...attachmentNotes(refs, [], photos, 1),
    'The result must stay a clean coloring page: bold black outlines on pure white, every shape closed, no shading, no gray, no color, no text.',
  ].join('\n\n');
  return { prompt: sanitizeNames(`Instruction: ${instruction.trim()}`), preamble: sanitizeNames(preamble), refs, anchors: photos, attached };
}

// ---------------------------------------------------------------------------
// Colorability checks
// ---------------------------------------------------------------------------

const CHECK_W = 720; // analysis width; ~96 px per printed inch on a 7.5in-wide art area
const TINY_AREA = 170; // px at CHECK_W ≈ a 3.5mm square in print: too small for a crayon
const SOLID_WIN = 11; // px window that must be all ink to count as a solid black area

/** Measure how colorable a line drawing is. `input` is the image as the model returned it. */
export async function analyze(input: Buffer): Promise<Checks> {
  const tint = await sharp(input).flatten({ background: '#fff' }).resize(160).removeAlpha().raw().toBuffer();
  let chroma = 0;
  for (let i = 0; i < tint.length; i += 3) chroma += Math.max(tint[i], tint[i + 1], tint[i + 2]) - Math.min(tint[i], tint[i + 1], tint[i + 2]);
  const color = chroma / (tint.length / 3) > 6;

  const { data, info } = await sharp(input).flatten({ background: '#fff' }).grayscale().resize(CHECK_W).raw().toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height, n = w * h;
  let ink = 0, gray = 0;
  for (let i = 0; i < n; i++) {
    if (data[i] < 128) ink++;
    if (data[i] >= 90 && data[i] <= 200) gray++;
  }

  // Solid black areas: ink pixels whose whole SOLID_WIN neighbourhood is ink (via an integral image).
  const W = w + 1;
  const integral = new Uint32Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += data[y * w + x] < 128 ? 1 : 0;
      integral[(y + 1) * W + x + 1] = integral[y * W + x + 1] + row;
    }
  }
  let solid = 0;
  const k = SOLID_WIN;
  for (let y = 0; y + k <= h; y++)
    for (let x = 0; x + k <= w; x++) {
      const s = integral[(y + k) * W + x + k] - integral[y * W + x + k] - integral[(y + k) * W + x] + integral[y * W + x];
      if (s === k * k) solid++;
    }

  // Regions to color: 4-connected white components.
  const seen = new Uint8Array(n);
  const stack = new Int32Array(n);
  let regions = 0, tiny = 0;
  for (let start = 0; start < n; start++) {
    if (seen[start] || data[start] < 128) continue;
    let top = 0, area = 0;
    stack[top++] = start;
    seen[start] = 1;
    while (top) {
      const p = stack[--top];
      area++;
      const x = p % w;
      if (x > 0 && !seen[p - 1] && data[p - 1] >= 128) { seen[p - 1] = 1; stack[top++] = p - 1; }
      if (x < w - 1 && !seen[p + 1] && data[p + 1] >= 128) { seen[p + 1] = 1; stack[top++] = p + 1; }
      if (p >= w && !seen[p - w] && data[p - w] >= 128) { seen[p - w] = 1; stack[top++] = p - w; }
      if (p < n - w && !seen[p + w] && data[p + w] >= 128) { seen[p + w] = 1; stack[top++] = p + w; }
    }
    if (area < 6) continue; // anti-aliasing specks
    regions++;
    if (area < TINY_AREA) tiny++;
  }

  // A line hugging an image edge (the model sometimes draws part of a frame).
  const edgeInk = (at: (i: number) => number, len: number) => {
    let c = 0;
    for (let i = 0; i < len; i++) if (at(i) < 128) c++;
    return c / len > 0.25;
  };
  let edgeLine = false;
  for (let d = 0; d < 3 && !edgeLine; d++) {
    edgeLine =
      edgeInk((i) => data[d * w + i], w) || edgeInk((i) => data[(h - 1 - d) * w + i], w) ||
      edgeInk((i) => data[i * w + d], h) || edgeInk((i) => data[i * w + w - 1 - d], h);
  }

  const pct = (v: number) => Math.round((v / n) * 1000) / 10;
  const checks: Checks = { ink: pct(ink), gray: pct(gray), solid: pct(solid), regions, tiny, color, edgeLine, warnings: [] };
  if (color) checks.warnings.push('Drawn in color (saved as grayscale)');
  if (checks.gray > 4.5) checks.warnings.push('Gray shading');
  if (checks.solid > 0.8) checks.warnings.push('Solid black areas');
  if (checks.ink > 16) checks.warnings.push('Heavy ink — little left to color');
  if (checks.tiny > 30) checks.warnings.push(`${checks.tiny} tiny areas`);
  if (checks.edgeLine) checks.warnings.push('Line along the edge (trimmed in print)');
  if (checks.regions < 4) checks.warnings.push('Almost nothing enclosed to color');
  return checks;
}

// ---------------------------------------------------------------------------
// Versions
// ---------------------------------------------------------------------------

type VersionMeta = Pick<Version, 'kind' | 'prompt' | 'instruction' | 'parent' | 'attached' | 'model'>;

/** Save an image as a new version of a page. Never changes page.selected, except for a user's own import onto an empty page. */
export async function addVersion(pageId: string, image: Buffer, meta: VersionMeta): Promise<Version> {
  const checks = await analyze(image);
  // Coloring pages are strictly grayscale, whatever the model drew.
  const tmp = path.join(pageDir(pageId), `.tmp-${crypto.randomUUID()}.png`);
  await sharp(image).flatten({ background: '#fff' }).grayscale().png().toFile(tmp);
  // Allocate the version number only now, synchronously, so parallel jobs on one page cannot collide.
  const page = loadPage(pageId);
  if (!page) {
    fs.rmSync(tmp, { force: true });
    throw new Error(`Page "${pageId}" no longer exists`);
  }
  const n = page.nextVersion++;
  const version: Version = { n, file: `v-${n}.png`, ...meta, createdAt: new Date().toISOString(), checks };
  fs.renameSync(tmp, path.join(pageDir(pageId), version.file));
  page.versions.push(version);
  if (meta.kind === 'import' && page.selected === null) page.selected = n;
  savePage(page);
  return version;
}

const dataUrlToBuffer = (d: string) => Buffer.from(d.split(',')[1], 'base64');

/** The image API's own explanation of a failure (its errors arrive as a JSON string). */
function apiReason(e: any): string {
  let msg = String(e?.error?.message || e?.message || e || '');
  try {
    msg = JSON.parse(msg)?.error?.message || msg;
  } catch {}
  msg = msg.trim();
  if (/credits are depleted|RESOURCE_EXHAUSTED|quota/i.test(String(e?.message || '') + msg)) return `The Gemini account cannot pay for this drawing: ${msg}`;
  return msg ? `The image model refused: ${msg}` : '';
}

async function generateInto(pageId: string, count: number, make: () => Promise<string | null>, meta: VersionMeta): Promise<Version[]> {
  let reason = '';
  const results = await Promise.all(
    Array.from({ length: count }, () =>
      make().catch((e) => {
        console.warn(`  version failed: ${e?.message || e}`);
        reason = apiReason(e);
        return null;
      }),
    ),
  );
  const images = results.filter((r): r is string => !!r);
  if (!images.length) throw new Error(reason || 'The image model returned nothing. Try again.');
  const out: Version[] = [];
  for (const img of images) out.push(await addVersion(pageId, dataUrlToBuffer(img), meta));
  return out;
}

/** Generate `count` fresh versions of a page: from its hand-written prompt when it has one, else from its brief. */
export async function generateVersions(pageId: string, count: number): Promise<Version[]> {
  const book = loadBook();
  const page = loadPage(pageId);
  if (!page) throw new Error(`No page "${pageId}"`);
  const { prompt: auto, refs, anchors, attached } = composePrompt(book, page);
  const prompt = page.customPrompt?.trim() ? sanitizeNames(page.customPrompt.trim()) : auto;
  return generateInto(
    pageId,
    count,
    () => generateImageFromPrompt(prompt, refs, 1, anchors, { aspectRatio: '3:4', imageSize: book.imageSize, plainPrompt: true, model: COLORING_MODEL }),
    { kind: 'generate', prompt, attached, model: COLORING_MODEL },
  );
}

/** Generate `count` edits of version `n`: the drawing is attached and the instruction says what to change. */
export async function editVersion(pageId: string, n: number, instruction: string, count: number, opts: EditOptions = {}): Promise<Version[]> {
  const book = loadBook();
  const page = loadPage(pageId);
  const base = page?.versions.find((v) => v.n === n);
  if (!page || !base) throw new Error(`No version ${n} on page "${pageId}"`);
  if (!instruction.trim()) throw new Error('Say what to change.');
  const { prompt, preamble, refs, anchors, attached } = composeEdit(page, n, instruction, opts);
  const conditionImage = { data: fs.readFileSync(versionPath(pageId, base)).toString('base64'), mimeType: 'image/png', instruction: preamble };
  return generateInto(
    pageId,
    count,
    () => generateImageFromPrompt(prompt, refs, 1, anchors, { aspectRatio: '3:4', imageSize: book.imageSize, plainPrompt: true, conditionImage, model: COLORING_MODEL }),
    { kind: 'edit', prompt: preamble ? `${preamble}\n\n${prompt}` : prompt, instruction: instruction.trim(), parent: n, attached, model: COLORING_MODEL },
  );
}

// ---------------------------------------------------------------------------
// Print rendering
// ---------------------------------------------------------------------------

export type Sheet =
  | { kind: 'title' }
  | { kind: 'blank' }
  | { kind: 'art'; pageId: string; title: string; missing: boolean };

/** The physical pages of the book, in order. Sheet 0 is a right-hand page. */
export function buildSheets(book: Book, pages: Page[], opts: { skipMissing?: boolean } = {}): Sheet[] {
  const sheets: Sheet[] = [];
  const push = (s: Sheet) => {
    sheets.push(s);
    if (book.singleSided) sheets.push({ kind: 'blank' });
  };
  if (book.titlePage) push({ kind: 'title' });
  for (const p of pages) {
    const missing = !p.versions.some((v) => v.n === p.selected);
    if (missing && opts.skipMissing) continue;
    push({ kind: 'art', pageId: p.id, title: p.title, missing });
  }
  return sheets;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Greedy wrap, then tighten the width while the line count holds, so the lines come out balanced. */
function wrap(text: string, maxChars: number): string[] {
  let best = wrapGreedy(text, maxChars);
  for (let m = maxChars - 1; m > 3; m--) {
    const tighter = wrapGreedy(text, m);
    if (tighter.length > best.length) break;
    best = tighter;
  }
  return best;
}

function wrapGreedy(text: string, maxChars: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && (line + ' ' + word).length > maxChars) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines;
}

/** Outlined, colorable lettering. */
function outlinedText(book: Book, lines: string[], cx: number, y: number, size: number, stroke: number, halo = false): string {
  const line = (l: string, i: number, color: string, width: number) =>
    `<text x="${cx}" y="${y + i * size * 1.15}" text-anchor="middle" font-family="${esc(book.font)}" font-weight="bold" font-size="${size}" fill="white" stroke="${color}" stroke-width="${width}" stroke-linejoin="round">${esc(l)}</text>`;
  // The halo keeps the letters clear of any drawing they are placed over.
  return (halo ? lines.map((l, i) => line(l, i, 'white', stroke + size * 0.22)).join('') : '') + lines.map((l, i) => line(l, i, 'black', stroke)).join('');
}

function star(cx: number, cy: number, r: number, stroke: number): string {
  const pts = Array.from({ length: 10 }, (_, i) => {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const rr = i % 2 ? r * 0.45 : r;
    return `${(cx + Math.cos(a) * rr).toFixed(1)},${(cy + Math.sin(a) * rr).toFixed(1)}`;
  });
  return `<polygon points="${pts.join(' ')}" fill="white" stroke="black" stroke-width="${stroke}" stroke-linejoin="round"/>`;
}

/**
 * Print-finish a version to fit a box: upscale, push near-white to white and
 * near-black to black (crisp lines, clean paper), and drop the outermost sliver
 * where the model sometimes leaves a stray frame line.
 */
async function finishArt(file: string, boxW: number, boxH: number): Promise<Buffer> {
  const meta = await sharp(file).metadata();
  const cut = Math.round((meta.width || 0) * 0.006);
  return sharp(file)
    .extract({ left: cut, top: cut, width: meta.width! - 2 * cut, height: meta.height! - 2 * cut })
    .resize(boxW, boxH, { fit: 'contain', background: '#fff', kernel: 'lanczos3' })
    .grayscale()
    .linear(255 / 170, (-45 * 255) / 170)
    .png()
    .toBuffer();
}

interface Rect { left: number; top: number; w: number; h: number }

/** Caption letter height, in inches, at caption size 1. */
const CAPTION_IN = 0.5;

interface Placed {
  W: number;
  H: number;
  left: number;
  top: number;
  boxW: number;
  boxH: number;
  /** Where the drawing goes (it is fitted inside, keeping its shape). */
  art: Rect;
  cap: { lines: string[]; cx: number; y: number; size: number; stroke: number; rect: Rect } | null;
}

/** Lay out one art sheet at `dpi`: the page's Layout applied to the book's margins. */
function placeSheet(book: Book, page: Page | undefined, index: number, dpi: number): Placed {
  const px = (inches: number) => Math.round(inches * dpi);
  const W = px(book.trimIn.w + 2 * book.bleedIn), H = px(book.trimIn.h + 2 * book.bleedIn);
  const recto = index % 2 === 0;
  const left = px(book.bleedIn + book.marginIn + (recto ? book.gutterIn : 0));
  const top = px(book.bleedIn + book.marginIn);
  const boxW = px(book.trimIn.w - 2 * book.marginIn - book.gutterIn);
  const boxH = px(book.trimIn.h - 2 * book.marginIn);
  const L = page?.layout ?? {};
  const place: CaptionPlace = book.captions ? L.capPlace ?? 'below' : 'none';
  const text = place === 'none' ? '' : (page?.caption ?? page?.title ?? '').trim();
  const capSize = L.capSize ?? 1;
  const base = CAPTION_IN * dpi;
  const size = base * capSize;
  const lineH = size * 1.15;
  const wrapAt = (s: number) => (text ? wrap(text, Math.max(6, Math.floor(boxW / (s * 0.62)))) : []);
  const lines = wrapAt(size);
  // The strip is sized for the caption at the standard size, so the caption-size
  // control never resizes the picture: a bigger caption grows toward the picture.
  const baseLines = wrapAt(base).length;
  const capH = baseLines ? Math.round((baseLines - 1) * base * 1.15 + base * 1.67) : 0;
  const reserve = place === 'below' || place === 'above' ? capH : 0;
  const frame = { left, top: top + (place === 'above' ? reserve : 0), w: boxW, h: boxH - reserve };
  const scale = L.artScale ?? 1;
  const aw = Math.round(frame.w * scale), ah = Math.round(frame.h * scale);
  const art = {
    left: Math.round(frame.left + (frame.w - aw) / 2 + (L.artX ?? 0) * boxW),
    top: Math.round(frame.top + (frame.h - ah) / 2 + (L.artY ?? 0) * boxW),
    w: aw,
    h: ah,
  };
  let cap: Placed['cap'] = null;
  if (lines.length) {
    const first = place === 'above' ? top + size * 0.95 : top + boxH - size * 0.29 - (lines.length - 1) * lineH;
    const cx = left + boxW / 2 + (L.capX ?? 0) * boxW, y = first + (L.capY ?? 0) * boxW;
    const tw = Math.max(...lines.map((l) => l.length)) * size * 0.62;
    cap = { lines, cx, y, size, stroke: Math.max(1, dpi / 90) * capSize, rect: { left: cx - tw / 2, top: y - size * 0.95, w: tw, h: (lines.length - 1) * lineH + size * 1.25 } };
  }
  return { W, H, left, top, boxW, boxH, art, cap };
}

/** The same layout as fractions of the sheet, for the GUI's drag handles. `unit` is the content-box width. */
export function sheetGeometry(book: Book, page: Page | undefined, index: number) {
  const g = placeSheet(book, page, index, 200);
  const frac = (r: Rect) => ({ x: r.left / g.W, y: r.top / g.H, w: r.w / g.W, h: r.h / g.H });
  return { art: frac(g.art), cap: g.cap ? frac(g.cap.rect) : null, unit: g.boxW / g.W };
}

/** Render one physical page as a grayscale image at `dpi` (bleed included when the book has it). */
export async function renderSheet(book: Book, pages: Page[], sheets: Sheet[], index: number, dpi: number): Promise<sharp.Sharp> {
  const sheet = sheets[index];
  const page = sheet?.kind === 'art' ? pages.find((p) => p.id === sheet.pageId) : undefined;
  const { W, H, left, top, boxW, boxH, art, cap } = placeSheet(book, page, index, dpi);
  const cx = left + boxW / 2;
  const layers: sharp.OverlayOptions[] = [];
  let svg = '';

  if (sheet?.kind === 'title') {
    const size = boxW / 9;
    const lines = wrap(book.title, 16);
    const titleY = top + boxH * 0.3;
    const stroke = Math.max(1.5, dpi / 55);
    svg += star(left + boxW * 0.16, top + boxH * 0.1, boxW * 0.07, stroke) + star(left + boxW * 0.84, top + boxH * 0.13, boxW * 0.05, stroke) + star(left + boxW * 0.5, top + boxH * 0.06, boxW * 0.04, stroke);
    svg += outlinedText(book, lines, cx, titleY, size, stroke);
    let y = titleY + lines.length * size * 1.15 + size * 0.3;
    if (book.subtitle.trim()) {
      const sub = wrap(book.subtitle, 34);
      svg += sub.map((l, i) => `<text x="${cx}" y="${y + i * size * 0.5}" text-anchor="middle" font-family="${esc(book.font)}" font-size="${size * 0.38}" fill="black">${esc(l)}</text>`).join('');
      y += sub.length * size * 0.5;
    }
    const by = top + boxH * 0.86;
    svg += `<text x="${cx}" y="${by - size * 0.95}" text-anchor="middle" font-family="${esc(book.font)}" font-size="${size * 0.36}" fill="black">This book belongs to</text>`;
    if (book.belongsTo.trim()) svg += outlinedText(book, [book.belongsTo.trim()], cx, by, size * 0.8, stroke * 0.8);
    else svg += `<line x1="${cx - boxW * 0.3}" y1="${by}" x2="${cx + boxW * 0.3}" y2="${by}" stroke="black" stroke-width="${stroke}" stroke-linecap="round"/>`;
    svg += star(left + boxW * 0.12, top + boxH * 0.66, boxW * 0.045, stroke) + star(left + boxW * 0.88, top + boxH * 0.62, boxW * 0.06, stroke);
  } else if (sheet?.kind === 'art') {
    const v = page?.versions.find((x) => x.n === page.selected);
    if (page && v) {
      // A moved or enlarged drawing may hang off the sheet: print the part that is on it.
      const x0 = Math.max(0, art.left), y0 = Math.max(0, art.top);
      const x1 = Math.min(W, art.left + art.w), y1 = Math.min(H, art.top + art.h);
      if (x1 > x0 && y1 > y0) {
        let buf = await finishArt(versionPath(page.id, v), art.w, art.h);
        if (x1 - x0 !== art.w || y1 - y0 !== art.h) buf = await sharp(buf).extract({ left: x0 - art.left, top: y0 - art.top, width: x1 - x0, height: y1 - y0 }).toBuffer();
        layers.push({ input: buf, left: x0, top: y0 });
      }
    } else {
      svg += `<rect x="${art.left}" y="${art.top}" width="${art.w}" height="${art.h}" fill="none" stroke="#bbb" stroke-width="${dpi / 40}" stroke-dasharray="${dpi / 6}"/>`;
      svg += `<text x="${art.left + art.w / 2}" y="${art.top + art.h / 2}" text-anchor="middle" font-family="${esc(book.font)}" font-size="${boxW / 18}" fill="#aaa">no version chosen yet</text>`;
    }
    if (cap) svg += outlinedText(book, cap.lines, cap.cx, cap.y, cap.size, cap.stroke, true);
  }
  if (svg) layers.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${svg}</svg>`), left: 0, top: 0 });
  return sharp({ create: { width: W, height: H, channels: 3, background: '#fff' } }).composite(layers);
}

// ---------------------------------------------------------------------------
// PDF export — a minimal writer: one grayscale image per page, nothing else.
// ---------------------------------------------------------------------------

export interface ExportResult {
  file: string;
  sheets: number;
  artPages: number;
  skipped: string[];
}

const PRINT_DPI = 300;

export async function exportPdf(onProgress?: (msg: string) => void): Promise<ExportResult> {
  const book = loadBook();
  const pages = loadPages(book);
  const sheets = buildSheets(book, pages, { skipMissing: true });
  const skipped = pages.filter((p) => !p.versions.some((v) => v.n === p.selected)).map((p) => p.title);
  if (!sheets.some((s) => s.kind === 'art')) throw new Error('No page has a version chosen for the book yet.');

  const pt = (inches: number) => +(inches * 72).toFixed(3);
  const mediaW = pt(book.trimIn.w + 2 * book.bleedIn), mediaH = pt(book.trimIn.h + 2 * book.bleedIn);
  const boxes =
    `/MediaBox [0 0 ${mediaW} ${mediaH}]` +
    (book.bleedIn ? ` /TrimBox [${pt(book.bleedIn)} ${pt(book.bleedIn)} ${pt(book.bleedIn + book.trimIn.w)} ${pt(book.bleedIn + book.trimIn.h)}]` : '');

  const chunks: Buffer[] = [];
  const offsets: number[] = [];
  let pos = 0;
  const write = (b: Buffer | string) => {
    const buf = typeof b === 'string' ? Buffer.from(b, 'latin1') : b;
    chunks.push(buf);
    pos += buf.length;
  };
  // Objects 1 (catalog) and 2 (page tree) are written last, once the kids are known.
  let nextObj = 3;
  const obj = (num: number, head: string, stream?: Buffer) => {
    offsets[num] = pos;
    write(`${num} 0 obj\n${head}\n`);
    if (stream) {
      write('stream\n');
      write(stream);
      write('\nendstream\n');
    }
    write('endobj\n');
  };
  write('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

  const kids: number[] = [];
  for (let i = 0; i < sheets.length; i++) {
    const pageNum = nextObj++;
    kids.push(pageNum);
    if (sheets[i].kind === 'blank') {
      obj(pageNum, `<< /Type /Page /Parent 2 0 R ${boxes} /Resources << >> >>`);
      continue;
    }
    onProgress?.(`Rendering page ${i + 1} of ${sheets.length}…`);
    const { data, info } = await (await renderSheet(book, pages, sheets, i, PRINT_DPI)).grayscale().raw().toBuffer({ resolveWithObject: true });
    const gray = info.channels === 1 ? data : data.filter((_, k) => k % info.channels === 0);
    const img = zlib.deflateSync(gray, { level: 9 });
    const imgNum = nextObj++, contentNum = nextObj++;
    obj(imgNum, `<< /Type /XObject /Subtype /Image /Width ${info.width} /Height ${info.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${img.length} >>`, img);
    const content = Buffer.from(`q ${mediaW} 0 0 ${mediaH} 0 0 cm /Im0 Do Q`);
    obj(contentNum, `<< /Length ${content.length} >>`, content);
    obj(pageNum, `<< /Type /Page /Parent 2 0 R ${boxes} /Resources << /XObject << /Im0 ${imgNum} 0 R >> >> /Contents ${contentNum} 0 R >>`);
  }
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] >>`);
  const xref = pos;
  write(`xref\n0 ${nextObj}\n0000000000 65535 f \n`);
  for (let n = 1; n < nextObj; n++) write(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`);
  write(`trailer\n<< /Size ${nextObj} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  ensureDir(CB_EXPORTS_DIR);
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const slug = book.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'coloring-book';
  const file = path.join(CB_EXPORTS_DIR, `${slug}_${stamp}.pdf`);
  fs.writeFileSync(file, Buffer.concat(chunks));
  return { file, sheets: sheets.length, artPages: sheets.filter((s) => s.kind === 'art').length, skipped };
}
