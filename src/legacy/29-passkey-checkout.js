// "Pay without a wallet app" block inside the pay-link window. Shown only for invoice links, only when a Circle
// Client Key is configured. The client signs with a passkey; gas is sponsored; approve and pay are one operation.
import { publish } from './publish.js';
import { ARC, ONRAMP_ENABLED } from '../config/chain-config';
import { fromUnits } from '../lib/evm';
import { invoiceRefOf, invoiceUnits } from '../lib/invoice-v2';
import { passkeyAvailable, openPasskeyWallet, tokenBalance, invoiceCalls, sendSponsored, passkeyErrorMessage, forgetPasskeySession } from '../lib/passkey-wallet';
import { esc } from './lib-ui.js';

const st = { account: null, address: '', balance: null, busy: false, msg: '', kind: 'info', ctx: null, host: null };

function ctxTerms(ctx) {
  const inv = ctx.invoice;
  const units = invoiceUnits(inv.amountText);
  if (units === null) return null;
  return { payee: ctx.payee, token: inv.token, amount: units, ref: invoiceRefOf(inv.number) };
}

function draw() {
  const el = st.host;
  if (!el || !st.ctx) return;
  const terms = ctxTerms(st.ctx);
  const color = { info: 'var(--text2)', error: 'var(--red)', ok: 'var(--green)' }[st.kind];
  const msg = st.msg ? `<div style="font-size:12px;color:${color};line-height:1.6;margin-top:8px">${esc(st.msg)}</div>` : '';
  let body;
  if (!terms) {
    body = '<div style="font-size:12px;color:var(--red)">This link has an amount that cannot be matched exactly. Ask for a new link.</div>';
  } else if (!st.account) {
    body = `<div style="font-size:12px;color:var(--text2);line-height:1.6;margin-bottom:8px">No wallet app? Pay with your fingerprint or face. It takes a minute and you do not need to buy any gas.</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn btn-primary btn-sm" data-pk="register" ${st.busy ? 'disabled' : ''}>Create a passkey wallet</button><button type="button" class="btn btn-ghost btn-sm" data-pk="login" ${st.busy ? 'disabled' : ''}>Sign in with my passkey</button></div>`;
  } else {
    const need = terms.amount;
    const have = st.balance;
    const enough = have !== null && have >= need;
    const fund = enough ? '' : `<div style="font-size:12px;line-height:1.6;margin:8px 0">Your wallet needs ${fromUnits(need, 6, 6)} ${terms.token}. Send it to this address on ${esc(ARC.name)}:<br><span style="font-family:'JetBrains Mono',monospace;font-size:11px;word-break:break-all">${esc(st.address)}</span><br><button type="button" class="btn btn-ghost btn-sm" data-pk="copy" style="margin-top:6px">Copy address</button> <a class="btn btn-ghost btn-sm" href="${ARC.faucetUrl}" target="_blank" rel="noopener">Test USDC faucet</a>${ONRAMP_ENABLED ? ' <button type="button" class="btn btn-ghost btn-sm" data-pk="card">Buy with a card</button>' : ''}</div>`;
    body = `<div style="font-size:12px;color:var(--text2)">Passkey wallet balance: <b style="color:var(--ink)">${have === null ? '…' : fromUnits(have, 6, 6)} ${terms.token}</b> <button type="button" class="btn btn-ghost btn-sm" data-pk="refresh" style="min-height:26px;padding:0 8px">Refresh</button></div>${fund}
      <button type="button" class="btn btn-primary btn-sm" data-pk="pay" ${st.busy || !enough ? 'disabled' : ''} style="margin-top:8px">${st.busy ? 'Working…' : `Pay ${fromUnits(need, 6, 6)} ${terms.token} with passkey`}</button> <button type="button" class="btn btn-ghost btn-sm" data-pk="out" style="margin-top:8px">Sign out</button>`;
  }
  el.innerHTML = `<div style="border-top:1px solid var(--border);margin-top:14px;padding-top:14px"><div style="font-size:12px;font-weight:700;margin-bottom:6px">Pay without a wallet app</div>${body}${msg}</div>`;
}

function say(text, kind = 'info') { st.msg = text; st.kind = kind; draw(); }

async function refreshBalance() {
  if (!st.address || !st.ctx) return;
  try { st.balance = await tokenBalance(ARC.tokens[st.ctx.invoice.token], st.address); } catch { st.balance = null; }
  draw();
}

async function open(mode) {
  st.busy = true; say(mode === 'register' ? 'Follow your device prompt to create a passkey…' : 'Follow your device prompt…');
  try {
    const r = await openPasskeyWallet(mode, `ArcLance client ${new Date().toISOString().slice(0, 10)}`);
    st.account = r.account; st.address = r.address;
    st.busy = false; say('');
    await refreshBalance();
  } catch (e) { st.busy = false; say(passkeyErrorMessage(e), 'error'); }
}

async function pay() {
  const terms = ctxTerms(st.ctx);
  if (!terms || !st.account) return;
  st.busy = true; say('Confirm with your passkey…');
  try {
    const hash = await sendSponsored(st.account, invoiceCalls(terms, `Invoice ${st.ctx.invoice.number}`));
    st.busy = false;
    say(`Paid. Invoice ${st.ctx.invoice.number} is marked Paid on the freelancer's side by itself. Transaction ${hash.slice(0, 10)}…`, 'ok');
    await refreshBalance();
  } catch (e) { st.busy = false; say(passkeyErrorMessage(e), 'error'); }
}

async function card() {
  if (typeof window.ALOnramp?.open !== 'function') { say('Card purchase is not available right now.', 'error'); return; }
  try { await window.ALOnramp.open(st.address, st.account); } catch (e) { say(e instanceof Error ? e.message : 'Card purchase failed.', 'error'); }
}

/** Called by the pay-link window each time it redraws its buttons. */
function render(container, ctx) {
  if (!passkeyAvailable() || !ctx || !ctx.invoice || !ctx.payee) return;
  let host = document.getElementById('pl-passkey');
  if (!host) { host = document.createElement('div'); host.id = 'pl-passkey'; container.insertAdjacentElement('afterend', host); }
  if (st.ctx && st.ctx.payee !== ctx.payee) { st.account = null; st.address = ''; st.balance = null; }
  st.ctx = ctx; st.host = host;
  if (!host.dataset.pkBound) {
    host.dataset.pkBound = '1';
    host.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pk]');
      if (!b) return;
      const a = b.dataset.pk;
      if (a === 'register' || a === 'login') open(a);
      else if (a === 'pay') pay();
      else if (a === 'refresh') refreshBalance();
      else if (a === 'card') card();
      else if (a === 'copy') navigator.clipboard.writeText(st.address).then(() => say('Address copied.', 'ok')).catch(() => say('Copy failed.', 'error'));
      else if (a === 'out') { forgetPasskeySession(); st.account = null; st.address = ''; st.balance = null; say(''); }
    });
  }
  draw();
}

window.ALPasskeyUI = { render };
publish({});
