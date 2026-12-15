import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { burst, loadPng } from './__fixtures__/synth';
import { prepareGlyph } from './glyph';
import { locateBoard } from './pipeline';
import { sampleCell } from './rectify';
import { CONFUSION_GROUPS, looksLikeQu, resolveConfusion } from './shapes';

const DIR = join(__dirname, '__fixtures__', 'boards');
const BOARDS: { file: string; letters: string[] }[] = JSON.parse(readFileSync(join(DIR, 'boards.json'), 'utf8'));

/** Every tile of every fixture board, flat and from two simulated camera frames. */
function glyphs() {
  const out: { truth: string; glyph: ReturnType<typeof prepareGlyph>; where: string }[] = [];
  for (const [b, board] of BOARDS.entries()) {
    const screen = loadPng(join(DIR, board.file));
    const frames = [
      screen,
      ...burst(screen, { width: 1280, height: 720, scale: 0.95, angle: 6, tilt: 0.08, offset: [0.14, -0.02], blur: 1, noise: 6, glare: 0.25, seed: 11 + b }, 1),
      ...burst(screen, { width: 720, height: 960, scale: 1.3, angle: -9, tilt: 0.14, offset: [-0.04, -0.1], blur: 1, noise: 8, glare: 0.35, seed: 101 + b }, 1),
    ];
    frames.forEach((frame, f) => {
      const found = locateBoard(frame);
      expect(found, `${board.file} frame ${f}`).not.toBeNull();
      board.letters.forEach((truth, i) => {
        out.push({ truth, glyph: prepareGlyph(sampleCell(frame, found!, i)), where: `${board.file}#${i} f${f}` });
      });
    });
  }
  return out;
}

describe('shape checks on rendered fonts', () => {
  const all = glyphs();

  it('never turn a confusable letter into a wrong one (they decide correctly or abstain)', () => {
    const wrong: string[] = [];
    let decided = 0;
    let asked = 0;
    for (const { truth, glyph, where } of all) {
      const group = CONFUSION_GROUPS.find((g) => g.includes(truth));
      if (!group) continue;
      for (const claimed of group) {
        asked++;
        const got = resolveConfusion(claimed, glyph);
        if (got === null) continue;
        decided++;
        if (got !== truth) wrong.push(`${where}: ${truth} claimed as ${claimed} -> ${got}`);
      }
    }
    console.log(`Shape checks decided ${decided} of ${asked} (rest abstained); wrong: ${wrong.length}`);
    expect(wrong).toEqual([]);
    expect(decided / asked).toBeGreaterThan(0.6);
  });

  it('turn a P that was read as D or O back into a P', () => {
    const ps = all.filter((g) => g.truth === 'P');
    expect(ps.length).toBeGreaterThan(0);
    for (const { glyph } of ps) {
      expect(['P', null]).toContain(resolveConfusion('D', glyph));
      expect(['P', null]).toContain(resolveConfusion('O', glyph));
    }
  });

  it('spot the Qu tile and nothing else', () => {
    const qu = all.filter((g) => looksLikeQu(g.glyph));
    expect(qu.length).toBeGreaterThan(0);
    expect(qu.every((g) => g.truth === 'QU')).toBe(true);
  });
});
