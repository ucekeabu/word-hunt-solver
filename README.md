# Word Hunt Solver

Finds every word on a 5x5 Word Hunt board, with the path for each one. It runs entirely in the browser: no backend, and no CDNs at runtime.

## Run it

Needs Node.js 20+.

```bash
npm install
npm run dev        # http://localhost:5173
```

Other scripts:

```bash
npm test           # Vitest: solver, scoring, OCR grid detection and preprocessing
npm run build      # type-check + production build to dist/
npm run preview    # serve the production build
npm run lint
```

## Using it

- **Screenshot:** tap "Upload screenshot", drop an image on the page, or paste with Ctrl/Cmd+V. The letters are read into the grid. Tiles outlined in orange are low-confidence reads, so check them.
- **Camera:** tap "Camera" and fit the board inside the 5x5 guide. It captures by itself once the board has held still for about a second, or tap "Capture". The frame is read like a screenshot; if the grid isn't found, the letters inside the guide are read. Uses the back camera on phones and the webcam on laptops (needs https or localhost).
- **Fix or enter letters:** tap a tile and type; focus moves to the next tile. Backspace and arrow keys work inside the grid. With no tile selected, just type: letters fill the next empty tile left-to-right, top-to-bottom (typing on a full board starts a new one). Pasting a run of letters into a tile fills forward from it. You can also type all 25 letters, row by row, into the text box.
- **Results:** the board solves itself as soon as all 25 tiles are filled. Words are sorted by points, then A–Z. Click a word, or use ↑/↓ (Home/End), to light up its path. The start tile is green.
- **Share a board:** `?board=SERSPATGCLNIEATDORESPLSTE` prefills the grid.

## How it works

- `src/solver/`: pure TypeScript.
  - `trie.ts` builds a trie from the word list.
  - `solve.ts` runs a DFS from every tile over 8 neighbours, with no tile reuse, minimum 3 letters, and pruning on trie prefixes. It keeps one path per word and sorts by score descending, then alphabetically.
  - `score.ts`: 3 letters = 100, 4 = 400, 5 = 800, 6 = 1400, 7 = 1800, 8 = 2200, then +400 for each extra letter.
  - `solver.worker.ts` loads `public/dict/enable1.txt` (the ENABLE list, public domain) and builds the trie once in a Web Worker, so the UI never blocks. A solve takes about a millisecond.
- `src/ocr/`: lazy-loaded on first use.
  - `detectGrid.ts` finds the 5x5 lattice of light tiles.
  - `preprocess.ts` crops each cell to grayscale, applies an Otsu threshold, and normalises it to dark-on-white.
  - Tesseract.js reads each cell in single-character mode with an A–Z whitelist.
  - The Tesseract worker, LSTM cores and English model are served from `public/tesseract/`.
- `src/camera/geometry.ts`: where the guide sits, mapping it into video pixels (object-fit: cover), and the "held still" check. `src/components/Camera.tsx` scans the preview with `detectGrid` about three times a second.
- `src/board.ts`: board-editing helpers for typing and pasting.
- `src/components/`: `Grid`, `WordList`, `Upload`, `Camera`.

## Limits

- **OCR expects a normal phone screenshot:** light tiles on a darker background with gaps between tiles, not rotated or photographed at an angle. If the grid isn't found, the app falls back to a centred crop, and you fix letters by hand.
- **Single letters only:** no "Qu" tiles.
