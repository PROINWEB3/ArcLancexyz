// A small, independent QR code reader for the tests. It reads the picture the way the QR standard (ISO 18004) describes
// and does not share any code or table with the encoder: it reads the format bits, removes the mask, walks the
// modules in zigzag order, splits the codewords into blocks and CHECKS each block's error-correction bytes.
// It only reads what ArcLance draws: byte mode, error-correction level M, versions 1 to 10.

// Level M, versions 1..10: total codewords, error-correction codewords per block, number of blocks (from the standard).
const TOTAL = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
const EC_PER_BLOCK = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => ((((x + y) % 2) + ((x * y) % 3)) % 2) === 0,
];

// Reed-Solomon over GF(256) with the standard polynomial 0x11D.
const EXP = new Array(512), LOG = new Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);
function rsRemainder(data, degree) {
  let gen = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(gen.length + 1).fill(0);
    gen.forEach((c, j) => { next[j] ^= c; next[j + 1] ^= mul(c, EXP[i]); });
    gen = next;
  }
  const rem = new Array(degree).fill(0);
  for (const byte of data) {
    const factor = byte ^ rem.shift(); rem.push(0);
    for (let i = 0; i < degree; i++) rem[i] ^= mul(gen[i + 1], factor);
  }
  return rem;
}

function alignmentPositions(version) {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2, size = version * 4 + 17;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const pos = [6];
  for (let p = size - 7; pos.length < count; p -= step) pos.splice(1, 0, p);
  return pos;
}

/** `modules[y][x]` is true for a dark square. Returns the text the code carries, or throws when the code is not valid. */
export function decodeQr(modules) {
  const n = modules.length;
  const version = (n - 17) / 4;
  if (!Number.isInteger(version) || version < 1 || version > 10) throw new Error('unsupported size ' + n);
  const at = (x, y) => (modules[y][x] ? 1 : 0);

  // Format bits (15), read from the copy around the top-left finder, then the standard's XOR pattern removed.
  let fmt = 0;
  const spots = [];
  for (let i = 0; i < 6; i++) spots.push([8, i]);
  spots.push([8, 7], [8, 8], [7, 8]);
  for (let i = 9; i < 15; i++) spots.push([14 - i, 8]);
  spots.forEach(([x, y], i) => { fmt |= at(x, y) << i; });
  fmt ^= 0x5412;
  const level = (fmt >> 13) & 3, mask = (fmt >> 10) & 7;
  if (level !== 0) throw new Error('not error-correction level M');

  // Squares that are not data: finders with separators and format areas, timing lines, alignment patterns, version areas.
  const fn = Array.from({ length: n }, () => new Array(n).fill(false));
  const mark = (x0, y0, w, h) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) fn[y][x] = true; };
  mark(0, 0, 9, 9); mark(n - 8, 0, 8, 9); mark(0, n - 8, 9, 8);
  mark(6, 0, 1, n); mark(0, 6, n, 1);
  const pos = alignmentPositions(version);
  for (const cy of pos) for (const cx of pos) {
    if ((cx === 6 && cy === 6) || (cx === 6 && cy === n - 7) || (cx === n - 7 && cy === 6)) continue;
    mark(cx - 2, cy - 2, 5, 5);
  }
  if (version >= 7) { mark(n - 11, 0, 3, 6); mark(0, n - 11, 6, 3); }

  // Read the data squares in zigzag order, from the bottom right, removing the mask.
  const bits = [];
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < n; v++) for (let j = 0; j < 2; j++) {
      const x = right - j, upward = ((right + 1) & 2) === 0, y = upward ? n - 1 - v : v;
      if (fn[y][x]) continue;
      bits.push(at(x, y) ^ (MASKS[mask](x, y) ? 1 : 0));
    }
  }
  const raw = TOTAL[version];
  const bytes = [];
  for (let i = 0; i < raw; i++) { let b = 0; for (let k = 0; k < 8; k++) b = (b << 1) | bits[i * 8 + k]; bytes.push(b); }

  // Undo the interleaving and check every block's error-correction bytes.
  const nb = BLOCKS[version], ec = EC_PER_BLOCK[version];
  const shortLen = Math.floor(raw / nb), numShort = nb - (raw % nb);
  const dataLens = Array.from({ length: nb }, (_, i) => (i < numShort ? shortLen : shortLen + 1) - ec);
  const blocks = dataLens.map(() => ({ data: [], ec: [] }));
  let k = 0;
  for (let i = 0; i < Math.max(...dataLens); i++) for (let b = 0; b < nb; b++) if (i < dataLens[b]) blocks[b].data.push(bytes[k++]);
  for (let i = 0; i < ec; i++) for (let b = 0; b < nb; b++) blocks[b].ec.push(bytes[k++]);
  for (const blk of blocks) {
    const want = rsRemainder(blk.data, ec);
    if (want.join(',') !== blk.ec.join(',')) throw new Error('error-correction bytes do not match');
  }

  // Byte mode: 0100, then the length (8 bits up to version 9, 16 bits from version 10), then the bytes.
  const stream = blocks.flatMap((b) => b.data);
  let bitPos = 0;
  const take = (count) => { let v = 0; for (let i = 0; i < count; i++, bitPos++) v = (v << 1) | ((stream[bitPos >> 3] >> (7 - (bitPos & 7))) & 1); return v; };
  if (take(4) !== 4) throw new Error('not byte mode');
  const len = take(version <= 9 ? 8 : 16);
  const out = [];
  for (let i = 0; i < len; i++) out.push(take(8));
  return new TextDecoder().decode(Uint8Array.from(out));
}

/** Turns the SVG made by the app into modules (reads the path "Mx,yh1v1h-1z" squares and the quiet zone). */
export function modulesFromSvg(svg) {
  const view = svg.match(/viewBox="0 0 (\d+) (\d+)"/);
  const total = Number(view[1]);
  const cells = [...svg.matchAll(/M(\d+),(\d+)h1v1h-1z/g)].map((m) => [Number(m[1]), Number(m[2])]);
  const minX = Math.min(...cells.map((c) => c[0])), minY = Math.min(...cells.map((c) => c[1]));
  const border = Math.min(minX, minY); // the finder pattern touches the top-left corner of the code
  const size = total - border * 2;
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  for (const [x, y] of cells) modules[y - border][x - border] = true;
  return { modules, border };
}
