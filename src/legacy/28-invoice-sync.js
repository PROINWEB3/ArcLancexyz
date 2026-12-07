// Marks invoices Paid by reading the chain. An invoice becomes Paid only when a payment through
// ArcLanceInvoicePay (or a fully released ArcLanceEscrowV2 job) matches the invoice's payee, token, amount
// and reference. Anything else is ignored. "Mark paid manually" stays for money received another way.
import { publish } from './publish.js';
import { INVOICE_PAY_ADDRESS, ESCROW_V2_ADDRESS } from '../config/chain-config';
import { termsFromInvoice, checkInvoiceOnchain, recentFreelancerEscrows } from '../lib/invoice-v2';

const POLL_MS = 30000;
let running = false;
let timer = null;

async function run() {
  if (running || !INVOICE_PAY_ADDRESS) return;
  if (typeof WalletState === 'undefined') return;
  const invs = WalletState.getInvoices();
  if (!invs.length) return;
  running = true;
  let changed = false;
  try {
    const escrowCache = new Map(); // payee -> escrows, so each freelancer is read once per run
    for (let idx = 0; idx < invs.length; idx++) {
      const inv = invs[idx];
      if (inv.status === 'paid') continue;
      const terms = termsFromInvoice(inv);
      if (!terms) continue;
      try {
        let list = escrowCache.get(terms.payee);
        if (!list && ESCROW_V2_ADDRESS) { list = await recentFreelancerEscrows(terms.payee); escrowCache.set(terms.payee, list); }
        const res = await checkInvoiceOnchain(terms, list || []);
        if (res.state === 'paid') {
          inv.paidOnchain = { via: res.via, escrowId: res.escrowId || null, at: new Date().toISOString() };
          delete inv.onchainState;
          WalletState.markInvoicePaid(idx); // sets status, recalculates totals, saves, redraws
          changed = true;
          if (typeof showToast === 'function') showToast(`Invoice ${inv.number} was paid onchain.`);
        } else if (res.state === 'in-escrow' && inv.onchainState !== 'in-escrow') {
          inv.onchainState = 'in-escrow';
          inv.escrowId = res.escrowId;
          changed = true;
        } else if (res.state === 'unpaid' && inv.onchainState === 'in-escrow') {
          delete inv.onchainState;
          changed = true;
        }
      } catch (err) {
        // A network problem must never change an invoice. Try again next time.
        console.warn('[ArcLance] invoice check failed', inv.number, err);
      }
    }
  } finally {
    running = false;
  }
  if (changed) { WalletState.save(); if (window.UISync) window.UISync.refreshInvoices(); }
}

function start() {
  if (timer) return;
  timer = setInterval(() => { if (!document.hidden) run(); }, POLL_MS);
  setTimeout(run, 2500);
}

window.ALInvoiceSync = { run };
window.AL_pages = window.AL_pages || {};
const prevInvoices = window.AL_pages.invoices;
window.AL_pages.invoices = () => { if (typeof prevInvoices === 'function') prevInvoices(); run(); };
document.addEventListener('DOMContentLoaded', start);

publish({});
