// Wallet RPC help: one shared helper explains a dead or old wallet RPC for EVERY on-chain action,
// the wallet network is checked before sending, and a new flow that skips the helper fails this file.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = path.join(ROOT, 'node_modules/.cache/wallet-rpc-help'); fs.mkdirSync(tmp, { recursive: true });
const load = async (entry, name) => { const out = path.join(tmp, name + '.mjs'); await build({ entryPoints: [path.join(ROOT, entry)], bundle: true, format: 'esm', outfile: out, platform: 'node', logLevel: 'silent', define: { 'import.meta.env': '{}' } }); return import(pathToFileURL(out).href + '?' + Date.now()); };
const E = await load('src/lib/evm.ts', 'evm');

const DEAD = 'rpc.testnet.arc.' + 'network'; // built from pieces: the dead host never appears in the source
const HELP = "Your wallet is using an old or unreachable Arc Testnet RPC address. In your wallet's network settings, set the RPC URL to https://rpc.testnet.arc.io (Chain ID 5042002) and try again.";
const viem = (details, extra = '') => new Error(`HTTP request failed.\n\nURL: https://${DEAD}/\nRequest body: {"method":"eth_getTransactionCount"${extra}}\n\nDetails: ${details}\nVersion: viem@2.47.6`);

test('the plain message is exactly the agreed text', () => {
  assert.equal(E.WALLET_RPC_HELP, HELP);
  assert.equal(E.walletRpcHelp(), HELP);
  assert.equal(E.walletRpcHelp({ name: 'Base Sepolia', rpcUrl: 'https://sepolia.base.org', chainId: 84532 }), "Your wallet is using an old or unreachable RPC address for Base Sepolia. In your wallet's network settings, set the RPC URL to https://sepolia.base.org (Chain ID 84532) and try again.");
});

test('these wallet failures all get the plain message', () => {
  const cases = [
    viem('Failed to fetch'),
    new Error('The request to ' + DEAD + ' failed'),
    new Error('HTTP request failed'),
    new Error('eth_getTransactionCount failed'),
    new TypeError('Failed to fetch'),
    new Error('NetworkError when attempting to fetch resource.'),
    Object.assign(new Error('Internal JSON-RPC error: network request timed out'), { code: -32603 }),
    Object.assign(new Error('could not complete the action'), { cause: viem('Failed to fetch') }),
    Object.assign(new Error('Internal error'), { data: { message: 'HTTP request failed' } }),
    { message: 'wrapped', error: { message: 'eth_getTransactionCount: Failed to fetch' } },
  ];
  for (const c of cases) assert.equal(E.explainTxErrorText(c), HELP, String(c.message || c));
});

test('rejections, reverts, balance problems and our own RPC list are NOT called a wallet RPC problem', () => {
  const rejected = Object.assign(new Error('User rejected the request.'), { code: 4001 });
  assert.equal(E.isWalletRpcError(rejected), false);
  assert.match(E.explainTxErrorText(rejected), /rejected/);
  assert.equal(E.isWalletRpcError(Object.assign(new Error('Internal JSON-RPC error: execution reverted'), { code: -32603 })), false);
  assert.equal(E.isWalletRpcError(new Error('insufficient funds for gas')), false);
  const ours = Object.assign(new Error('Could not reach the Arc RPC (4 endpoints tried). Last error: Failed to fetch'), { name: 'ArcRpcUnreachable' });
  assert.equal(E.isWalletRpcError(ours), false, 'our own endpoints being down is a different problem');
  assert.equal(E.isWalletRpcError(undefined), false);
});

test('the wallet network is checked before sending: switched, still wrong, or already right', async () => {
  const mk = (start, stuck) => { const calls = []; let id = start; return { calls, request: async ({ method }) => { calls.push(method); if (method === 'eth_chainId') return id; if (method === 'wallet_switchEthereumChain') { if (!stuck) id = '0x4cef52'; return null; } if (method === 'wallet_addEthereumChain') return null; throw new Error(method); } }; };
  const ok = mk('0x4cef52'); await E.ensureArcChain(ok); assert.deepEqual(ok.calls, ['eth_chainId'], 'already on Arc: nothing else is asked');
  const sw = mk('0x1'); await E.ensureArcChain(sw); assert.ok(sw.calls.includes('wallet_switchEthereumChain'));
  const stuck = mk('0x1', true);
  await assert.rejects(() => E.ensureArcChain(stuck), (e) => e.code === 'WRONG_CHAIN' && e.message === E.WRONG_CHAIN_HELP);
  assert.equal(E.WRONG_CHAIN_HELP, 'Your wallet is on a different network. Switch it to Arc Testnet (Chain ID 5042002) and try again.');
});

