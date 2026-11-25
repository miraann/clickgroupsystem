import QRCode from 'qrcode'
import { gsv0 } from './commands'

/**
 * A QR code as an ESC/POS raster image (GS v 0), drawn at 8 dots/mm and scaled
 * by whole dots so it stays sharp: about `widthRatio` of the paper width, and
 * never smaller than `minScale` dots per QR module. Null if `text` can't be
 * encoded.
 *
 * Receipt footer QR: 0.40 / 2. Table menu QR (print/table-qr): 0.70 / 3, big
 * enough to scan easily off a ticket.
 */
export function buildQrBitmap(
  text: string,
  paperWidthMm: number,
  widthRatio: number,
  minScale: number,
): Uint8Array | null {
  try {
    const qr = QRCode.create(text, { errorCorrectionLevel: 'M' })
    const modules = qr.modules
    const size = modules.size
    const maxPx = Math.floor(paperWidthMm * 8 * widthRatio)
    const scale = Math.max(minScale, Math.floor(maxPx / size))
    const W = size * scale,
      H = size * scale
    const bytesPerRow = Math.ceil(W / 8)
    const packed = new Uint8Array(bytesPerRow * H)
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        if (modules.get(row, col)) {
          for (let sy = 0; sy < scale; sy++) {
            for (let sx = 0; sx < scale; sx++) {
              const px = col * scale + sx
              const py = row * scale + sy
              packed[py * bytesPerRow + Math.floor(px / 8)] |= 0x80 >> (px % 8)
            }
          }
        }
      }
    }
    return gsv0(packed, W, H)
  } catch {
    return null
  }
}
