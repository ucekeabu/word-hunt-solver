# Word Hunt Solver

Finds every word on a 4x4 or 5x5 Word Hunt board, with the path for each one. It runs entirely in the browser: no backend, and no CDNs at runtime.

**Live: https://ucekeabu.github.io/word-hunt-solver/** (works on phones, camera included; add it to your home screen from Safari's Share menu.)

## Run it

Needs Node.js 20+.

```bash
npm install
npm run dev        # http://localhost:5173
```

Other scripts:

```bash
npm test           # Vitest: solver, OCR stages, and the OCR accuracy benchmark (~20 s)
npm run build      # type-check + production build to dist/
npm run preview    # serve the production build
npm run lint
npm run deploy     # test, build for /word-hunt-solver/, and publish dist/ to the gh-pages branch
```

## Using it

- **Camera:** tap "Camera". The preview fills the screen (laptops also get a "Full screen" button). Point it at the board: it doesn't need to fit the dashed guide, be centred, or be straight. An outline follows the board and turns green when it locks on; hold still and it captures a burst of 6 frames over about a second, or tap "Capture". Uses the back camera on phones and the webcam on laptops, where the preview is mirrored so moving the phone feels natural (letters are always read from the un-mirrored frame). Needs https or localhost.
- **Screenshot:** tap "Upload screenshot", drop an image on the page, or paste with Ctrl/Cmd+V.
- **Check the highlighted tiles:** orange means an unsure read, purple means the frames disagreed. A small badge suggests the likely alternative. Tap the tile and type to fix it.
- **It learns from your fixes:** when you correct a tile after a read, its image is saved in this browser (localStorage) under the right letter, and later reads match against those samples first. "Forget them" at the bottom clears them.
- **Fix or enter letters:** tap a tile and type; focus moves to the next tile. Backspace and arrow keys work inside the grid. With no tile selected, just type: letters fill the next empty tile left-to-right, top-to-bottom (typing on a full board starts a new one). Pasting a run of letters into a tile fills forward from it. You can also type all the letters (16 or 25), row by row, into the text box.
- **Board size:** the 4×4 / 5×5 toggle beside the title sets the board, and your last choice is remembered. Letters typed so far carry over when you switch. A `?board=` link with 16 letters opens a 4×4. Reading a screenshot or photo picks the size from the tile layout and switches the toggle; if it guessed wrong, tap the other size right after the read to re-read the same image at that size. In the camera, Auto detects the size, and 4×4 / 5×5 forces one.
- **Results:** the board solves itself as soon as every tile is filled. Click a word, or use ↑/↓ (Home/End), to show its path: each tile is numbered in order with arrows between them, and the start tile glows green.
- **Ranking:** "Fastest points" (default) ranks by points per second of swiping; "Biggest words" by points. Each word shows its estimated swipe time, and the path shown is the quickest one to swipe (fewest and gentlest turns). Tune the timing in `src/timing.config.ts`.
- **Play mode:** tap "▶ Play" for one word at a time, very large, with its numbered path. Space (or tap the word or board) = next, Backspace = back, X = didn't count, Esc = done. Played words never come up twice on that board, and a running total shows points played vs the board's maximum.
- **Didn't count:** the ✕ on a word (or X with the list focused, or X in Play mode) hides it on this and every future board (saved in this browser). "Show them again" at the bottom restores them.
- **Share a board:** `?board=SERSPATGCLNIEATDORESPLSTE` prefills the grid.

## How it works

