// Arc RPC endpoints: no dead host anywhere, fallback rules, wallet network entry and the plain error text.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = path.join(ROOT, 'node_modules/.cache/rpc-test'); fs.mkdirSync(tmp, { recursive: true });
const load = async (entry, name) => { const out = path.join(tmp, name + '.mjs'); await build({ entryPoints: [path.join(ROOT, entry)], bundle: true, format: 'esm', outfile: out, platform: 'node', logLevel: 'silent', define: { 'import.meta.env': '{}' } }); return import(pathToFileURL(out).href + '?t=' + Date.now()); };

const E = await load('src/lib/evm.ts', 'evm');
const C = await load('src/config/chain-config.ts', 'chain-config');

// Built from pieces so this file does not contain the dead host itself.
const DEAD_HOST = 'rpc.testnet.arc.' + 'network';
const LIST = ['https://rpc.testnet.arc.io', 'https://rpc.drpc.testnet.arc.io', 'https://rpc.quicknode.testnet.arc.io', 'https://rpc.blockdaemon.testnet.arc.io'];

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', 'dist', '.vercel'].includes(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (e.isFile() && fs.statSync(full).size < 5_000_000 && !/\.(png|jpe?g|gif|ico|woff2?|zip|bundle|pdf)$/i.test(e.name)) out.push(full);
  }
  return out;
}

test('the old Arc RPC host on the .network domain appears nowhere in the project', () => {
  const hits = [];
  for (const f of walk(ROOT)) {
    const rel = path.relative(ROOT, f);
    if (rel.startsWith('contracts/out') || rel.startsWith('contracts/cache')) continue;
    if (fs.readFileSync(f, 'utf8').includes(DEAD_HOST)) hits.push(rel);
  }
  assert.deepEqual(hits, [], 'files that still mention the dead RPC host');
});

test('the configured endpoints are the four checked ones, primary first', () => {
  assert.deepEqual([...C.ARC.rpcUrls], LIST);
  assert.equal(C.ARC.rpcUrl, LIST[0]);
  const arc = C.BRIDGE_CHAINS.find((c) => c.key === 'arc');
  assert.deepEqual([...C.rpcEndpoints(arc)], LIST);
  assert.deepEqual([...C.rpcEndpoints({ rpcUrl: 'https://example.invalid' })], ['https://example.invalid']);
});

// ── fallback rules ──
const realFetch = globalThis.fetch;
const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
async function withFetch(handlers, fn) {
  const calls = [];
  globalThis.fetch = async (url) => { calls.push(url); const h = handlers[url]; if (!h) throw new TypeError('no handler ' + url); return h(); };
  try { return await fn(calls); } finally { globalThis.fetch = realFetch; }
}
const A = 'https://a.test', B = 'https://b.test', Cc = 'https://c.test';
let n = 0; const fresh = (urls) => urls.map((u) => u + '/' + (++n)); // a new list each time so the "last good" memory does not carry over

test('a network error moves to the next endpoint', async () => {
  const [a, b] = fresh([A, B]);
  await withFetch({ [a]: () => { throw new TypeError('Failed to fetch'); }, [b]: () => reply(200, { result: '0x4cef52' }) }, async (calls) => {
    assert.equal(await E.rpcRequest([a, b], 'eth_chainId', []), '0x4cef52');
    assert.deepEqual(calls, [a, b]);
  });
});

test('an HTTP 5xx moves to the next endpoint', async () => {
  const [a, b] = fresh([A, B]);
  await withFetch({ [a]: () => reply(503, {}), [b]: () => reply(200, { result: '0x1' }) }, async (calls) => {
    assert.equal(await E.rpcRequest([a, b], 'eth_blockNumber', []), '0x1');
    assert.deepEqual(calls, [a, b]);
  });
});

test('a timeout moves to the next endpoint', async () => {
  const [a, b] = fresh([A, B]);
  await withFetch({ [a]: () => new Promise(() => {}), [b]: () => reply(200, { result: '0x2' }) }, async () => {
    // the first endpoint never answers: the abort signal is not honoured by this stub, so race it the way a browser would
    globalThis.fetch = async (url, o) => {
      if (url === a) return new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }))));
      return reply(200, { result: '0x2' });
    };
    assert.equal(await E.rpcRequest([a, b], 'eth_blockNumber', [], 60), '0x2');
  });
});

