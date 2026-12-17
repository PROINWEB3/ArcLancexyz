// Freelancer profile card on the Escrow page: an ERC-8004 agent on Arc Testnet plus the reputation earned from finished
// escrow jobs. Only feedback posted by the ArcLanceEscrowV2 contract itself is counted, so it cannot be self-posted.
import { publish } from './publish.js';
import { ARC, ESCROW_V2_ADDRESS, IDENTITY_REGISTRY_ADDRESS } from '../config/chain-config';
import { fromUnits, errorMessage, rpcCall } from '../lib/evm';
import { MIN_REPUTATION_UNITS } from '../contracts/escrow-v2-abi';
import { encodeRegisterAgent, agentIdFromLogs, ownsAgent, savedAgentId, saveAgentId, readReputation, explorerAgentUrl } from '../lib/reputation';
import { buildPayLink } from './lib-paylink.js';
import { runArcTx, explainTxError } from './lib-tx.js';
import { esc } from './lib-ui.js';
import { looksPrivate, PRIVATE_FIELD_WARNING } from '../lib/privacy';

const ps = { host: null, agentId: null, rep: null, loading: false, busy: false, msg: '', kind: 'info', err: '' };
const me = () => (typeof WalletState !== 'undefined' ? WalletState.getAddr() : '');

function note(text, kind = 'info') { ps.msg = text; ps.kind = kind; draw(); }

function draw() {
  const el = ps.host;
  if (!el) return;
  if (!ESCROW_V2_ADDRESS) { el.innerHTML = ''; return; }
  const color = { info: 'var(--text2)', error: 'var(--red)', ok: 'var(--green)' }[ps.kind];
  const msg = ps.msg ? `<div style="margin-top:10px;font-size:12px;color:${color};line-height:1.6">${esc(ps.msg)}</div>` : '';
  let body;
  if (!me()) {
    body = '<div style="font-size:12px;color:var(--text2)">Connect your wallet to create your freelancer profile.</div>';
  } else if (ps.loading) {
    body = '<div style="font-size:12px;color:var(--text2)">Loading your profile…</div>';
  } else if (ps.agentId === null) {
    body = `<div style="font-size:12px;color:var(--text2);line-height:1.6;margin-bottom:10px">Create a free profile on Arc (an ERC-8004 agent). Jobs that finish in escrow then add to your public track record. Clients cannot be forced to use it: they enter your profile number when they create an escrow.</div>
      <div class="form-group"><label class="form-label">Name</label><input class="form-input" id="al-prof-name" maxlength="60" placeholder="Ali Hassan, logo designer"></div>
      <div class="form-group"><label class="form-label">One line about your work</label><input class="form-input" id="al-prof-desc" maxlength="200" placeholder="Brand identity and web design"><div style="font-size:11px;color:var(--text2);margin-top:6px;line-height:1.5">The name and this line are public on the blockchain. ${PRIVATE_FIELD_WARNING}</div></div>
      <button type="button" class="btn btn-primary btn-sm" data-prof="register" ${ps.busy ? 'disabled' : ''}>${ps.busy ? 'Working…' : 'Create my profile'}</button>
      <div style="margin-top:12px;font-size:11px;color:var(--text2)">Already have one? <input class="form-input" id="al-prof-existing" inputmode="numeric" placeholder="Profile number" style="display:inline-block;width:150px;min-height:30px;padding:0 8px"> <button type="button" class="btn btn-ghost btn-sm" data-prof="link">Use it</button></div>`;
  } else {
    const r = ps.rep;
    const stat = (k, v) => `<div style="flex:1;min-width:110px"><div style="font-size:11px;color:var(--text2)">${k}</div><div style="font-size:18px;font-weight:800">${v}</div></div>`;
    body = `<div style="font-size:12px;color:var(--text2);margin-bottom:8px">Your profile number: <b style="color:var(--ink)">${ps.agentId}</b> (share it with clients) · <a href="${explorerAgentUrl(ps.agentId)}" target="_blank" rel="noopener" style="color:inherit">view on explorer ↗</a></div>
      ${r ? `<div style="display:flex;gap:12px;flex-wrap:wrap">${stat('Jobs paid in full', r.paidJobs)}${stat('Paid out', fromUnits(r.paidVolume, 6, 2))}${stat('Different clients', r.distinctClients)}${stat('Split or refunded', r.partialJobs + r.refundedJobs)}</div>` : '<div style="font-size:12px;color:var(--text2)">No finished jobs yet.</div>'}
      <div style="margin-top:10px;font-size:11px;color:var(--text2);line-height:1.6">Only escrow jobs of at least ${fromUnits(MIN_REPUTATION_UNITS, 6, 0)} USDC or EURC count, and only when the client enters your profile number. Entries come from the escrow contract, not from you. Someone running jobs between two wallets they own could still inflate the numbers, so look at the number of different clients.</div>
      <button type="button" class="btn btn-ghost btn-sm" data-prof="forget" style="margin-top:8px">Use a different profile</button>`;
  }
  el.innerHTML = `<div class="card animate" style="max-width:760px;margin:0 auto 16px;width:100%"><div class="section-header"><div class="section-title">Freelancer profile</div><span class="badge badge-yellow">ERC-8004</span></div>${body}${ps.err ? `<div style="font-size:11px;color:var(--red);margin-top:8px">${esc(ps.err)}</div>` : ''}${msg}</div>`;
}

