import { describe, expect, it } from 'vitest'
import { compressImage, compressedFileName, fitWithin } from './compress-image'

describe('fitWithin', () => {
  it('scales the longest side down to maxSide, keeping aspect', () => {
    expect(fitWithin(4000, 3000, 800)).toEqual({ width: 800, height: 600 })
    expect(fitWithin(3000, 4000, 800)).toEqual({ width: 600, height: 800 })
  })

  it('never scales up', () => {
    expect(fitWithin(640, 480, 800)).toEqual({ width: 640, height: 480 })
    expect(fitWithin(800, 800, 800)).toEqual({ width: 800, height: 800 })
  })

  it('keeps very thin images at least 1px', () => {
    expect(fitWithin(10000, 2, 800)).toEqual({ width: 800, height: 1 })
  })
})

describe('compressedFileName', () => {
  it('swaps the extension for .jpg', () => {
    expect(compressedFileName('IMG_1234.HEIC')).toBe('IMG_1234.jpg')
    expect(compressedFileName('photo.png')).toBe('photo.jpg')
    expect(compressedFileName('a.b.webp')).toBe('a.b.jpg')
  })

  it('handles names without an extension', () => {
    expect(compressedFileName('photo')).toBe('photo.jpg')
    expect(compressedFileName('')).toBe('image.jpg')
    expect(compressedFileName('.hidden')).toBe('.hidden.jpg')
  })
})

describe('compressImage', () => {
  it('returns small files untouched', async () => {
    const file = new File([new Uint8Array(1000)], 'a.jpg', { type: 'image/jpeg' })
    expect(await compressImage(file)).toBe(file)
  })

  it('returns the original when the image cannot be decoded', async () => {
    const file = new File([new Uint8Array(400 * 1024)], 'a.heic', { type: 'image/heic' })
    expect(await compressImage(file)).toBe(file)
  })
})
