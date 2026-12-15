/** Adapts a Tesseract.js worker to the pipeline's OcrEngine (browser or Node). */
import { PSM } from 'tesseract.js';
import type { ImageLike, Worker as TesseractWorker } from 'tesseract.js';
import type { RgbaImage } from './detectGrid';
import type { OcrEngine } from './pipeline';

const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/**
 * Tesseract's LSTM often returns nothing at all for a clear letter when a whitelist
 * is set (e.g. Helvetica "O", rounded "M"), so the first reads are unrestricted and
 * the caller maps the result to A-Z. The whitelisted modes are fallbacks.
 */
const MODES = {
  char: { tessedit_pageseg_mode: PSM.SINGLE_CHAR, tessedit_char_whitelist: '' },
  word: { tessedit_pageseg_mode: PSM.SINGLE_WORD, tessedit_char_whitelist: '' },
  charStrict: { tessedit_pageseg_mode: PSM.SINGLE_CHAR, tessedit_char_whitelist: UPPER },
  raw: { tessedit_pageseg_mode: PSM.RAW_LINE, tessedit_char_whitelist: UPPER },
} as const;

export function tesseractEngine(
  worker: TesseractWorker,
  encode: (img: RgbaImage) => Promise<ImageLike>,
): OcrEngine {
  let mode: keyof typeof MODES | null = null;
  return {
    async read(img, want) {
      if (mode !== want) {
        await worker.setParameters(MODES[want]);
        mode = want;
      }
      const { data } = await worker.recognize(await encode(img));
      return { text: data.text, confidence: data.confidence };
    },
  };
}
