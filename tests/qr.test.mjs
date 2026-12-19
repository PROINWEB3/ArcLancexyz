// The Receive QR code is drawn in the browser by the vendored MIT encoder. These tests read the picture back with an
// independent reader (tests/helpers/qr-decode.mjs) and require the exact text, and they fail if a QR web service returns.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { decodeQr, modulesFromSvg } from './helpers/qr-decode.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = path.join(ROOT, 'node_modules/.cache/qr-test'); fs.mkdirSync(tmp, { recursive: true });
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const out = path.join(tmp, 'qr.mjs');
await build({ entryPoints: [path.join(ROOT, 'src/lib/qr.ts')], bundle: true, format: 'esm', outfile: out, platform: 'node', logLevel: 'silent' });
const Q = await import(pathToFileURL(out).href);

const ADDRESS = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const PAY_LINK = 'https://arclance.xyz/pay/0x70997970C51812dc3A010C7d01b50e0d17dc79C8/25/Logo-design?inv=INV-100';
const PAYMENT_URI = 'ethereum:0x3600000000000000000000000000000000000000@5042002/transfer?address=0x70997970C51812dc3A010C7d01b50e0d17dc79C8&uint256=25000000';

test('QR: a wallet address, a pay link and a payment string decode to exactly the text that was given', () => {
  for (const text of [ADDRESS, ADDRESS.toLowerCase(), PAY_LINK, PAYMENT_URI]) {
    assert.equal(decodeQr(Q.qrModules(text)), text);
  }
});

test('QR: the SVG the page shows decodes to the exact text, with the 4-square quiet zone', () => {
  const svg = Q.qrSvg(ADDRESS);
  const { modules, border } = modulesFromSvg(svg);
  assert.equal(border, 4, 'quiet zone of 4 squares');
  assert.equal(decodeQr(modules), ADDRESS);
  const url = Q.qrDataUrl(ADDRESS);
  assert.ok(url.startsWith('data:image/svg+xml;charset=utf-8,'));
  assert.equal(decodeURIComponent(url.slice('data:image/svg+xml;charset=utf-8,'.length)), svg);
});

test('QR: every length from 1 to 213 bytes, plain text with accents, and the exact limit', () => {
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed; };
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789:/?&=._-@';
  for (let len = 1; len <= 213; len++) {
    let text = 'a'; // a lowercase letter keeps the code in byte mode, which is what ArcLance draws
    while (text.length < len) text += alphabet[rnd() % alphabet.length];
    assert.equal(decodeQr(Q.qrModules(text)), text, 'length ' + len);
  }
  assert.equal(decodeQr(Q.qrModules('Récu $ 100 – é')), 'Récu $ 100 – é');
  assert.equal(Q.qrModules('a'.repeat(214)), null, 'longer than the largest code ArcLance draws');
  assert.equal(Q.qrSvg('a'.repeat(214)), '');
  assert.equal(Q.qrSvg(''), '');
  assert.equal(Q.qrDataUrl(''), '');
});

test('QR: the reader really checks the picture (a flipped square or a wrong text is caught)', () => {
  const m = Q.qrModules(ADDRESS);
  assert.notEqual(decodeQr(m), 'x' + ADDRESS);
  const bad = m.map((r) => r.slice());
  const last = bad.length - 1;
  bad[last][last] = !bad[last][last]; // the first data square (bottom right corner) flipped
  assert.throws(() => decodeQr(bad));
});

test('QR: no QR web service is used anywhere in the app code, and the license text is kept next to the encoder', () => {
  for (const f of ['src/legacy/07-wallet-dropdown-receive.js', 'src/lib/qr.ts', 'index.html', 'api/chat.js', 'docs/FAQ.md', 'README.md', 'src/legacy/info-pages.js']) {
    assert.ok(!/qrserver/i.test(read(f)), f + ' does not name a QR service');
  }
  assert.match(read('src/legacy/07-wallet-dropdown-receive.js'), /qrDataUrl\(/);
  const license = read('src/lib/vendor/qrcodegen.LICENSE.txt');
  assert.match(license, /Project Nayuki/);
  assert.match(license, /Permission is hereby granted, free of charge/);
  assert.match(read('src/lib/vendor/qrcodegen.ts'), /MIT License/);
});