test('a JSON-RPC error is a real answer: it is returned and the next endpoint is NOT tried', async () => {
  const [a, b] = fresh([A, B]);
  await withFetch({ [a]: () => reply(200, { error: { message: 'execution reverted' } }), [b]: () => reply(200, { result: '0x1' }) }, async (calls) => {
    await assert.rejects(E.rpcRequest([a, b], 'eth_call', []), /execution reverted/);
    assert.deepEqual(calls, [a]);
  });
});

test('an HTTP 4xx is returned as an error and the next endpoint is NOT tried', async () => {
  const [a, b] = fresh([A, B]);
  await withFetch({ [a]: () => reply(403, {}), [b]: () => reply(200, { result: '0x1' }) }, async (calls) => {
    await assert.rejects(E.rpcRequest([a, b], 'eth_blockNumber', []), /HTTP 403/);
    assert.deepEqual(calls, [a]);
  });
});

test('when every endpoint is down, the error says so and names the last problem', async () => {
  const [a, b, c] = fresh([A, B, Cc]);
  await withFetch({ [a]: () => { throw new TypeError('Failed to fetch'); }, [b]: () => reply(502, {}), [c]: () => { throw new TypeError('Failed to fetch'); } }, async () => {
    await assert.rejects(E.rpcRequest([a, b, c], 'eth_blockNumber', []), /Could not reach the Arc RPC \(3 endpoints tried\)/);
  });
});

test('the endpoint that worked last is tried first next time', async () => {
  const [a, b] = fresh([A, B]);
  await withFetch({ [a]: () => { throw new TypeError('Failed to fetch'); }, [b]: () => reply(200, { result: '0x1' }) }, async (calls) => {
    await E.rpcRequest([a, b], 'eth_blockNumber', []);
    await E.rpcRequest([a, b], 'eth_blockNumber', []);
    assert.deepEqual(calls, [a, b, b]);
  });
});

test('a single URL still works the old way', async () => {
  const [a] = fresh([A]);
  await withFetch({ [a]: () => reply(200, { result: '0x9' }) }, async () => { assert.equal(await E.rpcCall(a, 'eth_chainId', []), '0x9'); });
});

// ── wallet side ──
test('wallet_addEthereumChain gets the whole list, or the single URL when none is given', async () => {
  const sent = [];
  const provider = { request: async ({ method, params }) => { sent.push({ method, params }); if (method === 'wallet_switchEthereumChain') throw Object.assign(new Error('unknown'), { code: 4902 }); return null; } };
  const base = { chainIdHex: '0x4CEF52', name: 'Arc Testnet', rpcUrl: LIST[0], explorerUrl: 'https://explorer.testnet.arc.io', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 } };
  await E.switchWalletChain(provider, { ...base, rpcUrls: LIST });
  assert.deepEqual(sent.find((s) => s.method === 'wallet_addEthereumChain').params[0].rpcUrls, LIST);
  sent.length = 0;
  await E.switchWalletChain(provider, base);
  assert.deepEqual(sent.find((s) => s.method === 'wallet_addEthereumChain').params[0].rpcUrls, [LIST[0]]);
});

test('the exact viem error from a dead wallet RPC becomes a plain message with the URL to set', () => {
  const msg = E.errorMessage(new Error('HTTP request failed.\n\nURL: https://' + DEAD_HOST + '/\nRequest body: {"method":"eth_blockNumber"}\n\nDetails: Failed to fetch\nVersion: viem@2.47.6'));
  assert.match(msg, /wallet could not reach its Arc Testnet RPC/);
  assert.ok(msg.includes('https://rpc.testnet.arc.io'), msg);
  assert.ok(!msg.includes('viem'), 'no library internals shown');
  assert.equal(E.errorMessage(new TypeError('Failed to fetch')), 'Network problem. Check your connection and try again.', 'other network errors keep their old text');
});
