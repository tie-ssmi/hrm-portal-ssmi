// Turns a drawn or uploaded signature into the one stored format: a 9:5 PNG,
// 720×400 px (fills the 54×30 mm PDF signature box), transparent background, ink trimmed and centred without
// stretching. The pixel helpers are pure (tested in signature-image.test.ts);
// normalizeSignature needs a browser canvas.
// Keep in step with the admin repo's src/utils/signatureImage.ts.

export const SIGNATURE_WIDTH = 720
export const SIGNATURE_HEIGHT = 400
export const SIGNATURE_MAX_BYTES = 200 * 1024
export const UPLOAD_MAX_BYTES = 5 * 1024 * 1024
// An uploaded signature narrower than this prints blurry.
export const UPLOAD_MIN_INK_WIDTH = 300
export const DEFAULT_BG_THRESHOLD = 200
// Pixels fainter than this are paper/JPEG noise, not ink: dropped.
export const MIN_INK_ALPHA = 40
const ALPHA_STEP = 17 // 16 alpha levels — keeps the PNG small
const PADDING = 12

export type SignatureImageError =
  | 'empty'
  | 'too-small'
  | 'bad-type'
  | 'too-large'
  | 'too-noisy'
  | 'unreadable'

export class SignatureError extends Error {
  code: SignatureImageError
  constructor(code: SignatureImageError) {
    super(`signature: ${code}`)
    this.name = 'SignatureError'
    this.code = code
  }
}

export const SIGNATURE_ERROR_MESSAGE: Record<SignatureImageError, string> = {
  empty: 'ບໍ່ພົບລາຍເຊັນ — ກະລຸນາເຊັນ ຫຼື ເລືອກຮູບອື່ນ',
  'too-small': 'ລາຍເຊັນໃນຮູບນ້ອຍເກີນໄປ (ພິມອອກມາຈະມົວ) — ກະລຸນາຖ່າຍໃກ້ຂຶ້ນ',
  'bad-type': 'ຮອງຮັບສະເພາະຮູບ PNG ຫຼື JPG',
  'too-large': 'ຮູບໃຫຍ່ເກີນ 5 MB',
  'too-noisy':
    'ພື້ນຫຼັງມີຈຸດລົບກວນຫຼາຍເກີນໄປ — ລອງເລື່ອນ "ລຶບພື້ນຫຼັງ" ໄປທາງຊ້າຍ ຫຼື ຖ່າຍໃໝ່ເທິງເຈ້ຍຂາວໃນບ່ອນແສງດີ',
  unreadable: 'ອ່ານຮູບບໍ່ໄດ້ — ກະລຸນາເລືອກຮູບອື່ນ',
}

// Light pixels become transparent; darker ones keep their colour, with alpha
// scaled by darkness so anti-aliased edges stay smooth. Mutates `data` (RGBA).
export function whiteToTransparent(data: Uint8ClampedArray, threshold: number): void {
  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
    if (lum >= threshold) {
      data[i + 3] = 0
    } else {
      const darkness = (threshold - lum) / threshold // 0..1
      const alpha = Math.round(data[i + 3] * Math.min(1, darkness * 2))
      data[i + 3] = alpha < MIN_INK_ALPHA ? 0 : alpha
    }
  }
}

// Final clean-up of the 720×400 output so the PNG stays small: faint pixels
// dropped, every ink pixel painted one colour (the alpha-weighted average ink
// colour), alpha rounded to 16 levels. Mutates `data` (RGBA).
export function flattenInk(data: Uint8ClampedArray): void {
  let r = 0
  let g = 0
  let b = 0
  let total = 0
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3]
    if (a < MIN_INK_ALPHA) continue
    r += data[i] * a
    g += data[i + 1] * a
    b += data[i + 2] * a
    total += a
  }
  const ink = total ? [Math.round(r / total), Math.round(g / total), Math.round(b / total)] : [0, 0, 0]
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3]
    if (a < MIN_INK_ALPHA) {
      data[i] = data[i + 1] = data[i + 2] = data[i + 3] = 0
    } else {
      data[i] = ink[0]
      data[i + 1] = ink[1]
      data[i + 2] = ink[2]
      data[i + 3] = Math.min(255, Math.round(a / ALPHA_STEP) * ALPHA_STEP)
    }
  }
}

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

