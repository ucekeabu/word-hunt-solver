import { describe, expect, it } from 'vitest';
import { TEMPLATE_SIZE } from './glyph';
import { TemplateStore } from './templates';
import { settled, vote } from './vote';

describe('vote', () => {
  it('takes the confidence-weighted majority across frames', () => {
    const r = vote([
      { letter: 'E', confidence: 0.9 },
      { letter: 'F', confidence: 0.4 },
      { letter: 'E', confidence: 0.85 },
      { letter: 'E', confidence: 0.8 },
    ]);
    expect(r.letter).toBe('E');
    expect(r.alt).toBe('F');
    expect(r.flag).toBeNull();
  });

  it('lets two confident reads outvote three weak ones', () => {
    const r = vote([
      { letter: 'O', confidence: 0.2 },
      { letter: 'O', confidence: 0.2 },
      { letter: 'O', confidence: 0.2 },
      { letter: 'Q', confidence: 0.95 },
      { letter: 'Q', confidence: 0.9 },
    ]);
    expect(r.letter).toBe('Q');
  });

  it('flags disagreement between frames, and low confidence', () => {
    expect(
      vote([
        { letter: 'M', confidence: 0.8 },
        { letter: 'W', confidence: 0.75 },
        { letter: 'M', confidence: 0.7 },
      ]).flag,
    ).toBe('disagree');
    expect(vote([{ letter: 'I', confidence: 0.3, alt: 'L' }])).toMatchObject({ flag: 'low', alt: 'L' });
    expect(vote([{ letter: '', confidence: 0.5 }]).flag).toBe('low');
  });

  it('settles a cell after three confident, identical reads', () => {
    const r = { letter: 'A', confidence: 0.9 };
    expect(settled([r, r])).toBe(false);
    expect(settled([r, r, r])).toBe(true);
    expect(settled([r, r, { letter: 'A', confidence: 0.5 }])).toBe(false);
  });
});

describe('TemplateStore', () => {
  const memory = () => {
    const m = new Map<string, string>();
    return {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    };
  };
  /** A glyph-like image: a vertical bar at column `x`. */
  const bar = (x: number) => {
    const d = new Uint8Array(TEMPLATE_SIZE * TEMPLATE_SIZE).fill(255);
    for (let y = 4; y < 28; y++) for (let k = 0; k < 5; k++) d[y * TEMPLATE_SIZE + x + k] = 0;
    return d;
  };

  it('matches the nearest learned letter and survives a reload', () => {
    const storage = memory();
    const store = new TemplateStore(storage);
    expect(store.match(bar(6))).toBeNull();
    store.add('I', bar(14));
    store.add('L', bar(4));
    const reloaded = new TemplateStore(storage);
    expect(reloaded.count).toBe(2);
    const m = reloaded.match(bar(14))!;
    expect(m.letter).toBe('I');
    expect(m.score).toBeCloseTo(1);
    expect(m.runnerUp).toBeLessThan(0.5);
  });

  it('replaces, caps and forgets samples', () => {
    const store = new TemplateStore(memory());
    const id = store.add('E', bar(10));
    store.remove(id);
    expect(store.count).toBe(0);
    for (let k = 0; k < 20; k++) store.add('E', bar(k));
    expect(store.count).toBe(12); // per-letter cap keeps the newest
    store.clear();
    expect(store.count).toBe(0);
  });
});
