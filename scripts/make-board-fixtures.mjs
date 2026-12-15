#!/usr/bin/env node
/**
 * Renders phone-screenshot-style Word Hunt boards in several fonts, for the OCR
 * accuracy tests. Writes SVGs, rasterises them with macOS `sips`, and records the
 * expected letters in boards.json.
 *
 *   node scripts/make-board-fixtures.mjs
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const OUT = new URL('../src/ocr/__fixtures__/boards/', import.meta.url).pathname
mkdirSync(OUT, { recursive: true })

// One string per row (5 or 4 tiles: the board's size comes from the rows); 'Qu' is a
// two-letter tile. Heavy on letters OCR confuses.
const BOARDS = [
  { name: 'rounded', font: 'Arial Rounded MT Bold', weight: 'normal', rows: ['QLITO', 'DCMWN', 'UVEFT', 'ROSAE', 'GHBKP'] },
  { name: 'helvetica', font: 'Helvetica', weight: 'bold', rows: ['MWNUV', 'OQDCE', 'FILTA', 'SERST', 'YJXZR'] },
  { name: 'avenir', font: 'Avenir Next', weight: 'bold', rows: ['TLIEF', 'CODQU', 'VWMNS', 'AErIN', 'KGHPB'].map((r) => r.toUpperCase()), qu: [[2, 1]] },
  { name: 'verdana', font: 'Verdana', weight: 'bold', rows: ['ENLIT', 'WOMDV', 'UCFQT', 'RASIE', 'NOGLX'] },
  { name: 'trebuchet', font: 'Trebuchet MS', weight: 'bold', rows: ['DOCQM', 'WNVUL', 'ITEFS', 'HARTE', 'PLONK'] },
  { name: 'georgia', font: 'Georgia', weight: 'bold', rows: ['FEILT', 'NMWVU', 'QCDOR', 'STAEB', 'YGHKZ'] },
  // 4x4. The same board as the solver's 4x4 test, so it can be read and then solved.
  { name: 'helvetica-4x4', font: 'Helvetica', weight: 'bold', rows: ['CATS', 'ORED', 'GNIP', 'LAMB'] },
  // Same font as georgia.png, with plenty of O: letters learned on a 5x5 must carry over.
  { name: 'georgia-4x4', font: 'Georgia', weight: 'bold', rows: ['OWLT', 'DOVE', 'MOCQ', 'FIUN'] },
]

const W = 590
const H = 1280
const GAP = 14
// The board is the same width at every size; a 4x4 just has bigger tiles.
const BOARD = 5 * 88 + 4 * GAP
const X0 = (W - BOARD) / 2
const Y0 = 520

function svgFor(b) {
  const n = b.rows.length
  const TILE = (BOARD - (n - 1) * GAP) / n
  const tiles = []
  const letters = []
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const isQu = (b.qu ?? []).some(([rr, cc]) => rr === r && cc === c)
      const ch = isQu ? 'Qu' : b.rows[r][c]
      letters.push(isQu ? 'QU' : ch)
      const x = X0 + c * (TILE + GAP)
      const y = Y0 + r * (TILE + GAP)
      const size = isQu ? TILE * 0.5 : TILE * 0.62
      tiles.push(
        `<rect x="${x}" y="${y + 5}" width="${TILE}" height="${TILE}" rx="12" fill="#c9b07a"/>`,
        `<rect x="${x}" y="${y}" width="${TILE}" height="${TILE}" rx="12" fill="#f3e3bd"/>`,
        `<text x="${x + TILE / 2}" y="${y + TILE / 2 + size * 0.36}" font-family="${b.font}" font-weight="${b.weight}" font-size="${size}" text-anchor="middle" fill="#2a2620">${ch}</text>`,
      )
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5b9e4c"/><stop offset="1" stop-color="#3f7a35"/></linearGradient></defs>
  <rect width="${W}" height="${H}" fill="url(#g)"/>
  <rect x="0" y="0" width="${W}" height="96" fill="#fafafa"/>
  <rect x="24" y="34" width="120" height="28" rx="6" fill="#333"/>
  <rect x="40" y="150" width="200" height="70" rx="18" fill="#e9e4d2"/>
  <rect x="${W - 170}" y="150" width="130" height="70" rx="18" fill="#e9e4d2"/>
  <rect x="${X0 - 16}" y="${Y0 - 16}" width="${BOARD + 32}" height="${BOARD + 32}" rx="22" fill="#2f5f28"/>
  ${tiles.join('\n  ')}
</svg>`
  return { svg, letters, size: n }
}

const manifest = []
for (const b of BOARDS) {
  const { svg, letters, size } = svgFor(b)
  const svgPath = join(OUT, `${b.name}.svg`)
  const pngPath = join(OUT, `${b.name}.png`)
  writeFileSync(svgPath, svg)
  execFileSync('sips', ['-s', 'format', 'png', svgPath, '--out', pngPath], { stdio: 'ignore' })
  rmSync(svgPath)
  manifest.push({ file: `${b.name}.png`, font: b.font, size, letters })
}
writeFileSync(join(OUT, 'boards.json'), JSON.stringify(manifest, null, 2) + '\n')
console.log(`Wrote ${manifest.length} boards to ${OUT}`)
