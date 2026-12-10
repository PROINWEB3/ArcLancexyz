# ArcLance P2P v2: design (hash-only, no free text)

Status: proposal for review. Nothing in this document is built or deployed. The v1 P2P contract (`ArcLanceP2P`) stays untouched.

## 1. Why

The v1 contract stores free text on a public chain: `paymentDetails` (up to 500 characters) in every ad, `paymentReference` (up to 100) in every paid order, and `reason` (up to 280) in every dispute, each also emitted in an event. On the live Arc Testnet deployment all 8 ads hold names, phone numbers or account-number-like strings. That data can never be removed from a chain.

Goal of v2: personal and payment data cannot be written, even by mistake. The contract accepts only addresses, token amounts, small enums and 32-byte hashes.

## 2. What changes

| v1 field | v2 field | Why |
| --- | --- | --- |
| `string currency` ("PKR", ...) | `uint8 currency` (index into a fixed list set at deploy, for example 0 PKR, 1 INR, 2 BDT, 3 NGN) | No text. The list is a constant in the contract. |
| `string paymentDetails` | `bytes32 detailsCommit` = keccak256("arclance-p2p-v1" + salt + details) | Details stay off chain. The salt is random, 32 bytes, kept by the seller. |
| `string paymentReference` (markPaid) | `uint8 paidMethod` (0 bank, 1 mobile wallet, 2 cash, 3 other) | The buyer's proof stays off chain. |
| `string reason` (openDispute) | `uint8 reasonCode` (0 payment not received, 1 wrong amount, 2 details did not work, 3 no response, 4 other) | The arbiter gets the story off chain. |
| `paymentMethods` bitmask, `paymentWindowMinutes`, limits, price | unchanged | Not personal data. |

Events carry the same fixed-size values. There are no `string` or `bytes` parameters anywhere in the contract, so free text cannot reach calldata or logs.

## 3. Off-chain exchange of the details

The contract never sees the details. The seller keeps `{details, salt}` in their browser. After an order exists, the seller sends a details package (order number, details, salt) to the counterparty through any channel they already use (copy and paste, phase 1). The counterparty recomputes the hash and compares it with the ad's `detailsCommit`. A mismatch means the details are not what the seller committed to, and the order should not be paid.

Phase 2 (separate branch, only after this design is approved): an encrypted wallet-to-wallet channel, for example XMTP, so strangers can exchange the package without an existing chat. It changes nothing in the contract.

## 4. Safety fixes included in the same version

These come from the escrow v2 review and are cheap to include now:

- The arbiter can never be the buyer or the seller of the order it rules on (checked when the order is created and again when it rules).
- A dispute that nobody decides within 30 days can be settled by anyone as a 50/50 split, so funds cannot be locked forever by an absent arbiter. The tradeoff (a stalling party can hope for the split) is documented in the UI.
- Payouts that fail because a token address is blocked are credited to a claimable balance, and the owner of that balance can claim to another address, so one blocked address cannot lock an order.
- `renounceOwnership` is disabled. Two-step ownership. The owner can pause only the creation of new ads and orders, never touch locked funds.
- Seller statistics (completed, total, disputed) stay as on-chain counters.

## 5. Interface (summary, not code)

- `createAd(side, currency, amount, price, minLimit, maxLimit, paymentMethods, paymentWindowMinutes, detailsCommit)`
- `createOrder(adId, amount)`
- `markPaid(orderId, paidMethod)`
- `confirmPayment(orderId)`
- `cancelAd(adId)`, `cancelOrder(orderId)`
- `openDispute(orderId, reasonCode)`, `resolveDispute(orderId, releaseToBuyer)`, `expireDispute(orderId)`
- `claim(token, to)`
- views: `getAd`, `getOrder`, `orderIdsOf`, `sellerStats`, `arbiter`, paged lists

Validation: `detailsCommit` must be non-zero; every enum must be in range; no other input is stored.

## 6. Migration

- v1 is immutable and stays on chain. The app archives v1 ads (shows only id, amount, status and a Cancel button to their owner) and never displays their text.
- The app reads both contracts. New ads go to v2 only. Open v1 orders can be finished on v1.
- No data is migrated. Sellers re-publish their ads on v2.

## 7. Risks and decisions for you

| Topic | Choice proposed |
| --- | --- |
| A brute-forced hash | A random 32-byte salt per ad makes guessing a phone number infeasible. A lost salt means the ad must be re-published. |
| Seller loses the browser data | The explicit "Export private details" file is the backup. It is never part of the invoice backup. |
| Buyer cannot reach the seller | Phase 1 needs an existing channel. Phase 2 (XMTP) is a separate, approved-first change. |
| Currency list | Fixed at deploy. A new currency needs a new version. |
| Arbiter | Owner equals arbiter is acceptable on testnet only. Mainnet needs separate keys and a multisig arbiter. |

## 8. Tests planned for the contract

- No function accepts `string` or `bytes`. A test reads the ABI and fails if one is added.
- Every enum is rejected out of range. A zero commit is rejected.
- Full order flows: create, pay, confirm, cancel, expire, dispute, expired dispute split, blocked recipient claim.
- Arbiter conflict at creation and at ruling. Renounce disabled. Pause scope.
- Fuzz on amounts, limits and time. Invariant: contract balance is at least the locked ad and order amounts plus all claimable credits.

## 9. Approval needed before building

1. Approve the field changes in section 2.
2. Approve including the safety fixes in section 4.
3. Confirm that the build happens on a separate branch with the usual review before any deployment.
