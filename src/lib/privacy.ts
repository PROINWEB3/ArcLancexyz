// Keeps personal and payment data off the chain, out of URLs and out of shared files.
// Only a hash, a neutral label or a fixed category code may be sent to a contract.
import { encodePacked, keccak256, type Hex } from 'viem'

export const PRIVATE_FIELD_WARNING = 'Do not enter phone, bank or account numbers here.'

// ── Detecting text that must never go on chain or into a link ──

/** A bare hash, address or random tag is not personal data: 0x + 40 or more hex characters, or a 16+ character hex id with at least one a to f. */
const HEX_TOKEN = /0x[0-9a-fA-F]{40,}|\b(?=[0-9]*[a-fA-F])[0-9a-fA-F]{16,}\b/g

/**
 * True when text looks like a phone number, bank or account number, IBAN or email address.
 * Separators (space, dash, dot, brackets, plus) are ignored, so "0300-069 8887" is caught.
 */
export function looksPrivate(text: string): boolean {
  const t = String(text ?? '').replace(HEX_TOKEN, '')
  if (/[^\s@]+@[^\s@]+\.[^\s@]+/.test(t)) return true
  const compact = t.replace(/[\s().+\-_/]/g, '')
  if (/\d{9,}/.test(compact)) return true
  for (const m of compact.match(/[A-Za-z]{2}\d{2}[A-Za-z0-9]{10,30}/g) || []) if ((m.match(/\d/g) || []).length >= 10) return true // IBAN-like
  return false
}

/** Throws before a value that looks private is sent to a contract or put in a link. */
export function assertNoPrivateText(text: string, field: string): void {
  if (looksPrivate(text)) throw new Error(`${field} looks like a phone, bank or account number. It was not sent. Keep it off the blockchain.`)
}

// ── P2P payment details: only a salted hash goes on chain ──

export const P2P_COMMIT_PREFIX = 'arclance-p2p-v1'
export const isCommitText = (s: string): boolean => /^0x[0-9a-f]{64}$/.test(String(s ?? ''))

