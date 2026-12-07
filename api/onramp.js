// ArcLance card-purchase proxy (Circle Onramp).
//
// The Onramp API key is a SERVER-SIDE SECRET: a static page cannot hold it, so this function mints the short-lived
// onramp session. It never returns the key. Environment (server only, no VITE_ prefix except the public widget URL):
//
//   CIRCLE_API_KEY            required. A Circle API key. Testnet key (TEST_API_KEY:...) for the sandbox.
//   ONRAMP_NONCE_SECRET       required. Any long random string; signs the one-time challenge.
//   ONRAMP_API_BASE_URL       optional. Defaults to the sandbox API https://api-test.circle.com.
//   ONRAMP_WIDGET_BASE_URL    optional. Defaults to https://onramp-sandbox.arc.io (must equal VITE_ONRAMP_WIDGET_BASE_URL).
//   ONRAMP_REFERRER_DOMAIN    optional. Bare hostname, for embedded card checkout in production.
//   ARC_TESTNET_RPC_URL       optional. RPC used to check passkey (smart wallet) signatures. Defaults to Arc's public RPC.
//
// This app is testnet-only, so a LIVE key is refused. The wallet that receives the purchase must prove it owns the
// address by signing a one-time challenge (works for normal wallets and for passkey smart wallets, ERC-1271 / ERC-6492).
// Runs as a Vercel serverless function (api/onramp.js) and, in development, through a Vite middleware.

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createPublicClient, http, isAddress, getAddress } from 'viem';

const SANDBOX_API = 'https://api-test.circle.com';
const SANDBOX_WIDGET = 'https://onramp-sandbox.arc.io';
// arc-studio-allow-onchain-literal: same public endpoint as ARC.rpcUrl in src/config/chain-config.ts (this file cannot import TypeScript on Vercel)
const ARC_TESTNET_RPC = 'https://rpc.testnet.arc.io';
const ARC_TESTNET_ID = 5042002;
const CHALLENGE_MS = 5 * 60 * 1000;
const hits = new Map();

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 8000) throw new Error('too_large');
  }
  return raw ? JSON.parse(raw) : {};
}

function limited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 60000);
  list.push(now);
  hits.set(ip, list);
  return list.length > 20;
}

/** What the environment allows. The key is only ever handed to Circle. */
export function resolveConfig(env) {
  const key = String(env.CIRCLE_API_KEY || '').trim();
  const secret = String(env.ONRAMP_NONCE_SECRET || '').trim();
  if (!key || secret.length < 16) return { state: 'not_configured' };
  if (key.startsWith('LIVE_API_KEY')) return { state: 'mainnet_blocked' };
  return {
    state: 'ready', key, secret,
    baseUrl: String(env.ONRAMP_API_BASE_URL || SANDBOX_API).trim(),
    widgetBaseUrl: String(env.ONRAMP_WIDGET_BASE_URL || env.VITE_ONRAMP_WIDGET_BASE_URL || SANDBOX_WIDGET).trim(),
    referrerDomain: String(env.ONRAMP_REFERRER_DOMAIN || '').trim() || undefined,
    rpcUrl: String(env.ARC_TESTNET_RPC_URL || ARC_TESTNET_RPC).trim(),
  };
}

const sign = (secret, payload) => createHmac('sha256', secret).update(payload).digest('hex');

/** The text the wallet signs. It carries the destination and an expiring, server-signed token. */
export function challengeMessage(address, token) {
  return `ArcLance card purchase\nSend the purchase to: ${address}\nChallenge: ${token}`;
}

export function makeToken(secret, address, now = Date.now()) {
  const exp = now + CHALLENGE_MS;
  const nonce = randomBytes(12).toString('hex');
  const body = `${exp}.${nonce}.${address.toLowerCase()}`;
  return `${exp}.${nonce}.${sign(secret, body)}`;
}

export function tokenValid(secret, address, token, now = Date.now()) {
  const [exp, nonce, mac] = String(token || '').split('.');
  if (!exp || !nonce || !mac || !/^\d{10,16}$/.test(exp) || !/^[0-9a-f]{24}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(mac)) return false;
  if (Number(exp) < now) return false;
  const expect = sign(secret, `${exp}.${nonce}.${address.toLowerCase()}`);
  const a = Buffer.from(mac, 'hex');
  const b = Buffer.from(expect, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

async function signatureValid(rpcUrl, address, message, signature) {
  try {
    const client = createPublicClient({ transport: http(rpcUrl), chain: { id: ARC_TESTNET_ID, name: 'Arc Testnet', nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 }, rpcUrls: { default: { http: [rpcUrl] } } } });
    return (await client.verifyMessage({ address, message, signature })) === true;
  } catch {
    return false;
  }
}

export default async function handler(req, res, env = process.env) {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    const ip = String((req.headers && (req.headers['x-forwarded-for'] || req.headers['x-real-ip'])) || 'local').split(',')[0].trim();
    if (limited(ip)) return send(res, 429, { error: 'rate_limited' });
    const cfg = resolveConfig(env);
    if (cfg.state === 'not_configured') return send(res, 503, { error: 'not_configured' });
    if (cfg.state === 'mainnet_blocked') return send(res, 403, { error: 'testnet_only' });
    const action = url.searchParams.get('action');

    if (req.method === 'GET' && action === 'nonce') {
      const address = url.searchParams.get('address') || '';
      if (!isAddress(address)) return send(res, 400, { error: 'bad_address' });
      const checksummed = getAddress(address);
      const token = makeToken(cfg.secret, checksummed);
      return send(res, 200, { token, message: challengeMessage(checksummed, token) });
    }

    if (req.method === 'POST' && action === 'session') {
      const body = await readJson(req);
      const address = String(body.destinationAddress || '');
      const token = url.searchParams.get('token') || '';
      const signature = url.searchParams.get('signature') || '';
      if (!isAddress(address) || body.appUserId !== `wallet:${address.toLowerCase()}`) return send(res, 401, { error: 'unauthorized' });
      const checksummed = getAddress(address);
      if (!tokenValid(cfg.secret, checksummed, token) || !/^0x[0-9a-fA-F]+$/.test(signature) || signature.length > 20000) return send(res, 401, { error: 'unauthorized' });
      if (!(await signatureValid(cfg.rpcUrl, checksummed, challengeMessage(checksummed, token), signature))) return send(res, 401, { error: 'unauthorized' });
      // Imported here so the nonce route and the tests work without the SDK being loaded.
      const { createAppServerKit } = await import('@circle-fin/app-kit/server');
      const server = createAppServerKit({ onramp: { apiKey: cfg.key, baseUrl: cfg.baseUrl, widgetBaseUrl: cfg.widgetBaseUrl, referrerDomain: cfg.referrerDomain } });
      const session = await server.onramp.createSession({ appUserId: body.appUserId, destinationAddress: checksummed, assets: { chains: ['arc'] } });
      return send(res, 200, session);
    }

    return send(res, 404, { error: 'not_found' });
  } catch {
    // Never echo upstream details: they can contain request data.
    return send(res, 500, { error: 'server_error' });
  }
}
