// Milestone Escrow page. New escrows are created in ArcLanceEscrowV2 (invoice reference, 10 day review window, refund of
// undelivered work, pull-based payout, optional reputation). Escrows created in the older contract stay readable and usable.
import { publish } from './publish.js';
import { ARC, ESCROW_ADDRESS, ESCROW_V2_ADDRESS, arcTxUrl } from '../config/chain-config';
import { esc, $, tokIcon, statusBadge, emptyState, errorState, loadingState } from './lib-ui.js';
import { toUnits, fromUnits, shortAddress, errorMessage } from '../lib/evm';
import { ESCROW_ABI, MILESTONE_STATUS } from '../contracts/escrow-abi';
import { ESCROW_V2_ABI, MILESTONE_STATUS_V2, REVIEW_WINDOW_DAYS, MIN_REPUTATION_UNITS } from '../contracts/escrow-v2-abi';
import { readContract, encodeCall, hasCode } from '../lib/contract';
import { invoiceRefOf, encodeCreateEscrowV2 } from '../lib/invoice-v2';
import { ownsAgent } from '../lib/reputation';
import { runArcTx, allowanceOf, approveExact, explainTxError } from './lib-tx.js';
import {
  PRIVATE_FIELD_WARNING, newSalt, newLocalTag, escrowTitleOnChain, milestoneLabel, parseEscrowTag, deliveryNoteOnChain,
  saveEscrowText, getEscrowText, removeEscrowText, saveDeliveryNote, ESCROW_DISPUTE_CATEGORIES, isCategory, ESCROW_NEUTRAL_TITLE,
} from '../lib/privacy';

const TOKENS = ['USDC', 'EURC'];
const MAX_MILESTONES = 5;
const DAY = 86400;
const DISPUTE_TIMEOUT_DAYS = 30;
const ZERO_REF = '0x' + '0'.repeat(64);
const MAX_UNITS = (1n << 96n) - 1n;

const es = {
  tab: 'client', view: 'list', filter: 'all',
  list: null, listErr: '', loading: false,
  detailKey: null, detail: null, detailErr: '',
  has1: false, has2: false, deployed: null, arbiter: '', claims: { USDC: 0n, EURC: 0n },
  busy: false, msg: '', msgKind: 'info', lastTx: '',
  disputeIdx: null, // milestone waiting for a dispute reason category
  approvedFor: '', // token and total that were just approved: the button then says "Create escrow and deposit"
  form: { freelancer: '', token: 'USDC', title: '', days: '14', invoice: '', agent: '', milestones: [{ amount: '', description: '' }] },
};
const blankForm = () => ({ freelancer: '', token: 'USDC', title: '', days: '14', invoice: '', agent: '', milestones: [{ amount: '', description: '' }] });

const me = () => WalletState.getAddr();
const isAddr = (v) => /^0x[0-9a-fA-F]{40}$/.test(v);
const dec = (token) => ARC.tokenDecimals[token] ?? 6;
const tokenSymbol = (addr) => Object.keys(ARC.tokens).find((k) => ARC.tokens[k].toLowerCase() === String(addr).toLowerCase()) || 'USDC';
const money = (v, token) => `${fromUnits(v, dec(token), 6)} ${token}`;
const ver = (v) => (v === 2 ? { addr: ESCROW_V2_ADDRESS, abi: ESCROW_V2_ABI, names: MILESTONE_STATUS_V2 } : { addr: ESCROW_ADDRESS, abi: ESCROW_ABI, names: MILESTONE_STATUS });
const parseKey = (key) => { const [v, id] = String(key).split(':'); return { v: Number(v), id }; };

function setMsg(text, kind = 'info') { es.msg = text; es.msgKind = kind; render(); }
function setMsgQuiet(t) { es.msg = t; es.lastTx = ''; }

function msgHtml() {
  if (!es.msg) return '';
  const c = { info: ['rgba(245,197,24,0.07)', 'rgba(245,197,24,0.25)', 'var(--yellow)'], error: ['rgba(239,68,68,0.08)', 'rgba(239,68,68,0.25)', 'var(--red)'], ok: ['rgba(0,230,118,0.08)', 'rgba(0,230,118,0.25)', 'var(--green)'] }[es.msgKind];
  const link = es.lastTx ? ` <a href="${arcTxUrl(es.lastTx)}" target="_blank" rel="noopener" style="color:inherit;text-decoration:underline">View transaction ↗</a>` : '';
  return `<div style="margin-top:12px;padding:12px 14px;border-radius:12px;background:${c[0]};border:1px solid ${c[1]};color:${c[2]};font-size:12px;line-height:1.6">${esc(es.msg)}${link}</div>`;
}

// ── Data ──
function overallStatus(v, ms) {
  if (ms.some((m) => m.status === 4)) return 'Disputed';
  const done = (m) => (v === 2 ? m.status === 3 || m.status === 5 : m.status === 3);
  if (ms.length && ms.every(done)) return 'Completed';
  return 'Active';
}

