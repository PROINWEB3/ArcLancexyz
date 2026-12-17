import { formatUnits, parseUnits } from 'viem'
import { ARC } from '../config/chain-config'

/** Minimal EIP-1193 provider shape used by the wallet. */
export interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>
}

export interface WalletChainParams {
  chainIdHex: string
  name: string
  rpcUrl: string
  /** Optional list for wallet_addEthereumChain. When set it is used instead of rpcUrl alone. */
  rpcUrls?: readonly string[]
  explorerUrl: string
  nativeCurrency: { name: string; symbol: string; decimals: number }
}

interface JsonRpcResponse {
  result?: unknown
  error?: { message?: string }
}

/** Remembers which endpoint of a list answered last, so a dead first endpoint is not retried on every call. */
const lastGoodRpc = new Map<string, number>()

/**
 * JSON-RPC call straight to a public RPC, independent of the wallet's own network settings.
 * Pass one URL or a list. With a list, the next endpoint is tried only when the current one has a network
 * error, a timeout or an HTTP 5xx. A JSON-RPC error (for example "execution reverted") or an HTTP 4xx is a real
 * answer and is returned as an error without trying the others.
 */
export async function rpcRequest(urls: string | readonly string[], method: string, params: unknown[], timeoutMs = 10000): Promise<unknown> {
  const list = typeof urls === 'string' ? [urls] : [...urls]
  if (list.length === 0) throw new Error('No RPC endpoint is configured.')
  const key = list.join('|')
  const first = lastGoodRpc.get(key) ?? 0
  let lastError = 'unknown error'
  for (let n = 0; n < list.length; n++) {
    const index = (first + n) % list.length
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), timeoutMs)
    try {
      let resp: Response
      try {
        resp = await fetch(list[index], {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params }),
          signal: ctrl.signal,
        })
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'network error' // network error or timeout: next endpoint
        continue
      }
      if (typeof resp.status === 'number' && resp.status >= 500) { lastError = `HTTP ${resp.status}`; continue }
      if (typeof resp.status === 'number' && resp.status >= 400) throw new Error(`The RPC endpoint answered HTTP ${resp.status}.`)
      let json: JsonRpcResponse
      try {
        json = (await resp.json()) as JsonRpcResponse
      } catch (err) {
        if (err instanceof SyntaxError) throw new Error('The RPC endpoint did not return JSON.')
        lastError = err instanceof Error ? err.message : 'network error' // body cut off or timed out: next endpoint
        continue
      }
      lastGoodRpc.set(key, index)
      if (json.error) throw new Error(json.error.message || 'RPC error')
      return json.result
    } finally {
      clearTimeout(timer)
    }
  }
  throw Object.assign(new Error(`Could not reach the Arc RPC (${list.length} endpoint${list.length === 1 ? '' : 's'} tried). Last error: ${lastError}`), { name: 'ArcRpcUnreachable' })
}

export const rpcCall = rpcRequest

export async function ethCall(url: string | readonly string[], to: string, data: string, from?: string): Promise<string> {
  const tx: Record<string, string> = { to, data }
  if (from) tx.from = from
  const result = await rpcCall(url, 'eth_call', [tx, 'latest'])
  return typeof result === 'string' ? result : '0x'
}

export interface ReceiptInfo {
  status: 'success' | 'reverted'
  blockNumber: number
}

/** Poll a public RPC until the transaction is mined. Resolves null on timeout. */
export async function waitForReceipt(rpcUrl: string | readonly string[], hash: string, timeoutMs = 180000): Promise<ReceiptInfo | null> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const receipt = (await rpcCall(rpcUrl, 'eth_getTransactionReceipt', [hash])) as { status?: string; blockNumber?: string } | null
      if (receipt && receipt.blockNumber) {
        return { status: receipt.status === '0x1' ? 'success' : 'reverted', blockNumber: parseInt(receipt.blockNumber, 16) }
      }
    } catch {
      // keep polling: a transient RPC error must not fail a transaction that may already be mined
    }
    await new Promise((r) => setTimeout(r, 2000))
  }
  return null
}

/** Timestamp (ms) of a block, from a public RPC. Resolves null when the block cannot be read. */
export async function getBlockTimestampMs(rpcUrl: string | readonly string[], blockNumber: number): Promise<number | null> {
  try {
    const block = (await rpcCall(rpcUrl, 'eth_getBlockByNumber', ['0x' + blockNumber.toString(16), false])) as { timestamp?: string } | null
    return block && block.timestamp ? parseInt(block.timestamp, 16) * 1000 : null
  } catch {
    return null
  }
}

/** Switch the wallet to a chain, adding it first when the wallet does not know it. */
export async function switchWalletChain(provider: Eip1193Provider, chain: WalletChainParams): Promise<void> {
  try {
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: chain.chainIdHex }] })
  } catch (err) {
    const code = (err as { code?: number }).code
    if (code === 4902 || code === -32603 || code === undefined) {
      await provider.request({
        method: 'wallet_addEthereumChain',
        params: [{
          chainId: chain.chainIdHex,
          chainName: chain.name,
          rpcUrls: chain.rpcUrls && chain.rpcUrls.length ? [...chain.rpcUrls] : [chain.rpcUrl],
          nativeCurrency: chain.nativeCurrency,
          blockExplorerUrls: [chain.explorerUrl],
        }],
      })
      return
    }
    throw err
  }
}

export async function walletChainId(provider: Eip1193Provider): Promise<string> {
  const id = await provider.request({ method: 'eth_chainId' })
  return typeof id === 'string' ? id.toLowerCase() : ''
}

