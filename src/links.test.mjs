// Explorer links, the username registry default, and that the privacy wording in the app matches the code.
// No network and no key is used.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = path.join(ROOT, 'node_modules/.cache/links-test'); fs.mkdirSync(tmp, { recursive: true });
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const REGISTRY = '0x18B54eCC8D05Da7DD07F4E812063fE739fC8016F';

/** Bundle chain-config with a given import.meta.env. */
let n = 0;
async function chainConfig(env) {
  const out = path.join(tmp, `chain-config-${n++}.mjs`);
  await build({ entryPoints: [path.join(ROOT, 'src/config/chain-config.ts')], bundle: true, format: 'esm', outfile: out, platform: 'node', logLevel: 'silent', define: { 'import.meta.env': JSON.stringify(env) } });
  return import(pathToFileURL(out).href + '?v=' + n);
}

function walk(dir, files = []) {
  for (const name of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.join(dir, name.name);
    if (name.isDirectory()) { if (!['node_modules', '.git', 'dist', 'out', 'cache', 'artifacts', 'lib'].includes(name.name)) walk(rel, files); }
    else if (/\.(js|ts|tsx|mjs|cjs|md|html|json|toml|example)$/.test(name.name) || name.name === '.env.example') files.push(rel);
  }
  return files;
}

// ── explorer links ──
test('no link to testnet.arcscan.app is left in the app, api, docs or README', () => {
  const hits = [];
  for (const f of ['index.html', 'README.md', 'AGENTS.md', ...walk('src'), ...walk('api'), ...walk('docs'), ...walk('verification')]) {
    if (/testnet\.arcscan\.app/i.test(read(f))) hits.push(f);
  }
  assert.deepEqual(hits, [], 'still linking to the old explorer: ' + hits.join(', '));
});

test('transaction and address links use explorer.testnet.arc.io in the /tx/ format Blockscout serves', async () => {
  const C = await chainConfig({});
  assert.equal(C.ARC.explorerUrl, 'https://explorer.testnet.arc.io');
  assert.equal(C.arcTxUrl('0xabc'), 'https://explorer.testnet.arc.io/tx/0xabc');
  assert.equal(C.arcAltTxUrl, undefined, 'the second explorer helper is gone');
  assert.equal('altExplorerUrl' in C.ARC, false);
  const arc = C.BRIDGE_CHAINS.find((c) => c.isArc);
  assert.equal(C.chainTxUrl(arc, '0xabc'), 'https://explorer.testnet.arc.io/tx/0xabc');
});

// ── username registry default ──
test('the verified UsernameRegistry is the default and VITE_USERNAME_REGISTRY_ADDRESS still overrides it', async () => {
  assert.equal((await chainConfig({})).USERNAME_REGISTRY_ADDRESS, REGISTRY);
  assert.equal((await chainConfig({ VITE_USERNAME_REGISTRY_ADDRESS: '' })).USERNAME_REGISTRY_ADDRESS, REGISTRY);
  const other = '0x1111111111111111111111111111111111111111';
  assert.equal((await chainConfig({ VITE_USERNAME_REGISTRY_ADDRESS: other })).USERNAME_REGISTRY_ADDRESS, other);
  assert.equal((await chainConfig({ VITE_USERNAME_REGISTRY_ADDRESS: 'not-an-address' })).USERNAME_REGISTRY_ADDRESS, REGISTRY);
  assert.equal((await chainConfig({ VITE_USERNAME_REGISTRY_ADDRESS: 'none' })).USERNAME_REGISTRY_ADDRESS, '', 'none turns the registry off');
  assert.ok(read('verification/VERIFY.md').includes(REGISTRY), 'the default is the address verified in verification/VERIFY.md');
});

// ── README contract table matches the verification record ──
test('README lists the five verified contracts with explorer links and the right status', () => {
  const readme = read('README.md');
  const verify = read('verification/VERIFY.md');
  const expected = {
    UsernameRegistry: ['current', REGISTRY],
    ArcLanceInvoicePay: ['current', '0xc449aa97457daeb15f2b34c73657b55dbf248342'],
    ArcLanceEscrowV2: ['current', '0x957ad62cffe6038845a09506b18452320544950a'],
    'ArcLanceEscrow (old)': ['legacy, kept for existing data', '0xae2eca889198f06b808a043430e94bf062d38c61'],
    ArcLanceP2P: ['legacy, kept for existing data', '0xc1fe0448bfbdfaf1beace88f3a4b6275c2afcb4e'],
  };
  for (const [name, [status, addr]] of Object.entries(expected)) {
    const row = readme.split('\n').find((l) => l.startsWith('| ' + name + ' |'));
    assert.ok(row, name + ' row is missing');
    assert.ok(row.includes(`https://explorer.testnet.arc.io/address/${addr}`), name + ' link');
    assert.ok(row.trim().endsWith(`| ${status} |`), name + ' status');
    assert.ok(verify.toLowerCase().includes(addr.toLowerCase()), name + ' address is in VERIFY.md');
  }
  assert.ok(/early P2P ads contain test text that stays public on-chain; a P2P v2 contract is planned/.test(readme));
});

