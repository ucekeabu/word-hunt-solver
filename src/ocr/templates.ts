/**
 * Letter samples learned from the user's corrections. Each is a normalised glyph
 * (TEMPLATE_SIZE^2 grayscale, from glyph.ts) with the letter the user typed. New cells
 * are matched against them by normalised cross-correlation (nearest neighbour).
 */
import { TEMPLATE_SIZE } from './glyph';

export interface TemplateSample {
  id: string;
  letter: string;
  data: Uint8Array;
  /** When it was saved (ms). The oldest are dropped first. */
  t: number;
}

export interface TemplateMatch {
  letter: string;
  /** Correlation with the best sample of that letter, -1..1. */
  score: number;
  /** Best correlation among samples of any other letter (-1 if none). */
  runnerUp: number;
}

/** Minimal storage surface (localStorage in the app, a Map in tests). */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const KEY = 'whs.templates.v1';
const PER_LETTER = 12;
const MAX_TOTAL = 300;
const PIXELS = TEMPLATE_SIZE * TEMPLATE_SIZE;

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** Zero-mean, unit-length copy, so matching is a dot product. */
function normalised(data: Uint8Array): Float32Array {
  let mean = 0;
  for (let i = 0; i < data.length; i++) mean += data[i];
  mean /= data.length;
  const out = new Float32Array(data.length);
  let norm = 0;
  for (let i = 0; i < data.length; i++) {
    out[i] = data[i] - mean;
    norm += out[i] * out[i];
  }
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < out.length; i++) out[i] /= norm;
  return out;
}

export function correlate(a: Uint8Array, b: Uint8Array): number {
  const na = normalised(a);
  const nb = normalised(b);
  let dot = 0;
  for (let i = 0; i < na.length; i++) dot += na[i] * nb[i];
  return dot;
}

export class TemplateStore {
  private samples: TemplateSample[] = [];
  private vectors = new Map<string, Float32Array>();

  private readonly storage: KeyValueStore | null;

  constructor(storage: KeyValueStore | null = null) {
    this.storage = storage;
    this.load();
  }

  get count(): number {
    return this.samples.length;
  }

  /** Letters with at least one sample. */
  get letters(): string[] {
    return [...new Set(this.samples.map((s) => s.letter))].sort();
  }

  private load() {
    try {
      const raw = this.storage?.getItem(KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { id: string; letter: string; data: string; t: number }[];
      this.samples = parsed
        .map((s) => ({ ...s, data: fromBase64(s.data) }))
        .filter((s) => s.data.length === PIXELS && /^(?:[A-Z]|QU)$/.test(s.letter));
    } catch {
      this.samples = [];
    }
  }

  private save() {
    try {
      this.storage?.setItem(
        KEY,
        JSON.stringify(this.samples.map((s) => ({ ...s, data: toBase64(s.data) }))),
      );
    } catch {
      // Storage full or unavailable: keep learning in memory for this session.
    }
  }

  private vector(s: TemplateSample): Float32Array {
    let v = this.vectors.get(s.id);
    if (!v) {
      v = normalised(s.data);
      this.vectors.set(s.id, v);
    }
    return v;
  }

  add(letter: string, data: Uint8Array): string {
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    this.samples.push({ id, letter, data: new Uint8Array(data), t: Date.now() });
    // Cap per letter, then overall, dropping the oldest.
    const ofLetter = this.samples.filter((s) => s.letter === letter);
    if (ofLetter.length > PER_LETTER) this.dropOldest(ofLetter.length - PER_LETTER, letter);
    if (this.samples.length > MAX_TOTAL) this.dropOldest(this.samples.length - MAX_TOTAL);
    this.save();
    return id;
  }

  private dropOldest(n: number, letter?: string) {
    const victims = this.samples
      .filter((s) => !letter || s.letter === letter)
      .sort((a, b) => a.t - b.t)
      .slice(0, n);
    const ids = new Set(victims.map((v) => v.id));
    this.samples = this.samples.filter((s) => !ids.has(s.id));
    for (const id of ids) this.vectors.delete(id);
  }

  remove(id: string) {
    this.samples = this.samples.filter((s) => s.id !== id);
    this.vectors.delete(id);
    this.save();
  }

  clear() {
    this.samples = [];
    this.vectors.clear();
    this.storage?.removeItem(KEY);
  }

  /** Nearest learned letter for a glyph, or null when nothing has been learned. */
  match(data: Uint8Array): TemplateMatch | null {
    if (!this.samples.length || data.length !== PIXELS) return null;
    const q = normalised(data);
    const best = new Map<string, number>();
    for (const s of this.samples) {
      const v = this.vector(s);
      let dot = 0;
      for (let i = 0; i < q.length; i++) dot += q[i] * v[i];
      if (dot > (best.get(s.letter) ?? -2)) best.set(s.letter, dot);
    }
    const ranked = [...best.entries()].sort((a, b) => b[1] - a[1]);
    return { letter: ranked[0][0], score: ranked[0][1], runnerUp: ranked[1]?.[1] ?? -1 };
  }
}