- `src/solver/`: pure TypeScript.
  - `trie.ts` builds a trie from the word list.
  - `solve.ts` runs a DFS from every tile over 8 neighbours, with no tile reuse, minimum 3 letters, and pruning on trie prefixes. A "Qu" tile spells two letters. For each word it keeps the path that is quickest to swipe.
  - `timing.ts` estimates swipe time for a path from `src/timing.config.ts`: a fixed cost per word, a cost per tile, a little extra for diagonal steps, and a cost for each change of direction that grows with its sharpness (45°, 90°, 135°, reversal). `rank.ts` orders words by points per second or by points.
  - `score.ts`: 3 letters = 100, 4 = 400, 5 = 800, 6 = 1400, 7 = 1800, 8 = 2200, then +400 for each extra letter.
  - `solver.worker.ts` loads `public/dict/enable1.txt` (the ENABLE list, public domain) and builds the trie once in a Web Worker, so the UI never blocks.
- `src/ocr/`: lazy-loaded on first use. `pipeline.ts` runs these steps on one image or a burst of frames:
  - `detectBoard.ts` finds an N x N lattice of tiles (each size in `src/boardSize.ts`, largest first) anywhere in the frame, rotated or in perspective, and fits a homography (`homography.ts`) from lattice to pixels. It rejects lattices that continue past N x N: that is what tells a 5x5 from the 4x4 inside it, and it also rules out keyboards and calendars. Forcing a size (the user's override) lifts that check.
  - `rectify.ts` samples each tile's inner 76% straight through the homography at 96x96 px: perspective-corrected, upscaled, and clear of tile edges and shadows.
  - `glyph.ts` stretches contrast, picks a threshold for each cell (Otsu), makes the letter dark-on-white, drops edges and specks, and outputs one image for Tesseract and a 32x32 one for template matching.
  - Each cell is read by learned templates first (`templates.ts`, nearest neighbour by correlation), then Tesseract.js (`tesseractEngine.ts`), then shape checks for letters OCR confuses (`shapes.ts`: I/L/T, E/F, U/V, O/Q/D/C and P, M/W/N, and Qu tiles).
  - `vote.ts` combines frames by a confidence-weighted vote, flags low-confidence or disputed cells, and stops re-reading cells once 3 frames agree.
  - The Tesseract worker, LSTM cores and English model are served from `public/tesseract/`.
- `src/camera/geometry.ts`: the guide, mapping between the visible part of the video and the screen (object-fit: cover, mirroring), and the "locked on" check. `src/components/Camera.tsx` scans the preview with `detectBoard` four times a second.
- `src/board.ts`: board-editing helpers for typing and pasting.
- `src/components/`: `Grid`, `WordList`, `Upload`, `Camera`.

## OCR accuracy

`src/ocr/accuracy.test.ts` runs the real Tesseract engine on six rendered boards (`src/ocr/__fixtures__/boards/`, made by `node scripts/make-board-fixtures.mjs`; six fonts, heavy on confusable letters, one Qu tile), as screenshots and as simulated camera shots (`__fixtures__/synth.ts`: off-centre, rotated, perspective, blur, noise, uneven light, glare). It compares the previous pipeline with the current one:

| 150 tiles each | before | after, 1 frame | after, 6 frames |
| --- | --- | --- | --- |
| Screenshots | 96.0% | 100% | n/a |
| Laptop webcam | 54.7% | 99.3% | 100% |
| Phone camera | 4.0% | 99.3% | 100% |
| Hard (far, steep angle, blur, glare; not tuned on) | 3.3% | 82.0% | 93.3%, every error flagged |

These are rendered fonts and simulated cameras, not photos of the real game, so expect lower numbers in practice; the flags and learning are there for the difference. To add a real photo, put it in the fixtures folder and its letters (16 or 25) and size in `boards.json`. Two 4x4 boards are tested separately: both are detected as 4x4 and read 100% as screenshots, webcam bursts and phone bursts, even with the app set to 5x5.

## Limits

- **Light tiles on a darker background:** the detector looks for a grid of light, roughly square tiles with gaps between them.
- **Board roughly upright:** tilts up to about 20° and moderate perspective are fine (tested to 14°); a board on its side is not.
- **"Qu" tiles** are recognised by OCR; typing into a tile always gives a single letter.