// ── privacy wording matches the code ──
test('the privacy page, terms, assistant and FAQ no longer say P2P details, notes or reasons are on-chain', () => {
  const stale = [
    'are stored on the blockchain and readable by anyone',
    'Payment details are stored publicly on the blockchain',
    'Payment details dey public for blockchain',
    'ادائیگی کی تفصیل بلاک چین پر سب کو نظر آتی ہے',
    'भुगतान की जानकारी ब्लॉकचेन पर सबको दिखती है',
    'পেমেন্টের তথ্য ব্লকচেইনে সবার জন্য দৃশ্যমান',
    'Invoices and usernames are stored locally',
    'Invoices, usernames, contacts and payment reminders.',
  ];
  const files = ['src/legacy/info-pages.js', 'src/assistant/knowledge.ts', 'src/assistant/lang-ur.ts', 'src/assistant/lang-hi.ts', 'src/assistant/lang-bn.ts', 'src/assistant/lang-pcm.ts', 'api/chat.js', 'docs/FAQ.md', 'index.html'];
  for (const f of files) for (const s of stale) assert.ok(!read(f).includes(s), `${f} still says: ${s}`);
});

test('the privacy page names usernames, the local QR, the browser-stored P2P details and the early P2P ads', () => {
  const t = read('src/legacy/info-pages.js');
  assert.match(t, /public and permanent/);
  assert.ok(!/qrserver/i.test(t), 'no QR service named');
  assert.match(t, /QR code on the Receive page is drawn in your browser/);
  assert.match(t, /private payment details you enter for an ad, and the random salt/);
  assert.match(t, /The 8 early P2P ads contain test text that stays public on-chain; a P2P v2 contract is planned \(docs\/p2p-v2-design\.md\)\./);
  assert.match(t, /not written to the blockchain/);
});

test('the AI assistant, its FAQ and the chat function say the same thing', () => {
  for (const f of ['src/assistant/knowledge.ts', 'api/chat.js', 'docs/FAQ.md']) {
    const t = read(f);
    assert.match(t, /8 early P2P ads contain test text that stays public on-chain; a P2P v2 contract is planned/, f + ' early ads note');
  }
  for (const f of ['api/chat.js', 'docs/FAQ.md']) {
    const t = read(f);
    assert.match(t, /UsernameRegistry/, f + ' username registry');
    assert.ok(!/qrserver/i.test(t), f + ' names no QR service');
    assert.match(t, /QR code is drawn in the browser/, f + ' says the QR is local');
    assert.match(t, /salted hash/i, f + ' salted hash');
  }
  assert.ok(read('api/chat.js').includes('https://explorer.testnet.arc.io'), 'chat prompt points to the new explorer');
});

// ---- Delivery 2: file checks for wording ----
const C2_SENTENCE = 'P2P on this testnet contract is experimental. After an order is marked paid there is no timeout. Disputes are decided by one arbiter. P2P v2 is planned.';

test('wording: the P2P experimental warning is in the P2P screen config, the docs, the FAQ, the chat prompt and the assistant', () => {
  for (const f of ['src/config/p2p-countries.ts', 'index.html', 'docs/FAQ.md', 'api/chat.js', 'src/assistant/knowledge.ts']) {
    assert.ok(read(f).includes(C2_SENTENCE), `${f} has the exact warning`);
  }
  for (const f of ['lang-bn', 'lang-hi', 'lang-pcm', 'lang-ur']) {
    assert.match(read(`src/assistant/${f}.ts`), /P2P v2/, `${f} mentions that P2P v2 is planned`);
  }
});

test('wording: no text still describes the old one-order escrow or its auto-release delay', () => {
  const stale = [/one order, one amount/i, /no milestones/i, /auto-release delay/i, /auto-release time/i, /ऑटो-रिलीज़ की अवधि/, /অটো-রিলিজের সময়/, /آٹو ریلیز کی مدت/];
  for (const f of ['docs/FAQ.md', 'api/chat.js', 'src/legacy/info-pages.js', 'src/assistant/knowledge.ts', 'src/assistant/lang-bn.ts', 'src/assistant/lang-hi.ts', 'src/assistant/lang-pcm.ts', 'src/assistant/lang-ur.ts']) {
    const text = read(f);
    for (const re of stale) assert.ok(!re.test(text), `${f} still has ${re}`);
  }
  assert.match(read('docs/FAQ.md'), /1 to 5 milestones[\s\S]*10 days/);
  assert.match(read('src/assistant/knowledge.ts'), /10 days to \*\*Approve\*\*/);
});

test('privacy of the tests: no real name or phone number is left in the test files', () => {
  for (const f of fs.readdirSync(path.join(ROOT, 'tests')).filter((n) => n.endsWith('.mjs'))) {
    const text = read(`tests/${f}`);
    assert.ok(!text.includes(('0300069' + '8887')), `${f} has no real phone number`);
    assert.ok(!new RegExp('Has' + 'nain').test(text), `${f} has no personal name`);
  }
});
