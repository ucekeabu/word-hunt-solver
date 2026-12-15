/**
 * Pure geometry for the camera view: where the on-screen guide sits, how it maps into
 * video pixels (the video is shown with object-fit: cover), and when a detected grid
 * has been steady long enough to capture.
 */
import type { GridSquare } from '../ocr/detectGrid'

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** Space kept clear for the top bar and the bottom controls, in CSS px. */
export const TOP_BAR = 64
export const BOTTOM_BAR = 150

/** The square guide, centred in the area between the top bar and the controls. */
export function guideRect(boxW: number, boxH: number): Rect {
  const areaH = Math.max(0, boxH - TOP_BAR - BOTTOM_BAR)
  const side = Math.max(0, Math.min(boxW * 0.88, areaH * 0.94, 640))
  return { x: (boxW - side) / 2, y: TOP_BAR + (areaH - side) / 2, w: side, h: side }
}

/** Map a rect in the displayed box to video pixels, for a video drawn with object-fit: cover. */
export function boxToVideo(rect: Rect, boxW: number, boxH: number, videoW: number, videoH: number): Rect {
  const scale = Math.max(boxW / videoW, boxH / videoH)
  const ox = (boxW - videoW * scale) / 2
  const oy = (boxH - videoH * scale) / 2
  return {
    x: (rect.x - ox) / scale,
    y: (rect.y - oy) / scale,
    w: rect.w / scale,
    h: rect.h / scale,
  }
}

/** Grow `rect` by `margin` (a fraction of its size) on every side, then clamp into the frame. */
export function expandClamped(rect: Rect, margin: number, frameW: number, frameH: number): Rect {
  const x0 = Math.max(0, Math.round(rect.x - rect.w * margin))
  const y0 = Math.max(0, Math.round(rect.y - rect.h * margin))
  const x1 = Math.min(frameW, Math.round(rect.x + rect.w * (1 + margin)))
  const y1 = Math.min(frameH, Math.round(rect.y + rect.h * (1 + margin)))
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) }
}

/** A detection, normalised to the crop it was found in (0..1), so frames of any size compare. */
export interface Sample {
  x: number
  y: number
  size: number
}

export const normalise = (g: GridSquare, cropW: number, cropH: number): Sample => ({
  x: g.x / cropW,
  y: g.y / cropH,
  size: g.size / Math.min(cropW, cropH),
})

/**
 * True when the last `count` samples all found a grid of a usable size that barely moved.
 * `null` entries are frames where no grid was found, which break the streak.
 */
export function isSteady(
  samples: (Sample | null)[],
  { count = 3, tolerance = 0.03, minSize = 0.45 } = {},
): boolean {
  if (samples.length < count) return false
  const recent = samples.slice(-count)
  if (recent.some((s) => !s || s.size < minSize)) return false
  const [first, ...rest] = recent as Sample[]
  return rest.every(
    (s) =>
      Math.abs(s.x - first.x) <= tolerance &&
      Math.abs(s.y - first.y) <= tolerance &&
      Math.abs(s.size - first.size) <= tolerance,
  )
}
