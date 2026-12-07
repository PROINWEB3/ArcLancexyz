import { createPublicClient, encodeFunctionData, erc20Abi, getAddress, type Hex } from 'viem'
import { arcTestnet } from 'viem/chains'
import { createBundlerClient, toWebAuthnAccount, type P256Credential, type SmartAccount } from 'viem/account-abstraction'
import { WebAuthnMode, toCircleSmartAccount, toModularTransport, toPasskeyTransport, toWebAuthnCredential } from '@circle-fin/modular-wallets-core'
import { ARC, CIRCLE_CLIENT_KEY, CIRCLE_CLIENT_URL, INVOICE_PAY_ADDRESS, PASSKEY_ENABLED } from '../config/chain-config'
import { encodePayInvoice, type InvoiceTerms } from './invoice-v2'
import { readContract } from './contract'

/**
 * Pay without a wallet app: a Circle passkey smart wallet (ERC-4337) on Arc Testnet with gas sponsored by Circle.
 * The client signs with Face ID, a fingerprint or a device PIN. Approve and pay run as ONE batched operation.
 *
 * Needs a Circle Client Key (VITE_CLIENT_KEY) whose Allowed Domain and the Console passkey Domain Name both equal the
 * site's hostname. Without the key the option is hidden and nothing else changes.
 * The passkey credential holds no private key (the device keeps that). It is kept in sessionStorage only, so the
 * client signs in again with the passkey in a new browser session.
 */
const CREDENTIAL_KEY = 'arclance.passkey.credential'
const NAME_KEY = 'arclance.passkey.name'

export const passkeyAvailable = (): boolean => PASSKEY_ENABLED && typeof window !== 'undefined' && !!window.PublicKeyCredential

function transports() {
  const passkey = toPasskeyTransport(CIRCLE_CLIENT_URL, CIRCLE_CLIENT_KEY)
  const modular = toModularTransport(`${CIRCLE_CLIENT_URL}/arcTestnet`, CIRCLE_CLIENT_KEY)
  const client = createPublicClient({ chain: arcTestnet, transport: modular })
  const bundler = createBundlerClient({ chain: arcTestnet, transport: modular })
  return { passkey, client, bundler }
}

export function storedCredential(): P256Credential | null {
  try {
    const raw = sessionStorage.getItem(CREDENTIAL_KEY)
    return raw ? (JSON.parse(raw) as P256Credential) : null
  } catch {
    return null
  }
}

/** Create a new passkey wallet ("register") or open an existing one ("login"). Returns the wallet address. */
export async function openPasskeyWallet(mode: 'register' | 'login', username = 'ArcLance client'): Promise<{ address: Hex; account: SmartAccount }> {
  if (!passkeyAvailable()) throw new Error('Passkey wallets are not enabled on this site.')
  const { passkey, client } = transports()
  let credential = mode === 'login' ? storedCredential() : null
  if (!credential) {
    credential = await toWebAuthnCredential({ transport: passkey, mode: mode === 'register' ? WebAuthnMode.Register : WebAuthnMode.Login, username })
    try {
      sessionStorage.setItem(CREDENTIAL_KEY, JSON.stringify(credential))
      sessionStorage.setItem(NAME_KEY, username)
    } catch { /* the wallet still works for this page view */ }
  }
  const account = await toCircleSmartAccount({ client, owner: toWebAuthnAccount({ credential }), name: username })
  return { address: account.address, account }
}

export function forgetPasskeySession(): void {
  try { sessionStorage.removeItem(CREDENTIAL_KEY); sessionStorage.removeItem(NAME_KEY) } catch { /* nothing stored */ }
}

export async function tokenBalance(token: string, owner: string): Promise<bigint> {
  return (await readContract(token, erc20Abi, 'balanceOf', [owner])) as bigint
}

export interface PasskeyPaymentCalls {
  to: Hex
  data: Hex
}

/** The two calls of an invoice payment: approve exactly the amount, then pay. Sent together in one operation. */
export function invoiceCalls(terms: InvoiceTerms, note: string): PasskeyPaymentCalls[] {
  const token = getAddress(ARC.tokens[terms.token])
  const spender = getAddress(INVOICE_PAY_ADDRESS)
  return [
    { to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, terms.amount] }) },
    { to: spender, data: encodePayInvoice(terms, note) },
  ]
}

/** Send calls from the passkey wallet with sponsored gas and wait until they are included. Returns the transaction hash. */
export async function sendSponsored(account: SmartAccount, calls: PasskeyPaymentCalls[]): Promise<string> {
  const { bundler } = transports()
  const hash = await bundler.sendUserOperation({ account, calls, paymaster: true })
  const { receipt } = await bundler.waitForUserOperationReceipt({ hash })
  if (receipt.status !== 'success') throw new Error('The payment did not go through. Nothing was paid.')
  return receipt.transactionHash
}

export function passkeyErrorMessage(err: unknown): string {
  const e = err as { name?: string; message?: string; shortMessage?: string }
  if (e?.name === 'NotAllowedError') return 'The passkey prompt was cancelled or timed out. Try again.'
  if (e?.name === 'SecurityError') return 'This site is not set up for passkeys on this address. The site owner must register the domain with Circle.'
  if (e?.name === 'InvalidStateError') return 'A passkey already exists for this device. Use "Sign in with my passkey".'
  return e?.shortMessage || e?.message || 'Something went wrong with the passkey wallet.'
}