async function loadEscrow(v, id) {
  const C = ver(v);
  const info = await readContract(C.addr, C.abi, 'getEscrow', [BigInt(id)]);
  const raw = await Promise.all(Array.from({ length: Number(info.milestoneCount) }, (_, i) => readContract(C.addr, C.abi, 'getMilestone', [BigInt(id), i])));
  const milestones = raw.map((m) => ({
    ...m, status: Number(m.status), deliveredAt: Number(m.deliveredAt), approvedAt: Number(m.approvedAt),
    releasedAt: Number(v === 2 ? m.finishedAt : m.releasedAt), disputedAt: Number(m.disputedAt || 0),
  }));
  return {
    v, id: String(id), key: `${v}:${id}`, ...info, createdAt: Number(info.createdAt),
    autoReleaseDays: v === 1 ? Number(info.autoReleaseDays) : 0, deliveryDays: v === 2 ? Number(info.deliveryDays) : 0,
    milestones, status: overallStatus(v, milestones),
  };
}

async function checkDeployed() {
  const probe = async (a) => { if (!a) return false; try { return await hasCode(a); } catch { return false; } };
  [es.has1, es.has2] = await Promise.all([probe(ESCROW_ADDRESS), probe(ESCROW_V2_ADDRESS)]);
  es.deployed = es.has1 || es.has2;
  if (es.has2 && !es.arbiter) { try { es.arbiter = String(await readContract(ESCROW_V2_ADDRESS, ESCROW_V2_ABI, 'arbiter', [])); } catch { /* arbiter check is only a hint */ } }
  return es.deployed;
}

async function loadClaims() {
  es.claims = { USDC: 0n, EURC: 0n };
  if (!es.has2 || !WalletState.connected()) return;
  for (const t of TOKENS) {
    try { es.claims[t] = await readContract(ESCROW_V2_ADDRESS, ESCROW_V2_ABI, 'claimable', [me(), ARC.tokens[t]]); } catch { /* shown as 0 */ }
  }
}

async function loadList() {
  if (!WalletState.connected()) { es.list = null; render(); return; }
  es.loading = true; es.listErr = ''; render();
  try {
    if (!(await checkDeployed())) { es.loading = false; render(); return; }
    const idsFor = async (v, on) => (on ? [...(await readContract(ver(v).addr, ver(v).abi, 'escrowIdsOf', [me(), es.tab === 'client']))].reverse().slice(0, 30).map((id) => [v, id]) : []);
    const pairs = [...(await idsFor(2, es.has2)), ...(await idsFor(1, es.has1))];
    const items = await Promise.all(pairs.map(([v, id]) => loadEscrow(v, id)));
    es.list = items.sort((a, b) => b.createdAt - a.createdAt).slice(0, 40);
    await loadClaims();
  } catch (e) { es.listErr = errorMessage(e); es.list = null; }
  es.loading = false; render();
}

async function openDetail(key) {
  es.view = 'detail'; es.detailKey = key; es.detail = null; es.detailErr = ''; setMsgQuiet(''); render();
  try { const { v, id } = parseKey(key); es.detail = await loadEscrow(v, id); } catch (e) { es.detailErr = errorMessage(e); }
  render();
}

// ── Actions ──
async function act(label, fn) {
  try {
    es.busy = true; es.lastTx = ''; setMsg(label);
    await fn();
  } catch (e) { setMsg(explainTxError(e), 'error'); }
  finally { es.busy = false; render(); }
}

function submitMilestoneAction(fnName, index, extra, okText) {
  return act('Preparing…', async () => {
    const { v, id } = parseKey(es.detailKey); const C = ver(v);
    es.lastTx = await runArcTx(C.addr, encodeCall(C.abi, fnName, [BigInt(id), index, ...extra]), (t) => setMsg(t));
    setMsg(okText, 'ok');
    WalletState.triggerChainSync();
    es.detail = await loadEscrow(v, id);
  });
}

const approvalKey = (f, total) => `${f.token}:${total}`;

// What is on chain is only a neutral label or a hash. The real title, descriptions and delivery notes stay in this browser.
const tagOf = (e) => parseEscrowTag(e.title) || `legacy-${e.key}`;
const titleOf = (e) => (getEscrowText(parseEscrowTag(e.title))?.title) || ESCROW_NEUTRAL_TITLE;
const descOf = (e, i) => (getEscrowText(parseEscrowTag(e.title))?.milestones?.[i]) || milestoneLabel(i);
const noteHtml = (e, m, i) => {
  if (!m.deliveryNote) return '';
  if (!/^0x[0-9a-f]{64}$/.test(m.deliveryNote)) return '<br>Note: not shown (older format)';
  const own = (getEscrowText(tagOf(e))?.notes || {})[String(i)];
  return own ? `<br>Your note (saved on this device only): ${esc(own.text)}` : `<br>Note: kept off the blockchain by the freelancer (hash ${esc(m.deliveryNote.slice(0, 10))}…). Ask them for it directly.`;
};
const disputePickerHtml = () => `<div style="border:1px solid var(--border);border-radius:12px;padding:12px;margin-bottom:12px"><div class="form-label">Choose the reason</div><div style="font-size:11px;color:var(--text2);margin-bottom:8px">Only this category is written to the blockchain. Explain the details to the arbiter directly. ${esc(PRIVATE_FIELD_WARNING)}</div><div style="display:flex;gap:8px;flex-wrap:wrap">${ESCROW_DISPUTE_CATEGORIES.map((c) => `<button type="button" class="btn btn-ghost btn-sm" data-es-dcat="${c.code}">${esc(c.label)}</button>`).join('')}<button type="button" class="btn btn-ghost btn-sm" data-es-dcancel="1">Cancel</button></div></div>`;

