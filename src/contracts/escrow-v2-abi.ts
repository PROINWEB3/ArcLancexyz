import { parseAbi } from 'viem'

/**
 * Interface of ArcLanceEscrowV2 (contracts/ArcLanceEscrowV2.sol).
 *
 * Money flow
 *  - createEscrow pulls the sum of all milestone amounts from the client (approve the exact total first).
 *  - The freelancer calls markDelivered. The client then has a 10 day review window to approve or dispute.
 *  - If the client does nothing for 10 days, anyone may release the payment to the freelancer.
 *  - A Funded milestone the freelancer never delivers can be refunded by the client after deliveryDays.
 *  - A payout that fails (for example a blocked address) is credited to claimable and withdrawn with claim().
 *
 * Milestone status values: 0 Funded, 1 Delivered, 2 Approved, 3 Released, 4 Disputed, 5 Refunded.
 */
export const ESCROW_V2_ABI = parseAbi([
  'struct MilestoneInput { uint256 amount; string description; }',
  'struct Milestone { uint256 amount; string description; uint8 status; uint64 deliveredAt; string deliveryNote; uint64 approvedAt; uint64 finishedAt; uint64 disputedAt; }',
  'struct EscrowInfo { address client; address freelancer; address arbiter; address token; string title; uint256 totalAmount; uint256 releasedAmount; uint64 createdAt; uint32 deliveryDays; uint8 milestoneCount; uint8 finishedCount; bytes32 invoiceRef; uint256 agentId; bool linkAgent; bool reputationPosted; }',
  'function createEscrow(address freelancer, address token, string title, MilestoneInput[] milestones, uint32 deliveryDays, bytes32 invoiceRef, bool linkAgent, uint256 agentId) returns (uint256 id)',
  'function markDelivered(uint256 id, uint8 index, string note)',
  'function approveMilestone(uint256 id, uint8 index)',
  'function releaseMilestone(uint256 id, uint8 index)',
  'function disputeMilestone(uint256 id, uint8 index, string reason)',
  'function refundUndelivered(uint256 id, uint8 index)',
  'function expireDispute(uint256 id, uint8 index)',
  'function claim(address token, address to)',
  'function postReputation(uint256 id) returns (bool)',
  'function escrowCount() view returns (uint256)',
  'function getEscrow(uint256 id) view returns (EscrowInfo)',
  'function getMilestone(uint256 id, uint8 index) view returns (Milestone)',
  'function escrowIdsOf(address account, bool asClient) view returns (uint256[])',
  'function escrowCountOf(address account, bool asClient) view returns (uint256)',
  'function escrowIdsPage(address account, bool asClient, uint256 offset, uint256 limit) view returns (uint256[])',
  'function claimable(address account, address token) view returns (uint256)',
  'function arbiter() view returns (address)',
  'event EscrowCreated(uint256 indexed id, address indexed freelancer, bytes32 indexed invoiceRef, address client, address token, uint256 total, uint8 milestones)',
  'event MilestoneReleased(uint256 indexed id, uint8 index, uint256 amount)',
  'event PayoutDeferred(address indexed account, address indexed token, uint256 amount)',
  'event ReputationPosted(uint256 indexed id, uint256 indexed agentId, int128 value, string outcome)',
  'event ReputationSkipped(uint256 indexed id, uint256 indexed agentId)',
])

export const MILESTONE_STATUS_V2 = ['Funded', 'Delivered', 'Approved', 'Released', 'Disputed', 'Refunded'] as const

/** Days the client has to approve or dispute after delivery. Matches REVIEW_WINDOW in the contract. */
export const REVIEW_WINDOW_DAYS = 10
/** Jobs below this total (6 decimals, so 5 USDC or EURC) do not earn a reputation entry. */
export const MIN_REPUTATION_UNITS = 5_000_000n