// Smallest box holding every pixel with alpha above `minAlpha`, or null.
export function findInkBounds(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  minAlpha = 16,
): Rect | null {
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > minAlpha) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }
}

// Where a srcW×srcH box goes inside dstW×dstH: scaled to fit within the
// padding, aspect kept, centred. Small ink is scaled up too, so every
// signature fills the slot alike.
export function fitRect(
  srcW: number,
  srcH: number,
  dstW = SIGNATURE_WIDTH,
  dstH = SIGNATURE_HEIGHT,
  padding = PADDING,
): Rect {
  const scale = Math.min((dstW - 2 * padding) / srcW, (dstH - 2 * padding) / srcH)
  const w = Math.round(srcW * scale)
  const h = Math.round(srcH * scale)
  return { x: Math.round((dstW - w) / 2), y: Math.round((dstH - h) / 2), w, h }
}

export function checkUploadFile(file: { type: string; size: number }): void {
  if (file.type !== 'image/png' && file.type !== 'image/jpeg') throw new SignatureError('bad-type')
  if (file.size > UPLOAD_MAX_BYTES) throw new SignatureError('too-large')
}

export function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new SignatureError('unreadable'))
    }
    img.src = url
  })
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new SignatureError('unreadable'))), 'image/png'),
  )
}

// Draws `source` (an uploaded image or the pad's canvas), optionally drops the
// light background, trims to the ink and fits it into 720×400. Uploads must
// have ink at least UPLOAD_MIN_INK_WIDTH wide (in source pixels).
export async function normalizeSignature(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  opts: { removeBackground: boolean; threshold?: number; minInkWidth?: number },
): Promise<Blob> {
  const work = document.createElement('canvas')
  work.width = sourceWidth
  work.height = sourceHeight
  const ctx = work.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new SignatureError('unreadable')
  ctx.drawImage(source, 0, 0, sourceWidth, sourceHeight)
  const image = ctx.getImageData(0, 0, sourceWidth, sourceHeight)
  if (opts.removeBackground) {
    whiteToTransparent(image.data, opts.threshold ?? DEFAULT_BG_THRESHOLD)
    ctx.putImageData(image, 0, 0)
  }
  const ink = findInkBounds(image.data, sourceWidth, sourceHeight)
  if (!ink) throw new SignatureError('empty')
  if (opts.minInkWidth && ink.w < opts.minInkWidth) throw new SignatureError('too-small')

  const out = document.createElement('canvas')
  out.width = SIGNATURE_WIDTH
  out.height = SIGNATURE_HEIGHT
  const octx = out.getContext('2d')
  if (!octx) throw new SignatureError('unreadable')
  octx.imageSmoothingQuality = 'high'
  const dst = fitRect(ink.w, ink.h)
  octx.drawImage(work, ink.x, ink.y, ink.w, ink.h, dst.x, dst.y, dst.w, dst.h)
  const outImage = octx.getImageData(0, 0, SIGNATURE_WIDTH, SIGNATURE_HEIGHT)
  flattenInk(outImage.data)
  octx.putImageData(outImage, 0, 0)
  const blob = await canvasToPng(out)
  // Only a very noisy photo gets here: the source-file limit is checked earlier.
  if (blob.size > SIGNATURE_MAX_BYTES) throw new SignatureError('too-noisy')
  return blob
}

// An uploaded file → stored PNG.
export async function normalizeUploadedSignature(file: File, threshold: number): Promise<Blob> {
  checkUploadFile(file)
  const img = await loadImage(file)
  return normalizeSignature(img, img.naturalWidth, img.naturalHeight, {
    removeBackground: true,
    threshold,
    minInkWidth: UPLOAD_MIN_INK_WIDTH,
  })
}
