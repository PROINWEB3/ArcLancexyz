// Invoice payments, escrow v2 matching, pay links and the card-purchase proxy. No network and no key is used.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = path.join(ROOT, 'node_modules/.cache/invoice-v2-test'); fs.mkdirSync(tmp, { recursive: true });
const load = async (entry, name) => { const out = path.join(tmp, name + '.mjs'); await build({ entryPoints: [path.join(ROOT, entry)], bundle: true, format: 'esm', outfile: out, logLevel: 'silent', platform: 'node', packages: 'external' }); return import(pathToFileURL(out).href + '?v=' + Date.now()); };

const V = await load('src/lib/invoice-v2.ts', 'invoice-v2');
const R = await load('src/lib/reputation.ts', 'reputation');
const L = await load('src/legacy/lib-paylink.js', 'paylink');
const O = await import(pathToFileURL(path.join(ROOT, 'api/onramp.js')).href);

const PAYEE = '0xca56f8482b2b242427ce6e1fb0e8c5591baf06b1';
const USDC = '0x3600000000000000000000000000000000000000';
const EURC = '0x89B50855Aa3bE2F677cD6303Cec089B5F319D72a';
const REF1 = '0x' + '0'.repeat(63) + '1';

// ── invoice ID: must equal what the deployed contract computes ──
test('invoice ID matches ArcLanceInvoicePay.invoiceIdOf read from the live Arc Testnet deployment', () => {
  const id = V.invoiceIdOf({ payee: PAYEE, token: 'USDC', amount: 1000000n, ref: REF1 });
  assert.equal(id, '0x38d640c0e3e87fcd196c9e98479afcd8340615abf92ddebf865325278168b150');
});

