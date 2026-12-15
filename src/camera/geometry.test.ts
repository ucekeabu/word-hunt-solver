import { describe, expect, it } from 'vitest'
import { BOTTOM_BAR, TOP_BAR, boxToVideo, expandClamped, guideRect, isSteady, normalise } from './geometry'

describe('guideRect', () => {
  it('is a square centred horizontally, between the bars, on a portrait phone', () => {
    const g = guideRect(390, 844)
    expect(g.w).toBe(g.h)
    expect(g.w).toBeCloseTo(390 * 0.88)
    expect(g.x + g.w / 2).toBeCloseTo(195)
    expect(g.y).toBeGreaterThanOrEqual(TOP_BAR)
    expect(g.y + g.h).toBeLessThanOrEqual(844 - BOTTOM_BAR)
  })

  it('is limited by height on a landscape laptop', () => {
    const g = guideRect(1280, 720)
    expect(g.w).toBeCloseTo((720 - TOP_BAR - BOTTOM_BAR) * 0.94)
  })
})

describe('boxToVideo', () => {
  it('maps through object-fit: cover when the video is wider than the box', () => {
    // 1920x1080 video in a 390x844 box: scale = 844/1080, cropped left and right.
    const scale = 844 / 1080
    const r = boxToVideo({ x: 0, y: 0, w: 390, h: 844 }, 390, 844, 1920, 1080)
    expect(r.h).toBeCloseTo(1080)
    expect(r.w).toBeCloseTo(390 / scale)
    expect(r.x + r.w / 2).toBeCloseTo(960) // still centred
  })

  it('is the identity when sizes match', () => {
    expect(boxToVideo({ x: 10, y: 20, w: 30, h: 30 }, 100, 100, 100, 100)).toEqual({ x: 10, y: 20, w: 30, h: 30 })
  })
})

describe('expandClamped', () => {
  it('adds a margin and stays inside the frame', () => {
    expect(expandClamped({ x: 100, y: 100, w: 100, h: 100 }, 0.1, 1000, 1000)).toEqual({ x: 90, y: 90, w: 120, h: 120 })
    expect(expandClamped({ x: 0, y: 0, w: 100, h: 100 }, 0.1, 105, 1000)).toEqual({ x: 0, y: 0, w: 105, h: 110 })
  })
})

describe('isSteady', () => {
  const s = (x: number, y = 0.1, size = 0.8) => ({ x, y, size })

  it('needs three close detections in a row', () => {
    expect(isSteady([s(0.1), s(0.11)])).toBe(false)
    expect(isSteady([s(0.1), s(0.11), s(0.105)])).toBe(true)
  })

  it('is broken by a missed frame, movement, or a grid that is too small', () => {
    expect(isSteady([s(0.1), null, s(0.1)])).toBe(false)
    expect(isSteady([s(0.1), s(0.2), s(0.1)])).toBe(false)
    expect(isSteady([s(0.1, 0.1, 0.3), s(0.1, 0.1, 0.3), s(0.1, 0.1, 0.3)])).toBe(false)
  })

  it('normalises by the crop', () => {
    expect(normalise({ x: 50, y: 25, size: 400 }, 500, 500)).toEqual({ x: 0.1, y: 0.05, size: 0.8 })
  })
})
