import { encodeAbiParameters, encodeFunctionData, getAddress, isAddress, keccak256, parseAbiParameters, toBytes, type Hex } from 'viem'
import { ARC, ESCROW_V2_ADDRESS, INVOICE_PAY_ADDRESS } from '../config/chain-config'
import { INVOICE_PAY_ABI } from '../contracts/invoice-pay-abi'
import { ESCROW_V2_ABI } from '../contracts/escrow-v2-abi'
import { encodeCall, readContract } from './contract'

/**
 * Invoice terms that the chain can check. An invoice is Paid only when a payment (or an escrow that was fully
 * released) matches ALL of: payee, token, amount and reference. Nothing else counts.
 *
 * Rules (same as the contract):
 *  - exact payment only: no partial payments, no overpayment
 *  - one payment per invoice ID: a second attempt reverts, so nobody can double-pay
 */
export type InvoiceToken = 'USDC' | 'EURC'

export interface InvoiceTerms {
  payee: string
  token: InvoiceToken
  /** Amount in token base units (6 decimals for USDC and EURC). */
  amount: bigint
  /** keccak256 of the invoice number text. */
  ref: Hex
}

export type OnchainInvoiceState = 'paid' | 'in-escrow' | 'unpaid'

export interface OnchainInvoiceStatus {
  state: OnchainInvoiceState
  /** How it was settled or where it is held. */
  via?: 'invoice-pay' | 'escrow'
  escrowId?: string
  /** Escrows that match the terms but are not the one counted (extra deposits are never blocked onchain). */
  extraEscrows: number
}

const DECIMALS = 6
const TOKEN_ADDR = (t: InvoiceToken): string => ARC.tokens[t]

/** The reference the contracts store: keccak256 of the invoice number as typed (trimmed). */
export function invoiceRefOf(number: string): Hex {
  return keccak256(toBytes(String(number ?? '').trim()))
}

/** Decimal text to 6-decimal base units. Returns null for anything that is not an exact, positive amount. */
export function invoiceUnits(amount: string | number): bigint | null {
  const text = String(amount ?? '').trim()
  if (!/^\d+(\.\d{1,6})?$/.test(text)) return null
  const [whole, frac = ''] = text.split('.')
  const units = BigInt(whole) * 10n ** BigInt(DECIMALS) + BigInt(frac.padEnd(DECIMALS, '0') || '0')
  return units > 0n ? units : null
}

/** The invoice ID the contract computes. Mirrors ArcLanceInvoicePay.invoiceIdOf. */
export function invoiceIdOf(terms: InvoiceTerms, chainId: number = ARC.chainId, contract: string = INVOICE_PAY_ADDRESS): Hex {
  return keccak256(
    encodeAbiParameters(parseAbiParameters('uint256, address, address, address, uint256, bytes32'), [
      BigInt(chainId),
      getAddress(contract),
      getAddress(terms.payee),
      getAddress(TOKEN_ADDR(terms.token)),
      terms.amount,
      terms.ref,
    ]),
  )
}

/** Terms from a saved invoice, or null when it has no valid payee, number or amount (then it is never auto-matched). */
export function termsFromInvoice(inv: { walletAddr?: string; number?: string; amount?: string | number; token?: string } | null | undefined): InvoiceTerms | null {
  if (!inv) return null
  const payee = String(inv.walletAddr ?? '')
  const number = String(inv.number ?? '').trim()
  const token = (inv.token ?? 'USDC').toString().toUpperCase()
  const amount = invoiceUnits(inv.amount ?? '')
  if (!isAddress(payee) || !number || amount === null || (token !== 'USDC' && token !== 'EURC')) return null
  return { payee: getAddress(payee), token, amount, ref: invoiceRefOf(number) }
}

/** The pay link query part that carries the invoice: ?inv=<number>&tk=<USDC|EURC>. */
export function invoiceQuery(number: string, token: InvoiceToken = 'USDC'): string {
  const n = String(number ?? '').trim()
  if (!n) return ''
  return `inv=${encodeURIComponent(n)}${token === 'USDC' ? '' : `&tk=${token}`}`
}

/** Read ?inv= and ?tk= from a URL search string. Returns null when the link carries no invoice number. */
export function invoiceFromSearch(search: string): { number: string; token: InvoiceToken } | null {
  try {
    const p = new URLSearchParams(search || '')
    const number = (p.get('inv') || '').trim()
    if (!number || number.length > 64) return null
    const tk = (p.get('tk') || 'USDC').toUpperCase()
    return { number, token: tk === 'EURC' ? 'EURC' : 'USDC' }
  } catch {
    return null
  }
}

/**
 * Calldata for ArcLanceInvoicePay.payInvoice. The invoice is identified by its hash (`ref`, and the invoice ID the contract
 * derives from it). The free-text note is always empty on chain: the second argument is accepted only so older callers
 * keep working, and it is ignored so a plain invoice number or any typed text can never reach calldata or the event.
 */