function validateForm() {
  const f = es.form; const errs = [];
  if (!isAddr(f.freelancer)) errs.push('Enter a valid freelancer address.');
  else if (me() && f.freelancer.toLowerCase() === me().toLowerCase()) errs.push('The freelancer cannot be your own address.');
  if (es.arbiter && me() && me().toLowerCase() === es.arbiter.toLowerCase()) errs.push('This wallet is the dispute arbiter, and the arbiter cannot create escrows. Use another wallet.');
  if (es.arbiter && isAddr(f.freelancer) && f.freelancer.toLowerCase() === es.arbiter.toLowerCase()) errs.push('The freelancer cannot be the dispute arbiter.');
  if (f.title.trim().length < 3 || f.title.length > 80) errs.push('Title must be 3 to 80 characters.');
  const days = Number(f.days);
  if (!Number.isInteger(days) || days < 1 || days > 180) errs.push('Delivery deadline must be a whole number of days from 1 to 180.');
  if (f.invoice.trim().length > 64) errs.push('Invoice number is too long (64 characters at most).');
  if (f.agent.trim() && !/^\d{1,18}$/.test(f.agent.trim())) errs.push('Profile number must be digits only, or leave it empty.');
  f.milestones.forEach((m, i) => {
    const u = toUnits(m.amount, dec(f.token));
    if (!(u > 0n) || u > MAX_UNITS) errs.push(`Milestone ${i + 1}: enter an amount above 0.`);
    if (m.description.trim().length < 2 || m.description.length > 200) errs.push(`Milestone ${i + 1}: add a short description.`);
  });
  const total = f.milestones.reduce((s, m) => s + toUnits(m.amount, dec(f.token)), 0n);
  return { errs, total };
}

async function createEscrowFlow() {
  const { errs, total } = validateForm();
  if (errs.length) { setMsg(errs[0], 'error'); return; }
  const f = es.form;
  const totalFormatted = fromUnits(total, dec(f.token), 2);
  if (typeof window.confirm === 'function' && !window.confirm(`This deposits ${totalFormatted} ${f.token} into the escrow contract. After the freelancer marks a milestone delivered you have ${REVIEW_WINDOW_DAYS} days to approve or dispute it. If you do neither, it is paid to the freelancer. If nothing is delivered within ${f.days} days you can take the money back.`)) return;
  await act('Checking allowance…', async () => {
    const token = ARC.tokens[f.token];
    const agentText = f.agent.trim();
    if (agentText && !(await ownsAgent(f.freelancer, BigInt(agentText)))) throw new Error('That profile number does not belong to the freelancer address. Ask the freelancer to check it.');
    const allowance = await allowanceOf(token, ESCROW_V2_ADDRESS);
    if (allowance < total) {
      es.lastTx = await approveExact(token, ESCROW_V2_ADDRESS, total, (t) => setMsg(`Step 1 of 2: approve ${f.token}. ${t}`));
      es.approvedFor = approvalKey(f, total);
      setMsg('Approved. Now press "Create escrow and deposit".', 'ok');
      return;
    }
    const tag = newLocalTag();
    saveEscrowText(tag, { title: f.title.trim(), milestones: f.milestones.map((m) => m.description.trim()) });
    const milestones = f.milestones.map((m, i) => ({ amount: toUnits(m.amount, dec(f.token)), description: milestoneLabel(i) }));
    const data = encodeCreateEscrowV2({ freelancer: f.freelancer, token, title: escrowTitleOnChain(tag), milestones, deliveryDays: Number(f.days), invoiceRef: f.invoice.trim() ? invoiceRefOf(f.invoice) : ZERO_REF, linkAgent: Boolean(agentText), agentId: agentText ? BigInt(agentText) : 0n });
    try { es.lastTx = await runArcTx(ESCROW_V2_ADDRESS, data, (t) => setMsg(`Step 2 of 2: deposit. ${t}`)); } catch (err) { removeEscrowText(tag); throw err; }
    setMsg('Escrow created and funded.', 'ok');
    es.approvedFor = '';
    es.form = blankForm();
    es.view = 'list'; es.tab = 'client';
    WalletState.triggerChainSync();
    if (window.ALInvoiceSync) window.ALInvoiceSync.run();
    loadList();
  });
}

async function claimFlow(symbol) {
  const to = (window.prompt('Send the claimed amount to this address (press OK to use your own wallet):', me()) || '').trim();
  if (!to) return;
  if (!isAddr(to)) { setMsg('That is not a valid address.', 'error'); return; }
  await act('Preparing…', async () => {
    es.lastTx = await runArcTx(ESCROW_V2_ADDRESS, encodeCall(ESCROW_V2_ABI, 'claim', [ARC.tokens[symbol], to]), (t) => setMsg(t));
    setMsg(`Claimed ${symbol}.`, 'ok');
    WalletState.triggerChainSync();
    await loadClaims();
  });
}

// ── Rendering ──
function notDeployed() {
  return `<div class="card animate" style="max-width:640px;margin:0 auto;width:100%">
    <div class="section-header"><div class="section-title">Milestone Escrow</div><span class="badge badge-yellow">Arc Testnet</span></div>
    <div style="text-align:center;padding:28px 10px"><div style="font-size:15px;font-weight:700;margin-bottom:8px">Not available yet on this network</div>
    <div style="font-size:12px;color:var(--text2);line-height:1.7">Pay freelancers milestone by milestone, with the money held in a contract until you approve and release it. The escrow contract is not live yet, so there is nothing to show.</div></div></div>`;
}