// ── every transaction flow must use the shared helper ──
// A source file that sends or signs (or waits for a receipt) must be listed here. A new flow that is not listed fails.
const SEND = /eth_sendTransaction|personal_sign|eth_signTypedData|runArcTx\(|_sendNativeTx\(|_sendTokenTx\(|payInvoiceOnchain\(|kit\.swap\(|sendUserOperation|waitForReceipt\(/;
const FLOWS = { // file -> what it does (each one imports explainTxError and shows its text for every failure)
  'src/legacy/05-tx-manager.js': 'Send, Invoice create (signature) and Invoice pay',
  'src/legacy/17-paylink-payer.js': 'Pay Link payment (plain and invoice-bound)',
  'src/legacy/16-rates-username.js': 'Username register and release',
  'src/legacy/20-escrow.js': 'Escrow create, deliver, approve, release, dispute, refund, claim',
  'src/legacy/21-p2p.js': 'P2P create ad, take, mark paid, confirm, dispute, cancel',
  'src/legacy/20b-profile.js': 'Freelancer profile registration',
  'src/legacy/08-swap.js': 'Swap through StableFX (approve and signatures)',
  'src/legacy/swap-appkit.js': 'Swap through App Kit',
  'src/legacy/09-bridge.js': 'Bridge approve, burn and receive',
  'src/legacy/23-site.js': 'Transaction toasts (pending, failed, unknown) and the switch-network button',
};
const SHARED = { // the helper itself and code that has no error text of its own (callers show it)
  'src/legacy/lib-tx.js': 'the shared helper: runArcTx, ensureArcWallet, explainTxError',
  'src/legacy/lib-invoice-pay.js': 'transport only: its callers 05 and 17 show the error',
  'src/lib/evm.ts': 'the shared pure helper and receipt waiting',
  'src/lib/appkit-sdk.ts': 'transport only: swap-appkit.js shows the error',
  'src/lib/stablefx.ts': 'builds typed data only: 08-swap.js signs and shows the error',
};
const EXEMPT = { // no wallet RPC involved, or not a user transaction
  'src/legacy/06-wallet-manager.js': 'sign-in signature (no RPC call)',
  'src/lib/passkey-wallet.ts': 'passkey wallet: Circle bundler, not the wallet RPC',
  'src/tracing.ts': 'a comment only',
};
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const sources = () => ['src/legacy', 'src/lib', 'src'].flatMap((d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).filter((e) => e.isFile() && /\.(js|ts|tsx)$/.test(e.name)).map((e) => d + '/' + e.name));

test('no source file sends, signs or waits for a receipt outside the listed flows', () => {
  const known = new Set([...Object.keys(FLOWS), ...Object.keys(SHARED), ...Object.keys(EXEMPT)]);
  const found = sources().filter((f) => SEND.test(strip(fs.readFileSync(path.join(ROOT, f), 'utf8'))));
  const unlisted = found.filter((f) => !known.has(f));
  assert.deepEqual(unlisted, [], 'a new transaction flow must use explainTxError (src/legacy/lib-tx.js) and be added to FLOWS: ' + unlisted.join(', '));
  for (const f of known) assert.ok(fs.existsSync(path.join(ROOT, f)), 'listed file is missing: ' + f);
});

test('every listed flow imports explainTxError and uses it for its failures', () => {
  for (const [f, what] of Object.entries(FLOWS)) {
    const src = strip(fs.readFileSync(path.join(ROOT, f), 'utf8'));
    assert.match(src, /import[^;]*\bexplainTxError\b[^;]*from '\.\/lib-tx\.js'/, `${f} (${what}) does not import explainTxError`);
    assert.ok((src.match(/explainTxError\(/g) || []).length >= 1, `${f} (${what}) never calls explainTxError`);
    const bad = src.split('\n').filter((l) => /\berrorMessage\(/.test(l) && !/(listErr|detailErr|adsErr|ordersErr|orderErr|ps\.err|console\.|paidReference)/.test(l));
    assert.deepEqual(bad, [], `${f} (${what}) shows a failure with errorMessage() instead of explainTxError(): ${bad.join(' | ')}`);
    assert.ok(!/\berrMsg\(e\)\s*[^;]*\bTransaction rejected in wallet/.test(src), `${f} calls every internal error a rejection`);
  }
});

test('the sending primitives check the network first, and the shared helper is wired the way the flows expect', () => {
  const tx = fs.readFileSync(path.join(ROOT, 'src/legacy/lib-tx.js'), 'utf8');
  assert.match(tx, /export async function ensureArcWallet[\s\S]*ensureArcChain\(/);
  assert.match(tx, /export function explainTxError[\s\S]*isWalletRpcError[\s\S]*offerCopyRpc/);
  assert.match(tx, /export async function runArcTx\(to, data, onStatus\) \{\s*await ensureArcWallet\(\)/);
  const mgr = fs.readFileSync(path.join(ROOT, 'src/legacy/05-tx-manager.js'), 'utf8');
  for (const fn of ['_sendNativeTx', '_sendTokenTx']) assert.match(mgr, new RegExp(`async function ${fn}\\([^)]*\\) \\{\\s*await ensureArcChain\\(provider\\)`), fn + ' checks the network first');
  assert.match(fs.readFileSync(path.join(ROOT, 'src/lib/appkit-swap.ts'), 'utf8'), /isWalletRpcError\(err\)\) return \{ kind: 'wallet-rpc'/);
});