test('the invoice ID changes when payee, token, amount or reference changes', () => {
  const base = { payee: PAYEE, token: 'USDC', amount: 1000000n, ref: REF1 };
  const id = V.invoiceIdOf(base);
  assert.notEqual(id, V.invoiceIdOf({ ...base, payee: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' }));
  assert.notEqual(id, V.invoiceIdOf({ ...base, token: 'EURC' }));
  assert.notEqual(id, V.invoiceIdOf({ ...base, amount: 1000001n }));
  assert.notEqual(id, V.invoiceIdOf({ ...base, ref: V.invoiceRefOf('INV-002') }));
  assert.equal(id, V.invoiceIdOf({ ...base, payee: PAYEE.toUpperCase().replace('0X', '0x') }), 'address case does not matter');
});

test('amounts become exact 6-decimal units and anything else is refused', () => {
  assert.equal(V.invoiceUnits('250'), 250000000n);
  assert.equal(V.invoiceUnits('12.5'), 12500000n);
  assert.equal(V.invoiceUnits('0.000001'), 1n);
  for (const bad of ['0', '0.0', '-5', '1.1234567', 'abc', '', '1e3', ' ', '1,5']) assert.equal(V.invoiceUnits(bad), null, bad);
});

test('terms are built only from a complete invoice', () => {
  const ok = V.termsFromInvoice({ walletAddr: PAYEE, number: ' INV-001 ', amount: '250' });
  assert.equal(ok.amount, 250000000n);
  assert.equal(ok.token, 'USDC');
  assert.equal(ok.ref, V.invoiceRefOf('INV-001'), 'the number is trimmed');
  assert.equal(V.termsFromInvoice({ walletAddr: 'ali-hassan', number: 'INV-1', amount: '5' }), null, 'a name is not an address');
  assert.equal(V.termsFromInvoice({ walletAddr: PAYEE, number: '', amount: '5' }), null);
  assert.equal(V.termsFromInvoice({ walletAddr: PAYEE, number: 'INV-1', amount: '5.5555555' }), null);
  assert.equal(V.termsFromInvoice(null), null);
});

// ── status decision: Paid only on an exact match ──
const terms = { payee: '0xcA56F8482b2B242427ce6e1fB0E8c5591BAF06b1', token: 'USDC', amount: 250000000n, ref: V.invoiceRefOf('INV-001') };
const esc = (over = {}) => ({ id: '7', freelancer: terms.payee, token: USDC, invoiceRef: terms.ref, totalAmount: 250000000n, releasedAmount: 0n, milestoneCount: 2, finishedCount: 0, ...over });

test('a recorded payment of the exact invoice is Paid', () => {
  const s = V.decideStatus(terms, true, []);
  assert.deepEqual([s.state, s.via], ['paid', 'invoice-pay']);
});

test('nothing recorded and no escrow is Unpaid', () => {
  assert.equal(V.decideStatus(terms, false, []).state, 'unpaid');
});

test('an escrow counts only when freelancer, token, total and reference all match', () => {
  assert.equal(V.decideStatus(terms, false, [esc()]).state, 'in-escrow');
  assert.equal(V.decideStatus(terms, false, [esc({ freelancer: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' })]).state, 'unpaid');
  assert.equal(V.decideStatus(terms, false, [esc({ token: EURC })]).state, 'unpaid');
  assert.equal(V.decideStatus(terms, false, [esc({ totalAmount: 249999999n })]).state, 'unpaid');
  assert.equal(V.decideStatus(terms, false, [esc({ invoiceRef: V.invoiceRefOf('INV-002') })]).state, 'unpaid');
});

test('an escrow is Paid only when every milestone finished and the full total was released', () => {
  assert.equal(V.decideStatus(terms, false, [esc({ finishedCount: 2, releasedAmount: 250000000n })]).state, 'paid');
  assert.equal(V.decideStatus(terms, false, [esc({ finishedCount: 1, releasedAmount: 125000000n })]).state, 'in-escrow');
  assert.equal(V.decideStatus(terms, false, [esc({ finishedCount: 2, releasedAmount: 0n })]).state, 'unpaid', 'refunded in full');
  assert.equal(V.decideStatus(terms, false, [esc({ finishedCount: 2, releasedAmount: 125000000n })]).state, 'unpaid', 'split by a dispute is not Paid');
});

test('extra matching escrows are reported, never double counted', () => {
  const s = V.decideStatus(terms, false, [esc({ id: '1', finishedCount: 2, releasedAmount: 250000000n }), esc({ id: '2' }), esc({ id: '3' })]);
  assert.equal(s.state, 'paid');
  assert.equal(s.escrowId, '1');
  assert.equal(s.extraEscrows, 2);
});

// ── pay links ──
test('an invoice pay link carries the invoice number and reads back the same terms', () => {
  const link = L.buildPayLink(PAYEE, '250', 'INV-001', '', 'INV-001');
  assert.equal(link, `https://arclance.xyz/pay/${PAYEE}/250/INV-001?inv=INV-001`);
  const u = new URL(link);
  const parsed = L.parsePayPath(u.pathname, '', u.search);
  assert.deepEqual(parsed.invoice, { number: 'INV-001', token: 'USDC' });
  assert.equal(parsed.amountText, '250', 'the exact amount text is kept');
});

test('a link without an invoice number is unchanged', () => {
  assert.equal(L.buildPayLink(PAYEE, 10, 'INV-001'), `https://arclance.xyz/pay/${PAYEE}/10/INV-001`);
  assert.equal(L.buildPayLink(PAYEE, 10, 'x', 'ali-hassan', 'INV-9'), `https://arclance.xyz/pay/${PAYEE}/10/x?u=ali-hassan&inv=INV-9`);
  assert.equal(L.buildPayLink(PAYEE, '', 'x', '', 'INV-9'), `https://arclance.xyz/pay/${PAYEE}`, 'no amount, no invoice part');
  assert.equal(L.parsePayPath(`/pay/${PAYEE}/10/x`, '', '').invoice, null);
});

test('hostile invoice parameters are refused', () => {
  assert.equal(V.invoiceFromSearch('?inv=' + 'a'.repeat(65)), null);
  assert.equal(V.invoiceFromSearch('?inv='), null);
  assert.equal(V.invoiceFromSearch('?inv=INV-1&tk=DAI').token, 'USDC', 'an unknown token falls back to USDC');
  assert.equal(V.invoiceFromSearch('?inv=INV-1&tk=eurc').token, 'EURC');
});

test('the payment call data is for payInvoice with the exact terms', async () => {
  const { decodeFunctionData } = await import('viem');
  const { INVOICE_PAY_ABI } = await load('src/contracts/invoice-pay-abi.ts', 'invoice-abi');
  const data = V.encodePayInvoice(terms, 'Invoice INV-001 for TestSeller 03000000000');
  const d = decodeFunctionData({ abi: INVOICE_PAY_ABI, data });
  assert.equal(d.functionName, 'payInvoice');
  assert.deepEqual(d.args.slice(0, 4), [terms.payee, USDC, terms.amount, terms.ref]);
  assert.equal(d.args[4], '', 'the note is always empty on chain: the invoice is identified by its hash only');
  assert.ok(!data.toLowerCase().includes(Buffer.from('INV-001').toString('hex')), 'the plain invoice number is not in the calldata');
});

// ── reputation helpers ──
test('the new profile number is read from the registration receipt', () => {
  const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
  const pad = (a) => '0x' + a.replace('0x', '').toLowerCase().padStart(64, '0');
  const mint = { address: '0x8004A818BFB912233c491871b3d84c89A494BD9e', topics: [TRANSFER, pad('0x0'), pad(PAYEE), pad('0x2a')] };
  assert.equal(R.agentIdFromLogs([mint], PAYEE), 42n);
  assert.equal(R.agentIdFromLogs([{ ...mint, address: '0x000000000000000000000000000000000000dEaD' }], PAYEE), null, 'another contract is ignored');
  assert.equal(R.agentIdFromLogs([mint], '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'), null, 'a mint to someone else is ignored');
});

test('the agent card is a data URI with the registration type and no hosting needed', () => {
  const uri = R.buildAgentURI({ name: ' Ali ', description: 'Designer', payLink: 'https://arclance.xyz/pay/x' });
  assert.ok(uri.startsWith('data:application/json;base64,'));
  const json = JSON.parse(Buffer.from(uri.split(',')[1], 'base64').toString());
  assert.equal(json.type, 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1');
  assert.equal(json.name, 'Ali');
  assert.equal(json.services[0].endpoint, 'https://arclance.xyz/pay/x');
});

// ── card-purchase proxy: the challenge ──
test('the proxy is off without its secrets and refuses a LIVE key', () => {
  assert.equal(O.resolveConfig({}).state, 'not_configured');
  assert.equal(O.resolveConfig({ CIRCLE_API_KEY: 'TEST_API_KEY:a:b' }).state, 'not_configured', 'needs the nonce secret too');
  assert.equal(O.resolveConfig({ CIRCLE_API_KEY: 'LIVE_API_KEY:a:b', ONRAMP_NONCE_SECRET: 'x'.repeat(20) }).state, 'mainnet_blocked');
  const ok = O.resolveConfig({ CIRCLE_API_KEY: 'TEST_API_KEY:a:b', ONRAMP_NONCE_SECRET: 'x'.repeat(20) });
  assert.equal(ok.state, 'ready');
  assert.equal(ok.baseUrl, 'https://api-test.circle.com');
});

test('a challenge token works once for its own address and expires', () => {
  const secret = 's'.repeat(32);
  const t = O.makeToken(secret, PAYEE, 1_000_000_000_000);
  assert.equal(O.tokenValid(secret, PAYEE, t, 1_000_000_000_000 + 1000), true);
  assert.equal(O.tokenValid(secret, PAYEE, t, 1_000_000_000_000 + 6 * 60 * 1000), false, 'expired after 5 minutes');
  assert.equal(O.tokenValid(secret, '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', t, 1_000_000_000_000 + 1000), false, 'bound to the address');
  assert.equal(O.tokenValid('other-secret-other-secret-other', PAYEE, t, 1_000_000_000_000 + 1000), false, 'bound to the server secret');
  assert.equal(O.tokenValid(secret, PAYEE, t.slice(0, -1) + (t.slice(-1) === '0' ? '1' : '0'), 1_000_000_000_000 + 1000), false, 'tampered');
  assert.equal(O.tokenValid(secret, PAYEE, '', 1), false);
});

test('the proxy answers 503 when it is not configured and never touches Circle', async () => {
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } };
  await O.default({ url: '/api/onramp?action=nonce&address=' + PAYEE, method: 'GET', headers: { 'x-forwarded-for': '9.9.9.9' } }, res, {});
  assert.equal(res.statusCode, 503);
  assert.equal(JSON.parse(res.body).error, 'not_configured');
});

test('the proxy rejects a session request with a wrong destination or no signature', async () => {
  const env = { CIRCLE_API_KEY: 'TEST_API_KEY:a:b', ONRAMP_NONCE_SECRET: 'n'.repeat(32) };
  const call = async (url, body) => {
    const res = { headers: {}, setHeader() {}, end(b) { this.body = b; } };
    await O.default({ url, method: 'POST', headers: { 'x-forwarded-for': '8.8.8.' + Math.floor(Math.random() * 200) }, body }, res, env);
    return res.statusCode;
  };
  assert.equal(await call('/api/onramp?action=session&token=x&signature=0x12', { appUserId: 'wallet:' + PAYEE, destinationAddress: PAYEE }), 401);
  assert.equal(await call('/api/onramp?action=session', { appUserId: 'wallet:someone-else', destinationAddress: PAYEE }), 401, 'user id must match the destination');
  assert.equal(await call('/api/onramp?action=nope', {}), 404);
});