function tabsHtml() {
  const tab = (id, label) => `<button type="button" class="slip-btn ${es.tab === id && es.view !== 'create' ? 'active' : ''}" data-es-tab="${id}">${label}</button>`;
  return `<div class="slip-btns" style="margin-bottom:16px">${tab('client', 'As Client')}${tab('freelancer', 'As Freelancer')}</div>`;
}

function claimsHtml() {
  const rows = TOKENS.filter((t) => es.claims[t] > 0n).map((t) => `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:6px"><span>${fromUnits(es.claims[t], dec(t), 6)} ${t} is waiting for you. A payout could not be sent to your address, so it was kept safe in the contract.</span><button type="button" class="btn btn-primary btn-sm" data-es-claim="${t}" ${es.busy ? 'disabled' : ''}>Claim</button></div>`).join('');
  return rows ? `<div style="margin-bottom:14px;padding:12px 14px;border-radius:12px;background:rgba(245,197,24,0.07);border:1px solid rgba(245,197,24,0.25);font-size:12px;line-height:1.6">${rows}</div>` : '';
}

function listHtml() {
  const filters = ['all', 'active', 'completed', 'disputed'];
  const chips = filters.map((f) => `<button type="button" class="slip-btn ${es.filter === f ? 'active' : ''}" data-es-filter="${f}">${f[0].toUpperCase() + f.slice(1)}</button>`).join('');
  let body;
  if (!WalletState.connected()) body = emptyState('Connect your wallet to see your escrows');
  else if (es.loading) body = loadingState('Loading escrows…');
  else if (es.listErr) body = errorState(es.listErr, 'window.ALEscrow.reload()');
  else if (!es.list) body = loadingState();
  else {
    const rows = es.list.filter((e) => es.filter === 'all' || e.status.toLowerCase() === es.filter);
    body = rows.length ? rows.map((e) => {
      const sym = tokenSymbol(e.token);
      const other = es.tab === 'client' ? e.freelancer : e.client;
      const kind = e.status === 'Completed' ? 'ok' : e.status === 'Disputed' ? 'fail' : 'pending';
      return `<div class="tx-row" data-es-open="${e.key}" style="cursor:pointer;gap:12px">
        ${tokIcon(sym, 28)}
        <div style="flex:1;min-width:0"><div style="font-size:13px;font-weight:600">${esc(titleOf(e))}${e.v === 1 ? ' <span style="font-size:10px;color:var(--text2)">(older contract)</span>' : ''}</div>
        <div style="font-size:11px;color:var(--text2)">${es.tab === 'client' ? 'Freelancer' : 'Client'} ${shortAddress(other)} · ${e.milestones.length} milestone${e.milestones.length > 1 ? 's' : ''}</div></div>
        <div style="text-align:right"><div style="font-size:13px;font-weight:700">${money(e.totalAmount, sym)}</div>${statusBadge(kind, e.status)}</div></div>`;
    }).join('') : emptyState(es.list.length ? 'No escrows match this filter' : (es.tab === 'client' ? 'You have not created any escrows yet' : 'No escrows where you are the freelancer'));
  }
  const profile = es.tab === 'freelancer' && es.has2 ? '<div id="al-profile"></div>' : '';
  return `${profile}<div class="card animate" style="max-width:760px;margin:0 auto;width:100%">
    <div class="section-header"><div class="section-title">Milestone Escrow</div>${es.tab === 'client' && es.has2 ? '<button type="button" class="btn btn-primary btn-sm" data-es-new="1">+ New escrow</button>' : ''}</div>
    <div style="font-size:11px;color:var(--text2);margin:-4px 0 12px;line-height:1.5">Real job details (title, what is delivered, notes) are not stored on the blockchain. Share them with the freelancer directly. The blockchain only shows neutral labels, amounts, addresses and hashes.</div>
    ${tabsHtml()}${claimsHtml()}<div class="slip-btns" style="margin-bottom:12px">${chips}</div>${body}${msgHtml()}</div>`;
}