/** Decimal string to base units without floating point. */
export function toUnits(amount: string, decimals: number): bigint {
  const clean = amount.trim()
  if (!/^\d*\.?\d*$/.test(clean) || clean === '' || clean === '.') return 0n
  const [whole, frac = ''] = clean.split('.')
  return parseUnits(`${whole || '0'}.${frac.slice(0, decimals)}`, decimals)
}

export function fromUnits(value: bigint, decimals: number, maxDigits = 6): string {
  const full = formatUnits(value, decimals)
  const [whole, frac = ''] = full.split('.')
  const trimmed = frac.slice(0, maxDigits).replace(/0+$/, '')
  return trimmed ? `${whole}.${trimmed}` : whole
}

export function shortAddress(address: string): string {
  return address ? `${address.slice(0, 6)}…${address.slice(-4)}` : ''
}

/** The one message shown when the wallet's own RPC for a chain cannot be reached. Pass another chain for bridge legs. */
export function walletRpcHelp(chain?: { name: string; rpcUrl: string; chainId: number }): string {
  if (chain && chain.chainId !== ARC.chainId) {
    return `Your wallet is using an old or unreachable RPC address for ${chain.name}. In your wallet's network settings, set the RPC URL to ${chain.rpcUrl} (Chain ID ${chain.chainId}) and try again.`
  }
  return `Your wallet is using an old or unreachable Arc Testnet RPC address. In your wallet's network settings, set the RPC URL to ${ARC.rpcUrl} (Chain ID ${ARC.chainId}) and try again.`
}
export const WALLET_RPC_HELP = walletRpcHelp()
export const WRONG_CHAIN_HELP = `Your wallet is on a different network. Switch it to Arc Testnet (Chain ID ${ARC.chainId}) and try again.`

function errorTexts(err: unknown, depth = 0): string[] {
  if (err === null || err === undefined || depth > 3) return []
  if (typeof err === 'string') return [err]
  const e = err as Record<string, unknown>
  const out: string[] = []
  for (const k of ['message', 'shortMessage', 'details', 'reason']) if (typeof e[k] === 'string') out.push(e[k])
  if (Array.isArray(e.metaMessages)) out.push(...(e.metaMessages as unknown[]).filter((x): x is string => typeof x === 'string'))
  out.push(...errorTexts(e.cause, depth + 1), ...errorTexts(e.data, depth + 1), ...errorTexts(e.error, depth + 1))
  return out
}

/** True when the wallet's own RPC failed (dead or old address, no network). Not a rejection, not a contract revert, not our own RPC list. */
export function isWalletRpcError(err: unknown): boolean {
  const e = (err || {}) as { code?: unknown; name?: unknown }
  if (e.name === 'ArcRpcUnreachable' || e.code === 4001 || e.code === 'ACTION_REJECTED') return false
  const text = errorTexts(err).join(' | ')
  if (/user (rejected|denied)|rejected the request/i.test(text)) return false
  if (/\.arc\.network|HTTP request failed|eth_getTransactionCount|failed to fetch|networkerror when attempting to fetch|network request failed|fetch failed|ERR_NAME_NOT_RESOLVED|ERR_NETWORK|ENOTFOUND|ECONNREFUSED|could not resolve host/i.test(text)) return true
  return (e.code === -32603 || e.code === -32000 || e.code === -32002) && /network|rpc endpoint|timed? ?out|unreachable|connection/i.test(text)
}

/** Text for a failed on-chain action: the plain RPC help when the wallet's RPC is the problem, otherwise the normal message. */
export function explainTxErrorText(err: unknown, chain?: { name: string; rpcUrl: string; chainId: number }): string {
  return isWalletRpcError(err) ? walletRpcHelp(chain) : errorMessage(err)
}

const isArcChainId = (id: string): boolean => id === ARC.chainIdHex.toLowerCase() || id === String(ARC.chainId)

/** Before sending: make sure the wallet is on Arc Testnet (5042002). Asks the wallet to switch once, then re-checks. */
export async function ensureArcChain(provider: Eip1193Provider): Promise<void> {
  if (isArcChainId(await walletChainId(provider))) return
  await switchWalletChain(provider, { chainIdHex: ARC.chainIdHex, name: ARC.name, rpcUrl: ARC.rpcUrl, rpcUrls: ARC.rpcUrls, explorerUrl: ARC.explorerUrl, nativeCurrency: ARC.nativeCurrency })
  if (!isArcChainId(await walletChainId(provider))) throw Object.assign(new Error(WRONG_CHAIN_HELP), { code: 'WRONG_CHAIN' })
}

export function errorMessage(err: unknown): string {
  const e = err as { code?: number; message?: string; shortMessage?: string }
  const text = (e && (e.shortMessage || e.message)) || ''
  if (e && (e.code === 4001 || (e.code === -32603 && /reject|denied/i.test(text)) || /user (rejected|denied)|rejected the request/i.test(text))) return 'You rejected the request in your wallet. Nothing was sent.'
  if (/insufficient funds|exceeds (the )?balance|gas required exceeds/i.test(text)) return 'Not enough gas. Get test USDC on the Faucet page and try again.'
  if (/transfer amount exceeds balance|insufficient balance/i.test(text)) return 'Your balance is too low for this amount.'
  if (/exceeds allowance|insufficient allowance/i.test(text)) return 'The token approval is missing or too small. Approve it first, then try again.'
  if (/network request failed|failed to fetch|fetch failed/i.test(text)) return 'Network problem. Check your connection and try again.'
  return text || 'Something went wrong.'
}