export function encodePayInvoice(terms: InvoiceTerms, _ignoredNote?: string): Hex {
  return encodeFunctionData({ abi: INVOICE_PAY_ABI, functionName: 'payInvoice', args: [getAddress(terms.payee), getAddress(TOKEN_ADDR(terms.token)), terms.amount, terms.ref, ''] })
}

export interface EscrowSummary {
  id: string
  freelancer: string
  token: string
  invoiceRef: string
  totalAmount: bigint
  releasedAmount: bigint
  milestoneCount: number
  finishedCount: number
}

/**
 * Pure decision: given whether the invoice ID is marked paid and the freelancer's V2 escrows, what is the status?
 * Only escrows with the same freelancer, token, total and reference count. A fully released escrow is Paid;
 * an escrow still running is In escrow; an escrow that ended with a refund or a split is ignored (not paid).
 */
export function decideStatus(terms: InvoiceTerms, paidFlag: boolean, escrows: readonly EscrowSummary[]): OnchainInvoiceStatus {
  if (paidFlag) return { state: 'paid', via: 'invoice-pay', extraEscrows: 0 }
  const tokenAddr = TOKEN_ADDR(terms.token).toLowerCase()
  const matching = escrows.filter(
    (e) =>
      e.freelancer.toLowerCase() === terms.payee.toLowerCase() &&
      e.token.toLowerCase() === tokenAddr &&
      e.totalAmount === terms.amount &&
      e.invoiceRef.toLowerCase() === terms.ref.toLowerCase(),
  )
  const settled = matching.find((e) => e.finishedCount === e.milestoneCount && e.releasedAmount === e.totalAmount)
  if (settled) return { state: 'paid', via: 'escrow', escrowId: settled.id, extraEscrows: matching.length - 1 }
  const running = matching.find((e) => e.finishedCount < e.milestoneCount)
  if (running) return { state: 'in-escrow', via: 'escrow', escrowId: running.id, extraEscrows: matching.length - 1 }
  return { state: 'unpaid', extraEscrows: 0 }
}

/** Newest escrows of a freelancer (up to 100) from ArcLanceEscrowV2, read with view calls only. */
export async function recentFreelancerEscrows(freelancer: string): Promise<EscrowSummary[]> {
  if (!ESCROW_V2_ADDRESS) return []
  const count = (await readContract(ESCROW_V2_ADDRESS, ESCROW_V2_ABI, 'escrowCountOf', [freelancer, false])) as bigint
  if (count === 0n) return []
  const limit = 100n
  const offset = count > limit ? count - limit : 0n
  const ids = (await readContract(ESCROW_V2_ADDRESS, ESCROW_V2_ABI, 'escrowIdsPage', [freelancer, false, offset, limit])) as readonly bigint[]
  const infos = await Promise.all(ids.map((id) => readContract(ESCROW_V2_ADDRESS, ESCROW_V2_ABI, 'getEscrow', [id])))
  return infos.map((raw, i) => {
    const e = raw as { freelancer: string; token: string; invoiceRef: string; totalAmount: bigint; releasedAmount: bigint; milestoneCount: number; finishedCount: number }
    return {
      id: String(ids[i]),
      freelancer: e.freelancer,
      token: e.token,
      invoiceRef: e.invoiceRef,
      totalAmount: e.totalAmount,
      releasedAmount: e.releasedAmount,
      milestoneCount: Number(e.milestoneCount),
      finishedCount: Number(e.finishedCount),
    }
  })
}

/** Ask the chain about one invoice. Throws on network errors so the caller can keep the old status. */
export async function checkInvoiceOnchain(terms: InvoiceTerms, escrows?: readonly EscrowSummary[]): Promise<OnchainInvoiceStatus> {
  const id = invoiceIdOf(terms)
  const paidFlag = INVOICE_PAY_ADDRESS ? ((await readContract(INVOICE_PAY_ADDRESS, INVOICE_PAY_ABI, 'paid', [id])) as boolean) : false
  if (paidFlag) return decideStatus(terms, true, [])
  const list = escrows ?? (await recentFreelancerEscrows(terms.payee))
  return decideStatus(terms, false, list)
}

/** Calldata for ArcLanceEscrowV2.createEscrow (used by the Escrow page and the passkey checkout). */
export function encodeCreateEscrowV2(args: {
  freelancer: string
  token: string
  title: string
  milestones: { amount: bigint; description: string }[]
  deliveryDays: number
  invoiceRef: Hex
  linkAgent: boolean
  agentId: bigint
}): Hex {
  return encodeCall(ESCROW_V2_ABI, 'createEscrow', [args.freelancer, args.token, args.title, args.milestones, args.deliveryDays, args.invoiceRef, args.linkAgent, args.agentId])
}