function formHtml() {
  const f = es.form; const { errs, total } = validateForm();
  const ms = f.milestones.map((m, i) => `<div data-keep-cols="1" style="display:grid;grid-template-columns:110px 1fr auto;gap:8px;margin-bottom:8px">
      <input class="form-input" data-es-m="${i}" data-k="amount" placeholder="Amount" inputmode="decimal" value="${esc(m.amount)}">
      <input class="form-input" data-es-m="${i}" data-k="description" placeholder="What is delivered" maxlength="200" value="${esc(m.description)}">
      ${f.milestones.length > 1 ? `<button type="button" class="btn btn-ghost btn-sm" data-es-rm="${i}" aria-label="Remove milestone">✕</button>` : '<span></span>'}</div>`).join('');
  return `<div class="card animate" style="max-width:640px;margin:0 auto;width:100%">
    <div class="section-header"><div class="section-title">New escrow</div><button type="button" class="btn btn-ghost btn-sm" data-es-back="1">Back</button></div>
    <div style="font-size:11px;color:var(--text2);margin:-4px 0 12px;line-height:1.5">Real job details (title, what is delivered, notes) are not stored on the blockchain. Share them with the freelancer directly. The blockchain only shows neutral labels, amounts, addresses and hashes.</div>
    <div class="form-group"><label class="form-label">Freelancer address</label><input class="form-input mono" data-es-f="freelancer" placeholder="0x…" value="${esc(f.freelancer)}"></div>
    <div class="form-group"><label class="form-label">Token</label><div class="slip-btns">${TOKENS.map((t) => `<button type="button" class="slip-btn ${f.token === t ? 'active' : ''}" data-es-token="${t}" style="display:flex;align-items:center;gap:6px">${tokIcon(t, 18)}${t}</button>`).join('')}</div></div>
    <div class="form-group"><label class="form-label">Title</label><input class="form-input" data-es-f="title" maxlength="80" placeholder="Website redesign" value="${esc(f.title)}"><div style="font-size:11px;color:var(--text2);margin-top:6px;line-height:1.5">Saved on this device only. The blockchain shows "Escrow job". ${esc(PRIVATE_FIELD_WARNING)}</div></div>
    <div class="form-group"><label class="form-label">Milestones (1 to ${MAX_MILESTONES})</label><div style="font-size:11px;color:var(--text2);margin:-2px 0 8px;line-height:1.5">The descriptions are saved on this device only. The blockchain shows "Milestone 1", "Milestone 2" and so on. ${esc(PRIVATE_FIELD_WARNING)}</div>${ms}
      ${f.milestones.length < MAX_MILESTONES ? '<button type="button" class="btn btn-ghost btn-sm" data-es-add="1">+ Add milestone</button>' : ''}</div>
    <div class="form-group"><label class="form-label">Delivery deadline (days)</label><input class="form-input" data-es-f="days" inputmode="numeric" value="${esc(f.days)}"><div style="font-size:11px;color:var(--text2);margin-top:6px;line-height:1.5">If a milestone is not marked delivered by then, you can take its money back. Once it is marked delivered you have ${REVIEW_WINDOW_DAYS} days to approve or dispute it. If you do neither, the freelancer is paid.</div></div>
    <div class="form-group"><label class="form-label">Invoice number (optional)</label><input class="form-input" data-es-f="invoice" maxlength="64" placeholder="INV-001" value="${esc(f.invoice)}"><div style="font-size:11px;color:var(--text2);margin-top:6px;line-height:1.5">The freelancer's invoice with the same number, amount and token is marked Paid once every milestone is released.</div></div>
    <div class="form-group"><label class="form-label">Freelancer's profile number (optional)</label><input class="form-input" data-es-f="agent" inputmode="numeric" placeholder="Ask the freelancer" value="${esc(f.agent)}"><div style="font-size:11px;color:var(--text2);margin-top:6px;line-height:1.5">With it, the finished job is added to the freelancer's public track record (jobs of ${fromUnits(MIN_REPUTATION_UNITS, 6, 0)} or more).</div></div>
    <div class="info-box"><div class="info-row"><span class="k">Milestones</span><span class="v">${f.milestones.length}</span></div>
      <div class="info-row"><span class="k">Total you deposit</span><span class="v yellow">${money(total, f.token)}</span></div>
      <div class="info-row"><span class="k">Review window</span><span class="v">${REVIEW_WINDOW_DAYS} days after delivery</span></div></div>
    ${errs.length && (f.freelancer || f.title) ? `<div style="font-size:11px;color:var(--text2);margin-top:8px">${esc(errs[0])}</div>` : ''}
    ${msgHtml()}
    <button type="button" class="tx-btn tx-btn-yellow" data-es-create="1" style="margin-top:14px" ${es.busy ? 'disabled' : ''}>${!WalletState.connected() ? 'Connect Wallet' : es.busy ? '<div class="spinner"></div> Working…' : es.approvedFor === approvalKey(f, total) ? 'Create escrow and deposit' : `Approve ${f.token}, then deposit`}</button></div>`;
}

function timelineStep(state, n, title, detail) {
  return `<div class="tracker-step ${state}"><div class="tracker-step-dot">${state === 'done' ? '✓' : n}</div><div><div style="font-size:13px;font-weight:700">${title}</div><div style="font-size:11px;color:var(--text2)">${detail || ''}</div></div></div>`;
}

const at = (t) => (t ? new Date(t * 1000).toLocaleString() : '');
const btn = (label, attr, cls = 'btn-primary') => `<button type="button" class="btn btn-sm ${cls}" ${attr} ${es.busy ? 'disabled' : ''}>${label}</button>`;

