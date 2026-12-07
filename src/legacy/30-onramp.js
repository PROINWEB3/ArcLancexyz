// Card purchase of USDC with Circle Onramp, delivered to the passkey wallet. Off unless VITE_ONRAMP_ENABLED=true.
// The Circle API key lives only in the server function /api/onramp; the browser only gets a short-lived session.
// On the test network this uses Circle's sandbox: it shows the full flow with dummy data and no real money moves.
import { publish } from './publish.js';
import { ONRAMP_ENABLED, ONRAMP_WIDGET_BASE_URL } from '../config/chain-config';

async function api(path, init) {
  const r = await fetch(path, init);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 503) throw new Error('Card purchase is not set up on this site yet.');
    if (r.status === 429) throw new Error('Too many tries. Wait a minute and try again.');
    throw new Error('Could not start the card purchase. Try again later.');
  }
  return body;
}

function overlay(onOpen) {
  const el = document.createElement('div');
  el.id = 'al-onramp-overlay';
  el.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:10050;display:flex;align-items:center;justify-content:center;padding:16px';
  el.innerHTML = '<div class="card" style="max-width:420px;width:100%"><div class="section-title" style="margin-bottom:8px">Buy USDC with a card</div><div style="font-size:12px;color:var(--text2);line-height:1.6">This opens Circle\'s checkout in a new window. On the test network it is a sandbox: use dummy details, no real money moves, and test purchases may not reach Arc Testnet. Real card purchases need Circle production approval.</div><div style="display:flex;gap:8px;margin-top:14px"><button type="button" class="btn btn-primary btn-sm" data-on="open">Open checkout</button><button type="button" class="btn btn-ghost btn-sm" data-on="close">Cancel</button></div></div>';
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-on]');
    if (!b) return;
    if (b.dataset.on === 'close') el.remove();
    else { onOpen(); el.remove(); }
  });
  document.body.appendChild(el);
}

/**
 * @param {string} address wallet that receives the purchase
 * @param {{ signMessage: (a: { message: string }) => Promise<string> }} account passkey smart account that signs the challenge
 */
async function open(address, account) {
  if (!ONRAMP_ENABLED) throw new Error('Card purchase is not enabled on this site.');
  const { token, message } = await api(`/api/onramp?action=nonce&address=${encodeURIComponent(address)}`);
  const signature = await account.signMessage({ message });
  const { AppKit } = await import('@circle-fin/app-kit');
  const kit = new AppKit({ onramp: ONRAMP_WIDGET_BASE_URL ? { widgetBaseUrl: ONRAMP_WIDGET_BASE_URL } : {} });
  const session = await kit.onramp.fetchSession({
    url: `/api/onramp?${new URLSearchParams({ action: 'session', token, signature })}`,
    body: { appUserId: `wallet:${address.toLowerCase()}`, destinationAddress: address },
  });
  // The popup must open straight from a click, so the last step is a button.
  overlay(() => {
    const result = kit.onramp.openWindow({ session });
    if (result.status === 'blocked') {
      if (typeof showToast === 'function') showToast('Allow pop-ups for this site, then try again.');
      return;
    }
    result.widget.on('DEPOSIT_SUBMITTED', () => { if (typeof showToast === 'function') showToast('Purchase submitted. Check your passkey wallet balance in a few minutes.'); });
  });
}

window.ALOnramp = { open };
publish({});