async function refresh() {
  const addr = me();
  ps.err = '';
  if (!addr) { ps.agentId = null; ps.rep = null; draw(); return; }
  ps.loading = true; draw();
  try {
    const saved = savedAgentId(addr);
    if (saved !== null && (await ownsAgent(addr, saved))) {
      ps.agentId = saved;
      ps.rep = await readReputation(saved, addr);
    } else { ps.agentId = null; ps.rep = null; }
  } catch (e) { ps.err = `Could not load the profile: ${errorMessage(e)}`; }
  ps.loading = false; draw();
}

async function register() {
  const name = document.getElementById('al-prof-name')?.value?.trim() || '';
  const desc = document.getElementById('al-prof-desc')?.value?.trim() || '';
  if (name.length < 2) { note('Enter your name (at least 2 characters).', 'error'); return; }
  if (looksPrivate(name) || looksPrivate(desc)) { note('The name or description looks like a phone number, bank or account number or an email. Your profile is public on the blockchain, so it was not sent. Remove it and try again.', 'error'); return; }
  ps.busy = true; note('Preparing…');
  try {
    const payLink = buildPayLink(me(), undefined, undefined, '');
    const hash = await runArcTx(IDENTITY_REGISTRY_ADDRESS, encodeRegisterAgent({ name, description: desc, payLink }), (t) => note(t));
    const receipt = await rpcCall(ARC.rpcUrls, 'eth_getTransactionReceipt', [hash]);
    const id = agentIdFromLogs((receipt && receipt.logs) || [], me());
    if (id === null) throw new Error('Your profile was created, but its number could not be read. Open the explorer link and enter the number under "Already have one?".');
    saveAgentId(me(), id);
    ps.busy = false; ps.msg = ''; await refresh();
    note(`Profile created. Your number is ${id}.`, 'ok');
  } catch (e) { ps.busy = false; note(explainTxError(e), 'error'); }
}

async function linkExisting() {
  const v = (document.getElementById('al-prof-existing')?.value || '').trim();
  if (!/^\d{1,18}$/.test(v)) { note('Enter the profile number (digits only).', 'error'); return; }
  if (!(await ownsAgent(me(), BigInt(v)))) { note('That profile number does not belong to your connected wallet.', 'error'); return; }
  saveAgentId(me(), BigInt(v));
  await refresh();
}

function bind() {
  if (!ps.host || ps.host.dataset.profBound) return;
  ps.host.dataset.profBound = '1';
  ps.host.addEventListener('click', (e) => {
    const b = e.target.closest('[data-prof]');
    if (!b) return;
    if (!WalletState.connected()) { WalletManager.openModal(); return; }
    const a = b.dataset.prof;
    if (a === 'register') register();
    else if (a === 'link') linkExisting();
    else if (a === 'forget') { try { localStorage.removeItem(`arclance.agent.${me().toLowerCase()}`); } catch { /* nothing to remove */ } refresh(); }
  });
}

/** Called by the Escrow page after it draws; `host` is an empty element it reserved for the card. */
function mount(host) {
  ps.host = host;
  bind();
  draw();
  refresh();
}

window.ALProfile = { mount, refresh };
publish({});