// Older contract (V1): unchanged behaviour.
function milestoneV1(e, m, i, isClient, isFreelancer, sym, now) {
  const disputed = m.status === 4;
  const auto = m.status === 1 && now >= m.deliveredAt + e.autoReleaseDays * DAY;
  const autoIn = m.status === 1 && !auto ? Math.max(1, Math.ceil((m.deliveredAt + e.autoReleaseDays * DAY - now) / DAY)) : 0;
  const timeline = [
    timelineStep('done', 1, 'Funded', at(e.createdAt)),
    timelineStep(m.status >= 1 && !(disputed && !m.deliveredAt) ? 'done' : 'active', 2, 'Delivered', m.deliveredAt ? `${at(m.deliveredAt)}${noteHtml(e, m, i)}` : 'Waiting for the freelancer'),
    timelineStep(m.status >= 2 && m.status !== 4 ? 'done' : m.status === 1 ? 'active' : 'pending', 3, 'Approved', m.approvedAt ? at(m.approvedAt) : autoIn ? `Anyone can release after the auto-release delay (about ${autoIn} day${autoIn > 1 ? 's' : ''}). The client can still dispute before that.` : ''),
    timelineStep(m.status === 3 ? 'done' : m.status === 2 || auto ? 'active' : 'pending', 4, 'Released', m.releasedAt ? at(m.releasedAt) : auto ? 'After the auto-release delay, anyone can release the payment to the freelancer.' : ''),
  ].join('');
  let actions = '';
  if (m.status === 0 && isFreelancer) actions = `<input class="form-input" id="es-note-${i}" placeholder="Delivery note or link" maxlength="300" style="margin-bottom:4px"><div style="font-size:11px;color:var(--text2);margin-bottom:8px;line-height:1.5">Saved on this device only; only a hash goes on chain. ${esc(PRIVATE_FIELD_WARNING)}</div>${btn('Mark delivered', `data-es-deliver="${i}"`)}`;
  if (isClient && m.status === 1) actions = `${btn('Approve', `data-es-approve="${i}"`)} ${auto ? btn('Release (auto-release reached)', `data-es-release="${i}"`, 'btn-ghost') + ' ' : ''}${btn('Dispute', `data-es-dispute="${i}"`, 'btn-ghost')}`;
  else if (isClient && m.status === 2) actions = `${btn('Release payment', `data-es-release="${i}"`)} ${btn('Dispute', `data-es-dispute="${i}"`, 'btn-ghost')}`;
  else if (isClient && m.status === 0) actions = btn('Dispute', `data-es-dispute="${i}"`, 'btn-ghost');
  else if (auto && !isClient) actions = btn('Release (auto-release reached)', `data-es-release="${i}"`);
  return { timeline, actions, badge: statusBadge(m.status === 3 ? 'ok' : m.status === 4 ? 'fail' : 'pending', MILESTONE_STATUS[m.status] || '?'), sym };
}

// New contract (V2): 10 day review window, refund of undelivered work, expired disputes.
function milestoneV2(e, m, i, isClient, isFreelancer, sym, now) {
  const reviewEnd = m.deliveredAt + REVIEW_WINDOW_DAYS * DAY;
  const winOpen = now < reviewEnd;
  const deadline = e.createdAt + e.deliveryDays * DAY;
  const expiry = m.disputedAt + DISPUTE_TIMEOUT_DAYS * DAY;
  const finished = m.status === 3 || m.status === 5;
  const timeline = [
    timelineStep('done', 1, 'Funded', `${at(e.createdAt)}<br>Delivery deadline ${at(deadline)}`),
    timelineStep(m.status >= 1 && m.status !== 5 ? 'done' : 'active', 2, 'Delivered', m.deliveredAt ? `${at(m.deliveredAt)}${noteHtml(e, m, i)}` : (m.status === 5 ? 'Never delivered' : 'Waiting for the freelancer')),
    timelineStep(m.status >= 2 && m.status !== 5 ? 'done' : m.status === 1 ? 'active' : 'pending', 3, m.status === 4 ? 'Disputed' : 'Client review', m.status === 4 ? `Waiting for the arbiter. If nobody decides by ${at(expiry)}, anyone can split the money 50/50.` : m.approvedAt ? `Approved ${at(m.approvedAt)}` : m.status === 1 ? (winOpen ? `The client can approve or dispute until ${at(reviewEnd)}.` : 'The review window is over. The payment can be released to the freelancer.') : ''),
    timelineStep(finished ? 'done' : m.status === 2 || (m.status === 1 && !winOpen) ? 'active' : 'pending', 4, m.status === 5 ? 'Refunded' : 'Released', m.releasedAt ? at(m.releasedAt) : ''),
  ].join('');
  let actions = '';
  if (m.status === 0) {
    if (isFreelancer) actions = `<input class="form-input" id="es-note-${i}" placeholder="Delivery note or link" maxlength="280" style="margin-bottom:4px"><div style="font-size:11px;color:var(--text2);margin-bottom:8px;line-height:1.5">Saved on this device only; only a hash goes on chain. ${esc(PRIVATE_FIELD_WARNING)}</div>${btn('Mark delivered', `data-es-deliver="${i}"`)}`;
    else if (isClient && now >= deadline) actions = btn('Take money back (not delivered)', `data-es-refund="${i}"`);
    else if (isClient) actions = `<div style="font-size:11px;color:var(--text2)">If nothing is delivered by ${at(deadline)} you can take this money back.</div>`;
  } else if (m.status === 1) {
    if (isClient) actions = `${btn('Approve', `data-es-approve="${i}"`)} ${winOpen ? btn('Dispute', `data-es-dispute="${i}"`, 'btn-ghost') : ''}${!winOpen ? btn('Release payment', `data-es-release="${i}"`, 'btn-ghost') : ''}`;
    else if (!winOpen) actions = btn(isFreelancer ? 'Claim payment' : 'Release to freelancer', `data-es-release="${i}"`);
  } else if (m.status === 2) actions = btn(isClient ? 'Release payment' : 'Release to freelancer', `data-es-release="${i}"`);
  else if (m.status === 4 && now >= expiry) actions = btn('Settle expired dispute (50/50)', `data-es-expire="${i}"`);
  return { timeline, actions, badge: statusBadge(m.status === 3 ? 'ok' : m.status === 4 ? 'fail' : m.status === 5 ? 'fail' : 'pending', MILESTONE_STATUS_V2[m.status] || '?'), sym };
}

