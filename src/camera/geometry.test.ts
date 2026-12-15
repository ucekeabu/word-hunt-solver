import { describe, expect, it } from 'vitest'
import { boxToVideo, guideRect, quadSteady, videoToBox, visibleRegion } from './geometry'

describe('guideRect', () => {
  it('is a large centred square: ~86% of the shorter side', () => {
    const phone = guideRect(390, 844)
    expect(phone.w).toBe(phone.h)
    expect(phone.w).toBeCloseTo(390 * 0.86)
    expect(phone.x + phone.w / 2).toBeCloseTo(195)
    expect(phone.y + phone.h / 2).toBeCloseTo(422)
    expect(guideRect(1280, 720).w).toBeCloseTo(720 * 0.86)
  })
})

describe('visibleRegion', () => {
  it('crops the sides when a landscape video fills a portrait view', () => {
    // 1920x1080 in 390x844: scale 844/1080, visible width 390/scale px, centred.
    const r = visibleRegion(390, 844, 1920, 1080)
    expect(r.h).toBeCloseTo(1080)
    expect(r.w).toBeCloseTo(390 / (844 / 1080))
    expect(r.x + r.w / 2).toBeCloseTo(960)
    expect(r.y).toBe(0)
  })

  it('is the whole frame when the aspect ratios match', () => {
    expect(visibleRegion(640, 360, 1280, 720)).toEqual({ x: 0, y: 0, w: 1280, h: 720 })
  })
})

describe('videoToBox / boxToVideo', () => {
  it('round-trips a point and its rect', () => {
    const p = videoToBox({ x: 960, y: 540 }, 390, 844, 1920, 1080)
    expect(p.x).toBeCloseTo(195)
    expect(p.y).toBeCloseTo(422)
    const r = boxToVideo({ x: p.x, y: p.y, w: 10, h: 10 }, 390, 844, 1920, 1080)
    expect(r.x).toBeCloseTo(960)
    expect(r.y).toBeCloseTo(540)
  })

  it('flips x when the preview is mirrored', () => {
    const left = videoToBox({ x: 0, y: 360 }, 1280, 720, 1280, 720, true)
    expect(left.x).toBeCloseTo(1280)
    expect(left.y).toBeCloseTo(360)
  })
})

describe('quadSteady', () => {
  const quad = (dx: number) => [
    { x: 100 + dx, y: 100 },
    { x: 500 + dx, y: 100 },
    { x: 500 + dx, y: 500 },
    { x: 100 + dx, y: 500 },
  ]

  it('needs three detections in a row that barely move', () => {
    expect(quadSteady([quad(0), quad(5)], 1280, 720)).toBe(false)
    expect(quadSteady([quad(0), quad(5), quad(10)], 1280, 720)).toBe(true)
  })

  it('is broken by a missed detection or by movement', () => {
    expect(quadSteady([quad(0), null, quad(0)], 1280, 720)).toBe(false)
    expect(quadSteady([quad(0), quad(80), quad(0)], 1280, 720)).toBe(false)
  })
})
