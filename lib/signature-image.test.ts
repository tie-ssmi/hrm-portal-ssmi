import { describe, expect, test } from 'vitest'

import {
  SignatureError,
  checkUploadFile,
  findInkBounds,
  fitRect,
  flattenInk,
  whiteToTransparent,
} from './signature-image'

function rgba(pixels: number[][]): Uint8ClampedArray {
  return new Uint8ClampedArray(pixels.flat())
}

describe('whiteToTransparent', () => {
  test('white goes transparent, black stays opaque', () => {
    const data = rgba([
      [255, 255, 255, 255],
      [0, 0, 0, 255],
      [250, 250, 250, 255],
    ])
    whiteToTransparent(data, 200)
    expect(data[3]).toBe(0)
    expect(data[7]).toBe(255)
    expect(data[11]).toBe(0)
  })
  test('mid grey below threshold keeps partial alpha', () => {
    const data = rgba([[150, 150, 150, 255]])
    whiteToTransparent(data, 200)
    expect(data[3]).toBeGreaterThan(0)
    expect(data[3]).toBeLessThan(255)
  })
  test('near-threshold paper noise is dropped, not kept faint', () => {
    const data = rgba([[195, 195, 195, 255]])
    whiteToTransparent(data, 200)
    expect(data[3]).toBe(0)
  })
})

describe('flattenInk', () => {
  test('one ink colour, faint pixels cleared, alpha in 16 levels', () => {
    const data = rgba([
      [0, 0, 200, 255],
      [20, 20, 180, 100],
      [90, 90, 90, 10],
    ])
    flattenInk(data)
    expect(data.slice(0, 3)).toEqual(data.slice(4, 7))
    expect(data[2]).toBeGreaterThan(data[0])
    expect(data[3]).toBe(255)
    expect(data[7] % 17).toBe(0)
    expect(Array.from(data.slice(8))).toEqual([0, 0, 0, 0])
  })
})

describe('findInkBounds', () => {
  test('box around opaque pixels', () => {
    // 4×3, ink at (1,1) and (2,2)
    const w = 4
    const h = 3
    const data = new Uint8ClampedArray(w * h * 4)
    data[(1 * w + 1) * 4 + 3] = 255
    data[(2 * w + 2) * 4 + 3] = 255
    expect(findInkBounds(data, w, h)).toEqual({ x: 1, y: 1, w: 2, h: 2 })
  })
  test('blank → null', () => {
    expect(findInkBounds(new Uint8ClampedArray(16), 2, 2)).toBeNull()
  })
})

describe('fitRect', () => {
  test('wide ink is limited by width, centred vertically', () => {
    const r = fitRect(1000, 100)
    expect(r.w).toBe(696)
    expect(r.x).toBe(12)
    expect(Math.abs(r.y + r.h / 2 - 200)).toBeLessThanOrEqual(1)
  })
  test('tall ink (photo 4:6) is limited by height, centred horizontally', () => {
    const r = fitRect(400, 600)
    expect(r.h).toBe(376)
    expect(Math.abs(r.x + r.w / 2 - 360)).toBeLessThanOrEqual(1)
  })
})

test('checkUploadFile: PNG/JPG up to 5 MB only', () => {
  expect(() => checkUploadFile({ type: 'image/png', size: 1000 })).not.toThrow()
  expect(() => checkUploadFile({ type: 'image/jpeg', size: 1000 })).not.toThrow()
  expect(() => checkUploadFile({ type: 'image/gif', size: 1000 })).toThrow(SignatureError)
  expect(() => checkUploadFile({ type: 'image/png', size: 6 * 1024 * 1024 })).toThrow(SignatureError)
})