function repLine(e) {
  if (e.v !== 2 || !e.linkAgent) return '';
  const allDone = e.finishedCount === e.milestoneCount;
  const eligible = e.totalAmount >= MIN_REPUTATION_UNITS;
  let text;
  if (e.reputationPosted) text = 'Added to the freelancer\'s public track record.';
  else if (!eligible) text = `Too small to count toward a track record (jobs of ${fromUnits(MIN_REPUTATION_UNITS, 6, 0)} or more count).`;
  else if (allDone) text = 'Finished, but the track record entry was not added yet.';
  else text = 'Will be added to the freelancer\'s track record when every milestone is finished.';
  const retry = allDone && eligible && !e.reputationPosted ? ` ${btn('Try again', 'data-es-rep="1"', 'btn-ghost')}` : '';
  return `<div class="info-row"><span class="k">Track record</span><span class="v">${esc(text)}${retry}</span></div>`;
}

function detailHtml() {
  if (es.detailErr) return `<div class="card animate" style="max-width:640px;margin:0 auto;width:100%">${errorState(es.detailErr, `window.ALEscrow.open('${esc(es.detailKey)}')`)}<button type="button" class="btn btn-ghost btn-sm" data-es-back="1" style="margin-top:12px">Back</button></div>`;
  const e = es.detail;
  if (!e) return `<div class="card animate" style="max-width:640px;margin:0 auto;width:100%">${loadingState('Loading escrow…')}</div>`;
  const sym = tokenSymbol(e.token); const now = Math.floor(Date.now() / 1000);
  const isClient = me() && me().toLowerCase() === e.client.toLowerCase();
  const isFreelancer = me() && me().toLowerCase() === e.freelancer.toLowerCase();
  const ms = e.milestones.map((m, i) => {
    const r = (e.v === 2 ? milestoneV2 : milestoneV1)(e, m, i, isClient, isFreelancer, sym, now);
    return `<div style="border:1px solid var(--border);border-radius:14px;padding:14px;margin-bottom:12px">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><div style="font-size:13px;font-weight:700">Milestone ${i + 1}: ${esc(descOf(e, i))}</div><div style="display:flex;align-items:center;gap:8px"><b>${money(m.amount, sym)}</b>${r.badge}</div></div>
      ${r.timeline}${r.actions ? `<div style="margin-top:10px">${r.actions}</div>` : ''}${r.actions.includes('data-es-dispute') ? '<div style="font-size:11px;color:var(--text2);margin-top:8px;line-height:1.5">Disputes are decided by a single arbiter address. This is a test deployment.</div>' : ''}</div>`;
  }).join('');
  const terms = e.v === 2
    ? `<div class="info-row"><span class="k">Review window</span><span class="v">${REVIEW_WINDOW_DAYS} days after delivery</span></div><div class="info-row"><span class="k">Delivery deadline</span><span class="v">${e.deliveryDays} days</span></div>${repLine(e)}`
    : `<div class="info-row"><span class="k">Auto-release</span><span class="v">${e.autoReleaseDays} days after delivery</span></div>`;
  return `<div class="card animate" style="max-width:700px;margin:0 auto;width:100%">
    <div class="section-header"><div class="section-title">${esc(titleOf(e))}</div><button type="button" class="btn btn-ghost btn-sm" data-es-back="1">Back</button></div>
    <div class="info-box" style="margin-bottom:14px"><div class="info-row"><span class="k">Client</span><span class="v">${shortAddress(e.client)}${isClient ? ' (you)' : ''}</span></div>
      <div class="info-row"><span class="k">Freelancer</span><span class="v">${shortAddress(e.freelancer)}${isFreelancer ? ' (you)' : ''}</span></div>
      <div class="info-row"><span class="k">Total</span><span class="v yellow">${money(e.totalAmount, sym)}</span></div>
      <div class="info-row"><span class="k">Released to freelancer</span><span class="v green">${money(e.releasedAmount, sym)}</span></div>${terms}</div>
    ${es.disputeIdx !== null ? disputePickerHtml() : ''}${ms}${msgHtml()}</div>`;
}

function render() {
  const root = $('escrow-root');
  if (!root) return;
  if (es.deployed === false || (!ESCROW_ADDRESS && !ESCROW_V2_ADDRESS)) { root.innerHTML = notDeployed(); return; }
  root.innerHTML = es.view === 'create' ? formHtml() : es.view === 'detail' ? detailHtml() : listHtml();
  const host = $('al-profile');
  if (host && window.ALProfile) window.ALProfile.mount(host);
}

