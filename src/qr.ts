// QR codes drawn in the browser. Nothing is sent to any service: the text never leaves the page.
// The encoder is Project Nayuki's MIT-licensed QR Code generator (src/lib/vendor, license text kept next to it).
import { qrcodegen } from './vendor/qrcodegen'

const { QrCode, QrSegment } = qrcodegen

/** Largest QR version used. Version 10 at level M holds up to 213 bytes, enough for an address or a pay link. */
export const QR_MAX_VERSION = 10

/**
 * The dark and light squares of the QR code for `text`, or null when the text is empty or too long
 * (more than 213 bytes). Error correction is level M (about 15% of the code can be damaged) and is never raised.
 */
export function qrModules(text: string): boolean[][] | null {
  if (!text) return null
  try {
    const qr = QrCode.encodeSegments(QrSegment.makeSegments(text), QrCode.Ecc.MEDIUM, 1, QR_MAX_VERSION, -1, false)
    const rows: boolean[][] = []
    for (let y = 0; y < qr.size; y++) {
      const row: boolean[] = []
      for (let x = 0; x < qr.size; x++) row.push(qr.getModule(x, y))
      rows.push(row)
    }
    return rows
  } catch {
    return null
  }
}

/** The QR code as an SVG picture (sharp at any size, with the 4-square quiet zone scanners expect). Empty text gives ''. */
export function qrSvg(text: string, options: { border?: number; dark?: string; light?: string } = {}): string {
  const rows = qrModules(text)
  if (!rows) return ''
  const border = Math.max(0, options.border ?? 4)
  const dark = options.dark ?? '#000000'
  const light = options.light ?? '#ffffff'
  const size = rows.length + border * 2
  const cells: string[] = []
  rows.forEach((row, y) => row.forEach((on, x) => { if (on) cells.push(`M${x + border},${y + border}h1v1h-1z`) }))
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="${light}"/><path d="${cells.join('')}" fill="${dark}"/></svg>`
}

/** The same picture as a data: address that can be used as an image source. Empty text gives ''. */
export function qrDataUrl(text: string, options?: { border?: number; dark?: string; light?: string }): string {
  const svg = qrSvg(text, options)
  return svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` : ''
}
