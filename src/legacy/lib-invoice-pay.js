// Pays an invoice through ArcLanceInvoicePay so the chain can mark it Paid by itself.
// Steps: (1) approve the exact amount if the allowance is too small, (2) payInvoice. The contract pays the payee directly.
import { ARC, INVOICE_PAY_ADDRESS } from '../config/chain-config';
import { encodePayInvoice, invoiceIdOf } from '../lib/invoice-v2';
import { INVOICE_PAY_ABI } from '../contracts/invoice-pay-abi';
import { readContract } from '../lib/contract';
import { runArcTx, allowanceOf, approveExact } from './lib-tx.js';

// ALInvoicePayDisabled is an operator kill switch: set it on window to fall back to a plain transfer.
const switchedOff = () => globalThis.ALInvoicePayDisabled === true || (globalThis.window && globalThis.window.ALInvoicePayDisabled === true);
export const invoicePayReady = () => !switchedOff() && /^0x[0-9a-fA-F]{40}$/.test(INVOICE_PAY_ADDRESS || '');

/**
 * @param {{ payee: string, token: 'USDC'|'EURC', amount: bigint, ref: string }} terms
 * @param {string} note short memo stored in the payment event
 * @param {(text: string) => void} [onStatus]
 * @returns {Promise<string>} transaction hash of the payment
 */
export async function payInvoiceOnchain(terms, note, onStatus) {
  if (!invoicePayReady()) throw new Error('Invoice payments are not available on this network.');
  const id = invoiceIdOf(terms);
  const already = await readContract(INVOICE_PAY_ADDRESS, INVOICE_PAY_ABI, 'paid', [id]);
  if (already) throw new Error('This invoice has already been paid. Nothing was sent.');
  const tokenAddr = ARC.tokens[terms.token];
  const allowance = await allowanceOf(tokenAddr, INVOICE_PAY_ADDRESS);
  if (allowance < terms.amount) {
    await approveExact(tokenAddr, INVOICE_PAY_ADDRESS, terms.amount, (t) => onStatus && onStatus(`Step 1 of 2: approve exactly this amount. ${t}`));
  }
  return runArcTx(INVOICE_PAY_ADDRESS, encodePayInvoice(terms, note), (t) => onStatus && onStatus(`Step 2 of 2: pay the invoice. ${t}`));
}