/** Random 32-byte salt, made in the seller's browser. */
export function newSalt(): Hex {
  const b = new Uint8Array(32)
  globalThis.crypto.getRandomValues(b)
  return ('0x' + Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')) as Hex
}

/** keccak256("arclance-p2p-v1" + salt + details). The only thing about the details that reaches the chain. */
export function commitDetails(details: string, salt: Hex): Hex {
  return keccak256(encodePacked(['string', 'bytes32', 'string'], [P2P_COMMIT_PREFIX, salt, String(details).trim()]))
}

const PKG_HEAD = 'ARCLANCE-DETAILS-V1:'
const toB64 = (s: string) => { const b = new TextEncoder().encode(s); let r = ''; b.forEach((x) => { r += String.fromCharCode(x) }); return btoa(r) }
const fromB64 = (s: string) => { const r = atob(s); const b = new Uint8Array(r.length); for (let i = 0; i < r.length; i++) b[i] = r.charCodeAt(i); return new TextDecoder().decode(b) }

export interface DetailsPackage { orderId: string; details: string; salt: Hex }

/** The text the seller copies and sends to the matched buyer through any channel they already use. */
export function buildDetailsPackage(p: DetailsPackage): string {
  return PKG_HEAD + toB64(JSON.stringify({ o: String(p.orderId), d: p.details, s: p.salt }))
}

/** Reads a pasted package. Returns null when it is not one. */
export function parseDetailsPackage(text: string): DetailsPackage | null {
  const t = String(text ?? '').trim()
  if (!t.startsWith(PKG_HEAD)) return null
  try {
    const j = JSON.parse(fromB64(t.slice(PKG_HEAD.length).replace(/\s+/g, ''))) as { o?: unknown; d?: unknown; s?: unknown }
    if (typeof j.d !== 'string' || typeof j.o !== 'string' || typeof j.s !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(j.s)) return null
    return { orderId: j.o, details: j.d, salt: j.s.toLowerCase() as Hex }
  } catch { return null }
}

/** True only when the package really is what the seller committed to on chain, and belongs to this order. */
export function verifyDetailsPackage(pkg: DetailsPackage | null, adCommit: string, orderId: string | number): boolean {
  if (!pkg || !isCommitText(adCommit)) return false
  if (String(pkg.orderId) !== String(orderId)) return false
  return commitDetails(pkg.details, pkg.salt) === adCommit.toLowerCase()
}

// ── Fixed category codes: the only "reasons" that reach a contract ──

export interface Category { code: string; label: string }

export const P2P_DISPUTE_CATEGORIES: readonly Category[] = [
  { code: 'payment-not-received', label: 'Payment not received' },
  { code: 'wrong-amount', label: 'Wrong amount' },
  { code: 'wrong-details', label: 'Payment details did not work' },
  { code: 'no-response', label: 'The other side is not responding' },
  { code: 'other', label: 'Other (explain it to the arbiter directly)' },
]

export const P2P_PAID_METHODS: readonly Category[] = [
  { code: 'bank', label: 'Bank transfer' },
  { code: 'mobile-wallet', label: 'Mobile wallet' },
  { code: 'cash', label: 'Cash' },
  { code: 'other', label: 'Other' },
]

export const ESCROW_DISPUTE_CATEGORIES: readonly Category[] = [
  { code: 'not-delivered', label: 'Work not delivered' },
  { code: 'quality', label: 'Work does not match what was agreed' },
  { code: 'incomplete', label: 'Work is incomplete' },
  { code: 'no-response', label: 'The other side is not responding' },
  { code: 'other', label: 'Other (explain it to the arbiter directly)' },
]

export const isCategory = (list: readonly Category[], code: string): boolean => list.some((c) => c.code === code)

/** What the buyer writes on chain when marking an order paid: the order number and a method code. Nothing typed. */
export function paidReference(orderId: string | number, methodCode: string): string {
  if (!isCategory(P2P_PAID_METHODS, methodCode)) throw new Error('Unknown payment method code')
  return `ARCLANCE-${orderId}:${methodCode}`
}

// ── Escrow texts: neutral labels on chain, the real text stays in this browser ──

export const ESCROW_NEUTRAL_TITLE = 'Escrow job'
export const milestoneLabel = (index: number): string => `Milestone ${index + 1}`
export const escrowTitleOnChain = (tag: string): string => `${ESCROW_NEUTRAL_TITLE} ${tag}`
export const parseEscrowTag = (onchainTitle: string): string => (/^Escrow job ([0-9a-f]{16})$/.exec(String(onchainTitle ?? '')) || [])[1] || ''

/** Random 8-byte tag. It links an escrow to the real text saved in this browser and says nothing about the job. */
export function newLocalTag(): string {
  const b = new Uint8Array(8)
  globalThis.crypto.getRandomValues(b)
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  // always starts with a letter a to f, so a tag can never be mistaken for an all-digit account number
  return 'abcdef'[b[0] % 6] + hex.slice(1)
}

/** The delivery note on chain is a salted hash, so nothing readable is stored. */
export function deliveryNoteOnChain(text: string, salt: Hex): Hex {
  return keccak256(encodePacked(['string', 'bytes32', 'string'], ['arclance-delivery-v1', salt, String(text).trim()]))
}

// ── Browser-only storage for the private texts ──
// These keys are never part of the invoice backup and never leave the browser.

export const P2P_PRIVATE_KEY = 'arclance_p2p_private'
export const ESCROW_TEXT_KEY = 'arclance_escrow_text'

function read(key: string): Record<string, unknown> {
  try { const v: unknown = JSON.parse(globalThis.localStorage?.getItem(key) || '{}'); return v && typeof v === 'object' ? (v as Record<string, unknown>) : {} } catch { return {} }
}
function write(key: string, value: Record<string, unknown>): void {
  try { globalThis.localStorage?.setItem(key, JSON.stringify(value)) } catch { /* storage may be full or blocked */ }
}

export interface P2PPrivateRecord { details: string; salt: Hex; createdAt: number }
export const saveP2PPrivate = (commit: string, rec: P2PPrivateRecord): void => { const all = read(P2P_PRIVATE_KEY); all[commit.toLowerCase()] = rec; write(P2P_PRIVATE_KEY, all) }
export const removeP2PPrivate = (commit: string): void => { const all = read(P2P_PRIVATE_KEY); delete all[commit.toLowerCase()]; write(P2P_PRIVATE_KEY, all) }
export const getP2PPrivate = (commit: string): P2PPrivateRecord | null => (read(P2P_PRIVATE_KEY)[String(commit).toLowerCase()] as P2PPrivateRecord) || null
export const allP2PPrivate = (): Record<string, P2PPrivateRecord> => read(P2P_PRIVATE_KEY) as Record<string, P2PPrivateRecord>

export interface EscrowTextRecord { title: string; milestones: string[]; notes?: Record<string, { text: string; salt: Hex }> }
export const saveEscrowText = (tag: string, rec: EscrowTextRecord): void => { const all = read(ESCROW_TEXT_KEY); all[tag] = rec; write(ESCROW_TEXT_KEY, all) }
export const removeEscrowText = (tag: string): void => { const all = read(ESCROW_TEXT_KEY); delete all[tag]; write(ESCROW_TEXT_KEY, all) }
export const getEscrowText = (tag: string): EscrowTextRecord | null => (tag ? ((read(ESCROW_TEXT_KEY)[tag] as EscrowTextRecord) || null) : null)
export function saveDeliveryNote(tag: string, index: number, text: string, salt: Hex): void {
  const all = read(ESCROW_TEXT_KEY); const rec = (all[tag] as EscrowTextRecord) || { title: '', milestones: [] }
  rec.notes = { ...(rec.notes || {}), [String(index)]: { text, salt } }; all[tag] = rec; write(ESCROW_TEXT_KEY, all)
}
