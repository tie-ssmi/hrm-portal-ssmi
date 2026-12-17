// Shrinks a photo in the browser before upload. Phone cameras hand back
// 3–8 MB images, but a profile avatar is shown at a few hundred pixels, so the
// longest side is capped and the result re-encoded as JPEG.
//
// Never fails: whenever the browser can't decode the file (e.g. HEIC outside
// Safari) or the result isn't smaller, the original file is returned.

export const COMPRESS_MAX_SIDE = 800
export const COMPRESS_QUALITY = 0.8
// Files at or below this are uploaded as they are.
export const COMPRESS_SKIP_BYTES = 300 * 1024

// Size of a width×height image scaled down so its longest side is at most
// maxSide (never scaled up), aspect kept.
export function fitWithin(
  width: number,
  height: number,
  maxSide = COMPRESS_MAX_SIDE,
): { width: number; height: number } {
  const longest = Math.max(width, height)
  if (longest <= maxSide) return { width, height }
  const scale = maxSide / longest
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

export function compressedFileName(name: string): string {
  const dot = name.lastIndexOf('.')
  const base = dot > 0 ? name.slice(0, dot) : name || 'image'
  return `${base}.jpg`
}

export async function compressImage(
  file: File,
  opts: { maxSide?: number; quality?: number; skipBytes?: number } = {},
): Promise<File> {
  const {
    maxSide = COMPRESS_MAX_SIDE,
    quality = COMPRESS_QUALITY,
    skipBytes = COMPRESS_SKIP_BYTES,
  } = opts

  if (file.size <= skipBytes) return file
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file

  let bitmap: ImageBitmap | null = null
  try {
    // 'from-image' applies the EXIF rotation, so portrait phone photos stay upright.
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const { width, height } = fitWithin(bitmap.width, bitmap.height, maxSide)

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return file

    // JPEG has no alpha: paint white first so transparent PNGs don't turn black.
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, width, height)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, width, height)

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', quality),
    )
    if (!blob || blob.size === 0 || blob.size >= file.size) return file

    return new File([blob], compressedFileName(file.name), {
      type: 'image/jpeg',
      lastModified: Date.now(),
    })
  } catch {
    return file
  } finally {
    bitmap?.close()
  }
}
