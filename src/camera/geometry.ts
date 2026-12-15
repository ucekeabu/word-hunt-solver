/**
 * Pure geometry for the camera view. The video fills the view with object-fit: cover,
 * so only part of each frame is visible; that visible part is what gets scanned, so
 * what you see is what is read. The guide is only a hint: the board is found anywhere.
 */
import type { Point } from '../ocr/homography'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** The guide: a square of about 86% of the view's shorter side, centred. */
export function guideRect(boxW: number, boxH: number, fraction = 0.86): Rect {
  const side = Math.max(0, Math.min(boxW, boxH) * fraction)
  return { x: (boxW - side) / 2, y: (boxH - side) / 2, w: side, h: side }
}

/** Scale and offset of a video drawn into the box with object-fit: cover. */
function cover(boxW: number, boxH: number, videoW: number, videoH: number) {
  const scale = Math.max(boxW / videoW, boxH / videoH)
  return { scale, ox: (boxW - videoW * scale) / 2, oy: (boxH - videoH * scale) / 2 }
}

/** The part of the video frame that is visible in the box, in video pixels. */
export function visibleRegion(boxW: number, boxH: number, videoW: number, videoH: number): Rect {
  const { scale, ox, oy } = cover(boxW, boxH, videoW, videoH)
  const x = Math.max(0, -ox / scale)
  const y = Math.max(0, -oy / scale)
  return { x, y, w: Math.min(videoW - x, boxW / scale), h: Math.min(videoH - y, boxH / scale) }
}

/** A rect in the box (CSS px, as displayed) mapped into video pixels. Mirroring is symmetric for centred rects. */
export function boxToVideo(rect: Rect, boxW: number, boxH: number, videoW: number, videoH: number): Rect {
  const { scale, ox, oy } = cover(boxW, boxH, videoW, videoH)
  return { x: (rect.x - ox) / scale, y: (rect.y - oy) / scale, w: rect.w / scale, h: rect.h / scale }
}

/** A point in video pixels to where it is drawn in the box (flipped if the preview is mirrored). */
export function videoToBox(
  p: Point,
  boxW: number,
  boxH: number,
  videoW: number,
  videoH: number,
  mirrored = false,
): Point {
  const { scale, ox, oy } = cover(boxW, boxH, videoW, videoH)
  const x = p.x * scale + ox
  return { x: mirrored ? boxW - x : x, y: p.y * scale + oy }
}

/**
 * True when the last `count` detections all found the board and its corners moved
 * less than `tolerance` (as a fraction of the frame diagonal) between them.
 * Corners are in the same frame coordinates; `null` marks a frame with no board.
 */
export function quadSteady(
  history: (Point[] | null)[],
  frameW: number,
  frameH: number,
  { count = 3, tolerance = 0.02 } = {},
): boolean {
  if (history.length < count) return false
  const recent = history.slice(-count)
  if (recent.some((q) => !q)) return false
  const diag = Math.hypot(frameW, frameH)
  const [first, ...rest] = recent as Point[][]
  return rest.every((q) => q.every((p, i) => Math.hypot(p.x - first[i].x, p.y - first[i].y) <= tolerance * diag))
}
