import { getAddress, isAddress } from 'viem'
import { ARC, ESCROW_V2_ADDRESS, IDENTITY_REGISTRY_ADDRESS, REPUTATION_REGISTRY_ADDRESS } from '../config/chain-config'
import { IDENTITY_ABI, REPUTATION_ABI } from '../contracts/erc8004-abi'
import { ESCROW_V2_ABI } from '../contracts/escrow-v2-abi'
import { encodeCall, readContract } from './contract'

/**
 * Freelancer reputation from finished escrow jobs, read from the Arc ERC-8004 registry.
 *
 * Only feedback posted by ArcLanceEscrowV2 itself is counted (the registry is asked for that one client address),
 * so a freelancer cannot add entries about themselves. Known limit: someone can still run an escrow between two
 * wallets they own, so ArcLance also shows how many different clients the jobs came from.
 *
 * The registry returns the AVERAGE value of the matching entries, so volume = average x count.
 */
export interface ReputationSummary {
  agentId: bigint
  paidJobs: number
  partialJobs: number
  refundedJobs: number
  /** Total paid out to the freelancer, in 6-decimal base units (USDC and EURC added together). */
  paidVolume: bigint
  distinctClients: number
}

export interface AgentCardInput {
  name: string
  description: string
  payLink: string
}

/** Encodes the registration file as a data: URI so the agent needs no hosting (ERC-8004 allows this). */
export function buildAgentURI(card: AgentCardInput): string {
  const json = {
    type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
    name: card.name.trim().slice(0, 60),
    description: card.description.trim().slice(0, 280),
    services: card.payLink ? [{ name: 'web', endpoint: card.payLink }] : [],
    x402Support: false,
    active: true,
  }
  const bytes = new TextEncoder().encode(JSON.stringify(json))
  let bin = ''
  bytes.forEach((b) => { bin += String.fromCharCode(b) })
  return `data:application/json;base64,${btoa(bin)}`
}

export function encodeRegisterAgent(card: AgentCardInput): `0x${string}` {
  return encodeCall(IDENTITY_ABI, 'register', [buildAgentURI(card)])
}

/** Read the new agent ID out of a registration receipt's logs (Registered event, or the ERC-721 Transfer mint). */
export function agentIdFromLogs(logs: readonly { address?: string; topics?: readonly string[] }[], owner: string): bigint | null {
  const registry = IDENTITY_REGISTRY_ADDRESS.toLowerCase()
  const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
  for (const log of logs) {
    if ((log.address || '').toLowerCase() !== registry || !log.topics || log.topics[0]?.toLowerCase() !== TRANSFER) continue
    if (log.topics.length === 4 && log.topics[2] && BigInt(log.topics[2]) === BigInt(owner)) return BigInt(log.topics[3])
  }
  return null
}

/** True when the wallet owns this agent ID in the identity registry (false for a missing agent). */
export async function ownsAgent(owner: string, agentId: bigint): Promise<boolean> {
  try {
    const o = (await readContract(IDENTITY_REGISTRY_ADDRESS, IDENTITY_ABI, 'ownerOf', [agentId])) as string
    return o.toLowerCase() === owner.toLowerCase()
  } catch {
    return false
  }
}

const AGENT_KEY = (addr: string) => `arclance.agent.${addr.toLowerCase()}`

export function savedAgentId(addr: string): bigint | null {
  try {
    const v = localStorage.getItem(AGENT_KEY(addr))
    return v && /^\d+$/.test(v) ? BigInt(v) : null
  } catch {
    return null
  }
}

export function saveAgentId(addr: string, id: bigint): void {
  try { localStorage.setItem(AGENT_KEY(addr), id.toString()) } catch { /* private mode: the agent still works, it just is not remembered */ }
}

async function summaryFor(agentId: bigint, tag1: string): Promise<{ count: number; value: bigint; decimals: number }> {
  const r = (await readContract(REPUTATION_REGISTRY_ADDRESS, REPUTATION_ABI, 'getSummary', [agentId, [getAddress(ESCROW_V2_ADDRESS)], tag1, ''])) as readonly [bigint, bigint, number]
  return { count: Number(r[0]), value: r[1], decimals: Number(r[2]) }
}

/** Number of different client wallets across the freelancer's V2 escrows (newest 100). */
export async function distinctClientsOf(freelancer: string): Promise<number> {
  if (!ESCROW_V2_ADDRESS || !isAddress(freelancer)) return 0
  const count = (await readContract(ESCROW_V2_ADDRESS, ESCROW_V2_ABI, 'escrowCountOf', [freelancer, false])) as bigint
  if (count === 0n) return 0
  const offset = count > 100n ? count - 100n : 0n
  const ids = (await readContract(ESCROW_V2_ADDRESS, ESCROW_V2_ABI, 'escrowIdsPage', [freelancer, false, offset, 100n])) as readonly bigint[]
  const infos = await Promise.all(ids.map((id) => readContract(ESCROW_V2_ADDRESS, ESCROW_V2_ABI, 'getEscrow', [id])))
  return new Set(infos.map((i) => (i as { client: string }).client.toLowerCase())).size
}

export async function readReputation(agentId: bigint, freelancer: string): Promise<ReputationSummary> {
  const [paid, partial, refunded, clients] = await Promise.all([summaryFor(agentId, 'paid'), summaryFor(agentId, 'partial'), summaryFor(agentId, 'refunded'), distinctClientsOf(freelancer)])
  // average x count, rescaled to 6 decimals
  const volumeOf = (s: { count: number; value: bigint; decimals: number }): bigint => {
    const raw = s.value * BigInt(s.count)
    return s.decimals >= 6 ? raw / 10n ** BigInt(s.decimals - 6) : raw * 10n ** BigInt(6 - s.decimals)
  }
  return {
    agentId,
    paidJobs: paid.count,
    partialJobs: partial.count,
    refundedJobs: refunded.count,
    paidVolume: volumeOf(paid) + volumeOf(partial),
    distinctClients: clients,
  }
}

export const explorerAgentUrl = (agentId: bigint): string => `${ARC.explorerUrl}/token/${IDENTITY_REGISTRY_ADDRESS}/instance/${agentId.toString()}`