let bound = false;
function bind() {
  const root = $('escrow-root');
  if (!root || bound) return;
  bound = true;
  const ask = (text) => typeof window.confirm !== 'function' || window.confirm(text);
  root.addEventListener('click', (e) => {
    const t = e.target.closest('button,[data-es-open]');
    if (!t || t.closest('#al-profile')) return;
    const d = t.dataset;
    if (d.esTab) { es.tab = d.esTab; es.view = 'list'; es.list = null; setMsgQuiet(''); loadList(); }
    else if (d.esFilter) { es.filter = d.esFilter; render(); }
    else if (d.esNew) { if (!WalletState.connected()) { WalletManager.openModal(); return; } es.view = 'create'; setMsgQuiet(''); render(); }
    else if (d.esBack) { es.view = 'list'; setMsgQuiet(''); loadList(); }
    else if (d.esOpen) openDetail(d.esOpen);
    else if (d.esToken) { es.form.token = d.esToken; render(); }
    else if (d.esAdd) { if (es.form.milestones.length < MAX_MILESTONES) es.form.milestones.push({ amount: '', description: '' }); render(); }
    else if (d.esRm) { es.form.milestones.splice(Number(d.esRm), 1); render(); }
    else if (d.esCreate) { if (!WalletState.connected()) WalletManager.openModal(); else createEscrowFlow(); }
    else if (d.esClaim) claimFlow(d.esClaim);
    else if (d.esDeliver !== undefined) {
      if (!ask('This marks the milestone as delivered. The client then has a review window to approve or dispute it. If the client does nothing, you are paid.')) return;
      // The note stays here. Only its salted hash goes on chain.
      const text = ($(`es-note-${d.esDeliver}`)?.value || '').trim(); const salt = newSalt();
      saveDeliveryNote(tagOf(es.detail), Number(d.esDeliver), text, salt);
      submitMilestoneAction('markDelivered', Number(d.esDeliver), [deliveryNoteOnChain(text, salt)], 'Marked as delivered.');
    }
    else if (d.esApprove !== undefined) {
      if (!ask('This approves the milestone. Once approved, payment can be released to the freelancer.')) return;
      submitMilestoneAction('approveMilestone', Number(d.esApprove), [], 'Milestone approved.');
    }
    else if (d.esRelease !== undefined) {
      const idx = Number(d.esRelease);
      const sym = tokenSymbol(es.detail?.token);
      const m = es.detail?.milestones?.[idx];
      const amt = m ? `${fromUnits(m.amount, dec(sym), 2)} ` : '';
      if (!ask(`This releases ${amt}${sym} to the freelancer. This cannot be undone.`)) return;
      submitMilestoneAction('releaseMilestone', idx, [], 'Payment released to the freelancer.');
    }
    else if (d.esRefund !== undefined) {
      if (!ask('Nothing was delivered by the deadline. This returns this milestone\'s money to you.')) return;
      submitMilestoneAction('refundUndelivered', Number(d.esRefund), [], 'The money was returned to you.');
    }
    else if (d.esExpire !== undefined) {
      if (!ask('The arbiter did not decide in time. This splits the milestone 50/50 between the freelancer and the client.')) return;
      submitMilestoneAction('expireDispute', Number(d.esExpire), [], 'Dispute settled 50/50.');
    }
    else if (d.esRep !== undefined) {
      act('Preparing…', async () => {
        const { id } = parseKey(es.detailKey);
        es.lastTx = await runArcTx(ESCROW_V2_ADDRESS, encodeCall(ESCROW_V2_ABI, 'postReputation', [BigInt(id)]), (x) => setMsg(x));
        setMsg('Submitted. If the track record registry accepted it, it now shows as added.', 'ok');
        es.detail = await loadEscrow(2, id);
      });
    }
    else if (d.esDispute !== undefined) {
      if (!ask('This opens a dispute on this milestone. The arbiter will review and resolve the funds.')) return;
      es.disputeIdx = Number(d.esDispute); render();
    }
    else if (d.esDcat !== undefined) {
      if (es.disputeIdx === null || !isCategory(ESCROW_DISPUTE_CATEGORIES, d.esDcat)) return;
      const idx = es.disputeIdx; es.disputeIdx = null;
      submitMilestoneAction('disputeMilestone', idx, [d.esDcat], 'Dispute opened.');
    }
    else if (d.esDcancel !== undefined) { es.disputeIdx = null; render(); }
  });
  root.addEventListener('input', (e) => {
    const t = e.target; const d = t.dataset;
    if (d.esF) { es.form[d.esF] = t.value; softRender(t); }
    else if (d.esM !== undefined) { es.form.milestones[Number(d.esM)][d.k] = t.value; softRender(t); }
  });
}

// Re-render the summary without losing input focus
function softRender(input) {
  const pos = input.selectionStart;
  render();
  const sel = input.dataset.esF ? `[data-es-f="${input.dataset.esF}"]` : `[data-es-m="${input.dataset.esM}"][data-k="${input.dataset.k}"]`;
  const next = document.querySelector(`#escrow-root ${sel}`);
  if (next) { next.focus(); try { next.setSelectionRange(pos, pos); } catch { /* not a text input */ } }
}

window.ALEscrow = { reload: () => loadList(), open: (key) => openDetail(String(key).includes(':') ? key : `1:${key}`) };
window.AL_pages = window.AL_pages || {};
window.AL_pages.escrow = async () => { if (await checkDeployed()) { if (es.view === 'list') loadList(); else if (es.view === 'detail' && es.detailKey !== null) openDetail(es.detailKey); else render(); } else render(); };
document.addEventListener('DOMContentLoaded', () => { if ($('escrow-root')) { bind(); render(); } });

publish({});
