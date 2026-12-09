# ArcLance V2 contracts: design doc

## 1. Metadata

- Status: Approved by you, with the ten changes below applied (revision 2)
- Target chain: Arc Testnet (chain ID 5042002). No mainnet code or config.
- Toolchain: Solidity 0.8.28, Foundry, OpenZeppelin 5.6.1 (already in the project), EVM target Cancun
- Contracts: `ArcLanceInvoicePay` (new), `ArcLanceEscrowV2` (new, for new jobs only)
- Existing contracts are untouched: V1 escrow `0xae2eca889198f06b808a043430e94bf062d38c61`, P2P `0xc1fe0448bfbdfaf1beace88f3a4b6275c2afcb4e`
- Reviews: Design (you), Security review (full), Ops (section 12)

## 2. Changes in this revision

| # | Your request | Where handled |
| --- | --- | --- |
| 1 | 10-day review window, then the freelancer can claim; client cannot reclaim after delivery | 11 (`REVIEW_WINDOW`, `claimAfterReview`) |
| 2 | Invoice ID commits to payee, token, amount; app matches all three; say what is allowed | 10, 23 |
| 3 | Gas cap on registry call, enough gas left, agent ownership checked at write time | 11 (`_tryPostReputation`) |
| 4 | Blacklist fallback | 11 (`PayoutDeferred`, `claim`) |
| 5 | Arbiter conflict checked at creation and resolution; owner = arbiter flagged | 5, 11, 16 |
| 6 | 30-day expiry, 50/50 split, stalling tradeoff | 11, 19 |
| 7 | 5 token reputation minimum as immutable constant | 11 (`MIN_REPUTATION_AMOUNT`) |
| 8 | Smart wallets and paymaster on Arc Testnet | 22 |
| 9 | Onramp key is a server secret | 22 |
| 10 | Security headers and host | 22 |

## 3. Goals and non-goals

Goals
1. A client pays an invoice and ArcLance marks it Paid on its own, on any device, by reading chain events that match the invoice's payee, token and amount.
2. Escrow jobs carry the invoice reference, so an invoice can be In escrow, then Paid.
3. Finished escrow jobs write a verifiable reputation entry to the Arc ERC-8004 registry for the freelancer's agent, posted by the escrow contract itself.
4. No funds can be stuck forever: undelivered work refunds the client, a silent client cannot block payment, an ignored dispute expires, a blacklisted payee cannot lock an escrow.
5. Smart-account (passkey) users can pay with one batched operation (approve and pay).

Non-goals
- Platform fee, swaps, cross-chain payments, subscriptions
- Upgradeability, any admin withdrawal of user funds
- Client star ratings (subjective and easy to spam)
- Mainnet deployment (you deploy and review that yourself)
- A server database for invoices (invoice text stays in the browser, payment truth comes from the chain)
- Partial or repeated payment of one invoice through `ArcLanceInvoicePay` (see section 10)

## 4. Requirements

Functional
- F1 `payInvoice` moves USDC or EURC straight from payer to payee, exactly once per invoice ID, and emits an event with payee, token, amount and reference.
- F2 Whether an invoice ID is paid is readable onchain.
- F3 Escrow V2 stores the invoice reference and an optional agent ID.
- F4 Escrow V2 supports milestones, delivery, approval, release, dispute, review-window claim, undelivered refund, dispute expiry and deferred payouts.
- F5 When every milestone of an escrow is finished and the job is large enough, one feedback entry is posted for the freelancer's agent.

Security (testable)
- S1 `ArcLanceInvoicePay` never holds a token balance after any call.
- S2 Escrow V2 token balance is at least the sum of live milestones (Funded, Delivered, Approved, Disputed) plus all deferred claims.
- S3 No call by any role moves escrowed funds to anyone except the freelancer or client of that escrow (a deferred claim can be redirected only by the account it was credited to).
- S4 A revert, out-of-gas or hostile answer from the reputation registry can never block or reduce a payout.
- S5 The arbiter cannot resolve a dispute on an escrow where it is the client or the freelancer.
- S6 A milestone pays out at most once.
- S7 Pausing never blocks existing escrows from finishing.
- S8 After delivery is marked, the client has no path to take the funds back except a dispute inside the review window.

## 5. Terminology and actors

- Invoice reference (`ref`): 32 bytes, the app uses `keccak256` of the invoice number text.
- Invoice ID: `keccak256(abi.encode(chainid, contractAddress, payee, token, amount, ref))`. It commits to the invoice terms, so a payment with different terms has a different ID and never marks this invoice paid.
- Agent ID: the freelancer's ERC-8004 identity NFT in the Arc IdentityRegistry.
- Review window: 10 days after `markDelivered`.

| Actor | Trust | Can do |
| --- | --- | --- |
| Client / payer (EOA or passkey smart account) | untrusted | Pay invoices, create and fund escrows, approve, dispute inside the review window, refund undelivered |
| Freelancer / payee | untrusted | Receive payments, mark delivered, claim after the review window |
| Arbiter | semi-trusted | Resolve disputed milestones only |
| Owner | trusted | Set arbiter, pause and unpause new escrow creation, two-step ownership transfer |
| Anyone | untrusted | Release approved or expired-review milestones (pays the freelancer), expire stale disputes, retry a reputation post |
| ERC-8004 registries | trusted for data, not for liveness | Store identity and feedback |

Roles at deploy: owner and arbiter are both your test wallet `0xca56f8482b2b242427ce6e1fb0e8c5591baf06b1`. **Owner = arbiter is a single point of trust. That is acceptable on testnet only.** Before any mainnet use, they must be separate keys, with the arbiter being a multisig or a dedicated dispute service.

## 6. Language and runtime

- Solidity 0.8.28 (checked arithmetic), Cancun EVM, as in `foundry.toml`.
- Arc specifics: only the ERC-20 interface of USDC (6 decimals) is used. No `payable`, no `msg.value`, no native balance reads. USDC and EURC can block addresses, which is handled in section 11.
- Base code: OpenZeppelin `Ownable2Step`, `Pausable`, `ReentrancyGuard`, `SafeERC20`, `Strings`.

## 7. Execution model

Every function is atomic. State is updated before each external call. Funds-moving functions are `nonReentrant`. The only call into a non-token contract is the reputation registry, made last, inside `try/catch` with a gas cap.

## 8. Standards and interfaces

- ERC-20: USDC `0x3600000000000000000000000000000000000000`, EURC `0x89B50855Aa3bE2F677cD6303Cec089B5F319D72a`
- ERC-8004 (Draft) on Arc Testnet: IdentityRegistry `0x8004A818BFB912233c491871b3d84c89A494BD9e`, ReputationRegistry `0x8004B663056A597Dffe9eCcC1965A193B7388713`
  - Used: `ownerOf(agentId)` and `giveFeedback(agentId, value, valueDecimals, tag1, tag2, endpoint, feedbackURI, feedbackHash)`. The registry rejects feedback from the agent owner or an approved operator, which is why the escrow contract (neither) is the submitter.
  - The exact registry ABI is read from the live contracts before writing code. If it differs from the draft spec, this doc and the interface are updated first.
- Smart-account payers: contracts use `msg.sender` only, never `tx.origin`.

## 9. Architecture and flow of funds

```mermaid
sequenceDiagram
    participant C as Client
    participant P as ArcLanceInvoicePay
    participant F as Freelancer
    participant E as ArcLanceEscrowV2
    participant R as ERC-8004 Reputation
    C->>P: payInvoice(payee, token, amount, ref)
    P->>F: transferFrom(client to freelancer)
    P-->>C: event InvoicePaid
    C->>E: createEscrow(..., ref, agentId)
    F->>E: markDelivered (10 day review starts)
    C->>E: approve (or silence)
    E->>F: transfer, or credit a deferred claim
    E->>R: giveFeedback (last milestone, capped gas, try/catch)
```

| Step | Who moves what | Invariant |
| --- | --- | --- |
| payInvoice | payer to payee directly | Contract balance unchanged, one payment per invoice ID |
| createEscrow | client to escrow, total | Balance rises by exactly the sum of milestones |
| release / claim after review | escrow to freelancer, one milestone | Status moves to Released once |
| refund / dispute to client | escrow to client | Status moves to Refunded once |
| expireDispute | escrow to both parties, half each | Status moves to Released once, parts sum to the milestone amount |
| payout fails (blocked recipient) | none; amount credited to `claimable` | Milestone still finishes once; funds stay in the contract until claimed |
| claim | escrow to an address chosen by the credited account | Credit set to zero before transfer |

Resting state: `ArcLanceInvoicePay` holds nothing. Escrow V2 holds only live milestone funds and deferred claims (S2).

## 10. ArcLanceInvoicePay

No owner, no pause, no upgrade, no admin. It never holds funds, so there is no privileged key to protect.

Storage: `address immutable usdc`, `address immutable eurc`, `mapping(bytes32 invoiceId => bool) paid`.

| Function | Caller | State | Event | Reverts |
| --- | --- | --- | --- | --- |
| `payInvoice(address payee, address token, uint256 amount, bytes32 ref, string note)` | anyone | `paid[invoiceId] = true` | `InvoicePaid(bytes32 indexed invoiceId, address indexed payee, address indexed payer, address token, uint256 amount, bytes32 ref, string note)` | token not USDC or EURC, payee zero or equal to caller, amount zero, note over 140 bytes, invoice already paid, transfer failure |

Reads: `paid(invoiceId)`, `invoiceIdOf(payee, token, amount, ref)`.

Rules, stated plainly:
- **Exact payment only.** The payer pays exactly `amount`, the invoice's full amount. There is no separate pay amount.
- **Partial payments are not allowed** in this contract. For instalments, create several invoices or use escrow milestones.
- **Duplicate payments are not allowed.** The second call for the same invoice ID reverts, so a client who clicks twice or two people try to pay cannot double-pay.
- **Overpayment is not possible**, for the same reason.
- A third party may pay someone else's invoice. The event records the real payer, and the payee still receives exactly the invoice amount.
- A wrong token or wrong amount produces a different invoice ID, so it can never mark the invoice paid. The app also checks the event's payee, token and amount against its own record before showing Paid.
- If the payee is blocked by USDC or EURC, the transfer reverts and the payer keeps their money. Nothing is locked.

## 11. ArcLanceEscrowV2

Constants: `MAX_MILESTONES = 5`, `MAX_DELIVERY_DAYS = 180`, `REVIEW_WINDOW = 10 days`, `DISPUTE_TIMEOUT = 30 days`, `MIN_REPUTATION_AMOUNT = 5_000_000` (5 USDC or EURC at 6 decimals, an immutable constant, not a setting), `FEEDBACK_GAS = 250_000`, `FEEDBACK_GAS_RESERVE = 50_000`, `MAX_MILESTONE_AMOUNT = type(uint96).max`.

Immutables: `usdc`, `eurc`, `identityRegistry`, `reputationRegistry`.

Storage
- `_arbiter`, `_escrowCount`, `_escrows[id]`, `_milestones[id][i]`, `_clientEscrowIds`, `_freelancerEscrowIds`
- `claimable[account][token]` (deferred payouts)
- EscrowInfo: client, freelancer, token, title, totalAmount, releasedAmount, createdAt, deliveryDays, milestoneCount, finishedCount, invoiceRef, agentId, linkAgent, reputationPosted
- Milestone: amount, description, status, deliveredAt, deliveryNote, approvedAt, finishedAt, disputedAt
- Status: Funded 0, Delivered 1, Approved 2, Released 3, Disputed 4, Refunded 5

Roles

| Role | Holder at deploy | Permissions |
| --- | --- | --- |
| owner (two-step) | your test wallet | `setArbiter`, `pause`, `unpause`, ownership transfer |
| arbiter | your test wallet | `resolveDispute` |

The owner cannot move user funds, change tokens or registries (immutable), or stop existing escrows from finishing (S7).

State machine
- Funded to Delivered: freelancer, any time before the client refunds.
- Funded to Refunded: client, only after `createdAt + deliveryDays` (`refundUndelivered`).
- Delivered to Approved: client.
- Delivered to Disputed: client, **only before `deliveredAt + REVIEW_WINDOW`**.
- Delivered to Released: after `deliveredAt + REVIEW_WINDOW` if the client did neither (`claimAfterReview`). Callable by anyone, always pays the freelancer.
- Approved to Released: anyone, immediately.
- Disputed to Released or Refunded: arbiter (`resolveDispute`) or, after 30 days, anyone (`expireDispute`).
- A milestone that is Funded cannot be disputed, because there is nothing delivered to judge. A Delivered or Approved milestone has no client reclaim path (S8): the client's only options after delivery are approve or dispute inside the window.

Write functions

| Function | Caller | Notes | Reverts |
| --- | --- | --- | --- |
| `createEscrow(freelancer, token, title, milestones[], deliveryDays, invoiceRef, linkAgent, agentId)` | client, when not paused | Pulls total. Rejects if caller or freelancer is the current arbiter (conflict check 1). If `linkAgent`, requires `ownerOf(agentId) == freelancer` | bad token, zero or self freelancer, title empty or over 100 bytes, 1 to 5 milestones, zero or oversize amount, `deliveryDays` 0 or over 180, arbiter conflict, agent not owned by freelancer |
| `markDelivered(id, i, note)` | freelancer | Funded to Delivered, sets `deliveredAt` | wrong caller or status, bad note |
| `approveMilestone(id, i)` | client | Delivered to Approved | wrong caller or status |
| `releaseMilestone(id, i)` | anyone | Approved, or Delivered and review window over. Pays the freelancer | wrong status, too early |
| `disputeMilestone(id, i, reason)` | client | Delivered only, inside the review window | wrong caller, status or time |
| `refundUndelivered(id, i)` | client | Funded and delivery deadline passed | too early, wrong status |
| `resolveDispute(id, i, toFreelancer)` | arbiter | Re-checks conflict (conflict check 2): reverts if the arbiter is the client or freelancer of this escrow | wrong caller, conflict, status |
| `expireDispute(id, i)` | anyone | After 30 days: freelancer gets half (rounded down), client the rest. Only the freelancer's half counts toward `releasedAmount` | too early, status |
| `claim(token, to)` | any account with a credit | Pays the caller's whole credit to `to` (may be a different address). Zeroes the credit first | no credit, `to` is zero |
| `postReputation(id)` | anyone | Retry for a finished job whose feedback was skipped. Returns whether it posted | not finished, already posted |
| `setArbiter`, `pause`, `unpause` | owner | | zero arbiter |

Payout rule (`_pay(token, to, amount)`): attempt `trySafeTransfer`. If it fails (for example the recipient is blocked), add the amount to `claimable[to][token]` and emit `PayoutDeferred`. The milestone is finished either way, so a blocked payee or client **cannot lock an escrow**. The credited account can call `claim(token, otherAddress)` to take the money to an unblocked address. The same rule covers the expiry split, so a blocked party can no longer make the whole call revert.

Reputation (`_tryPostReputation(id)`), called last when `finishedCount == milestoneCount`:
```
skip unless linkAgent and not yet posted
skip (event) if totalAmount < MIN_REPUTATION_AMOUNT
require gasleft() >= FEEDBACK_GAS * 64 / 63 + FEEDBACK_GAS_RESERVE   // revert whole call if the caller gave too little
// ownership checked at write time, not only at creation:
try identityRegistry.ownerOf(agentId) returns (o) { skip if o != freelancer } catch { skip }
outcome = releasedAmount == total ? "paid" : (releasedAmount > 0 ? "partial" : "refunded")
try reputationRegistry.giveFeedback{gas: FEEDBACK_GAS}(agentId, int128(releasedAmount), 6,
        outcome, tokenSymbol, string.concat("arclance:v2:", id), "", 0x0)
   { reputationPosted = true; emit ReputationPosted } catch { emit ReputationSkipped }
```
- The payout has already happened before this call, so a hostile registry cannot touch it (S4). The forwarded gas is capped at 250,000, and the reserve check means the call cannot be made to skip by starving it: a caller who supplies too little gas just reverts and retries.
- Eligibility uses the job's total size, so a large job that is fully refunded still records an honest "refunded" entry.

Events: `EscrowCreated(uint256 indexed id, address indexed freelancer, bytes32 indexed invoiceRef, address client, address token, uint256 total, uint8 milestones)`, `MilestoneDelivered`, `MilestoneApproved`, `MilestoneReleased(id, index, amount)`, `MilestoneDisputed`, `MilestoneRefunded(id, index, amount)`, `DisputeResolved`, `DisputeExpired`, `PayoutDeferred(account, token, amount)`, `Claimed`, `ArbiterUpdated`, `ReputationPosted`, `ReputationSkipped`.

## 12. Deployment and initialization

- Deployed from the Arc Studio testnet deployer wallet. Your wallet is passed as owner and arbiter. No funds or roles stay on the deployer.
- `ArcLanceInvoicePay(usdc, eurc)`
- `ArcLanceEscrowV2(owner, usdc, eurc, arbiter, identityRegistry, reputationRegistry)`
- A rehearsal on a fork of Arc Testnet runs before the live deploy.
- After deploy: addresses go into `.env.example`, `src/config/chain-config.ts`, the README and the docs page.

## 13. Upgradeability

None. Both contracts are immutable. A new version is a new address. The app reads old and new contracts side by side (V1 is handled the same way).

## 14. Keys and signing

Only your wallet holds owner and arbiter. No signatures are verified in these contracts. Passkey smart accounts call the same functions as normal wallets.

## 15. Security considerations

| Vulnerability | Applicable | Mitigation |
| --- | --- | --- |
| Reentrancy | Yes | Effects before interactions, `nonReentrant` on fund-moving functions, registry call last |
| Access control | Yes | Explicit caller checks per function |
| Overflow | No (0.8.x) | No `unchecked` planned; amounts capped at `uint96` |
| Unchecked external call | Yes | `SafeERC20`, `trySafeTransfer` for payouts, `try/catch` for registries |
| Fee-on-transfer tokens | No | Tokens fixed to USDC and EURC |
| Signature replay | N/A | No signatures |
| Front-running | Low | Client cannot dispute after Approved, and the dispute window is fixed, so approval cannot be front-run |
| Oracle / flash loan | N/A | No price inputs |
| Denial of service | Yes | Max 5 milestones, no unbounded loops, pull-based fallback for blocked recipients |
| Delegatecall / proxy | N/A | No proxy |
| Timestamp | Yes | Day-scale timers only |
| Approval persistence | Yes | The app approves the exact amount |
| Centralization | Yes | Owner and arbiter cannot take funds; arbiter cannot judge its own case; 30-day expiry removes the arbiter as a single point of failure |
| Gas griefing on registry call | Yes | Cap on forwarded gas, reserve check, retry function |
| Reputation farming (self-dealing) | Yes | Known limit: someone can run an escrow between their own two wallets. Mitigations: 5 token minimum, only escrow-posted feedback is meant to be read, the app shows distinct client counts. Not fully solvable onchain. |
| Blocked recipient | Yes | Deferred payout plus `claim` to a new address (section 11) |
| ERC-8004 is Draft | Yes | Isolated behind `try/catch` |
| Arbiter conflict | Yes | Checked at creation and at resolution |

## 16. Trust model and threat analysis

| Actor | Worst case if compromised | Mitigation | Detection |
| --- | --- | --- | --- |
| Owner key | Pause new escrows; set a hostile arbiter for NEW escrows | Cannot touch funds; each escrow keeps the arbiter it was created with, so a swap cannot touch open disputes; renouncing ownership is disabled; two-step ownership | `ArbiterUpdated`, `Paused` |
| Arbiter key | Rule disputed milestones unfairly | Limited to Disputed milestones; cannot judge cases it is a party to | `DisputeResolved` |
| Owner = arbiter (same wallet) | One key can both appoint and act as the judge | **Testnet only.** Mainnet needs separate keys and a multisig arbiter | n/a |
| Registry (Circle) | Wrong or missing feedback | Cannot affect funds (S4) | `ReputationSkipped` |

## 17. Emergency response

`pause` stops only new escrows (S7). There is no way to seize or freeze existing funds, on purpose. Invoice payments cannot be paused (no admin). Playbook: pause, tell users, rotate arbiter, deploy a new version if needed.

## 18. Failure scenarios

- Freelancer never delivers: client waits for `deliveryDays`, then `refundUndelivered`.
- Freelancer delivers and the client goes silent: after 10 days anyone calls `releaseMilestone`, the freelancer is paid. The client has no reclaim.
- Freelancer delivers junk: the client has 10 days to dispute. After that the money goes to the freelancer.
- Freelancer marks delivered at the last second to block a refund: the client can still dispute inside the window.
- Arbiter disappears: after 30 days anyone calls `expireDispute`, funds split half and half.
- Freelancer or client blocked by USDC: their payout is credited to `claimable`, the escrow finishes, and they `claim` to another address. A blocked invoice payee makes `payInvoice` revert and the payer keeps their money.
- Registry down or hostile: payout succeeds, `ReputationSkipped` is emitted, `postReputation` can retry later.
- Caller supplies too little gas on the last milestone: the call reverts and can be retried.

## 19. Priorities and tradeoffs

| Decision | Alternative rejected | Why |
| --- | --- | --- |
| Separate `ArcLanceInvoicePay` with no admin | Direct payments inside the escrow | Zero custody, zero keys |
| Invoice ID commits to payee, token, amount, ref | Reference only | A wrong-amount or wrong-token payment can never count as the invoice |
| Exact, one-time invoice payment | Allow partial and repeat payments | Simple to verify and no double-pay; instalments use separate invoices or milestones |
| Event-based paid detection | Onchain invoice registry with stored terms | Cheaper, nothing to sync |
| Escrow posts the feedback | Let parties post their own | Self-posted feedback is trivially fake |
| 10-day review window then freelancer claim | Client can reclaim any time | A silent client could otherwise hold the freelancer's pay forever |
| No dispute before delivery | Dispute from Funded as in V1 | Nothing to judge yet; the client has the delivery-deadline refund |
| 50/50 split on dispute expiry | Refund client or pay freelancer | Neutral when nobody can tell who is right. **Stalling tradeoff:** a client who disputes a good delivery can hope the arbiter never answers and walk away with half after 30 days. Defence: arbiter is expected to respond inside 30 days; the arbiter duty is the owner's job; the 30-day period is a constant that a new version can shorten. |
| Deferred payout on a blocked recipient | Revert the whole call | A blocked party cannot lock an escrow |
| Reputation minimum is a constant | Owner-set parameter | Nobody, including the owner, can change what counts |
| New contracts, V1 left alone | Replace V1 in the app | Live V1 escrows cannot be migrated |

## 20. Testing strategy

- Foundry unit tests for every function, revert and event; fuzz on amounts, milestone counts and time; invariant tests for S1, S2 and S6.
- Mock registries: normal, reverting, gas-burning, wrong owner. A mock token that can block addresses, to test the deferred payout.
- Rehearsal on a fork of Arc Testnet against the real registries, including a real agent registration and `giveFeedback`.
- Slither, plus a full security review before deploy (up to three fix rounds).
- Frontend tests for invoice matching and pay links, and a clean `bun run check`.
- Run: `forge test`, `bun run test:swap`, `bun run check`.

## 21. Libraries

| Library | Version | Already used | Notes |
| --- | --- | --- | --- |
| OpenZeppelin Contracts | 5.6.1 | Yes | `Ownable2Step`, `Pausable`, `ReentrancyGuard`, `SafeERC20`, `Strings` |
| forge-std | existing | Yes | tests only |

## 22. App changes, and answers to your three platform questions

**Smart wallets and paymaster on Arc Testnet (your item 8): supported.** Circle's docs list Arc Testnet for modular (passkey) wallets, with the `/arcTestnet` transport path, and Circle's gas sponsorship and paymaster pages list Arc Testnet as supported. I could not exercise a real passkey operation, because that needs your Circle Client Key and a browser. So the code ships behind a switch: with `VITE_CLIENT_KEY` set it runs, and without it the passkey option is hidden and nothing else changes. I will tell you plainly in the PR if a live check shows a problem.

**Onramp key (your item 9): it is a server-side secret.** It must never be in browser code, so a static site cannot hold it. The app is already on Vercel and already has serverless functions (`api/chat.js`, `api/stablefx.js`), so I add one more: `api/onramp.js`. It mints sessions. Because serverless functions share no memory, the wallet-signature check uses a short-lived signed nonce (HMAC with a server secret) instead of an in-memory list. Passkey smart accounts are verified through the chain (ERC-1271 and ERC-6492). Variables: `CIRCLE_API_KEY` (testnet key for sandbox), `ONRAMP_SESSION_SECRET`, `ONRAMP_API_BASE_URL`, `VITE_ONRAMP_WIDGET_BASE_URL`, all server-side except the widget URL. All go in `.env` locally and in Vercel's environment settings. Honest limit: in Circle's sandbox, test deposits do not land on Arc Testnet (bank test deposits land on Ethereum), and card payments need a mainnet key and approved business verification. So on testnet the onramp shows the flow only, and the button is off unless you enable it. Passkey login and the faucet cover testnet funding.

**Security headers (your item 10): the site is on Vercel** (response header `server: Vercel`, and a `vercel.json` is present), not GitHub Pages. Headers can be set in `vercel.json`. I add `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` (with `publickey-credentials-get` and `publickey-credentials-create` allowed for passkeys), and a Content-Security-Policy in report-only mode first, because the page uses inline click handlers.

Other app changes
1. Invoices: pay links carry the invoice reference. The app reads `InvoicePaid` and escrow events and sets Pending, In escrow or Paid only when payee, token and amount match. "Mark Paid" stays as a manual fallback. Escrow-bound invoices show In escrow when a matching escrow is created, and Paid when its released total equals the invoice amount. Several matching escrows for one invoice are not blocked onchain (that would let a stranger grief a freelancer's reference), so the app counts one and flags the extra.
2. Reputation: a profile card registers the freelancer's ERC-8004 agent and links it to new escrows, and shows verified jobs, volume and distinct clients.
3. Client checkout: passkey wallet with sponsored gas, approve and pay in one batched operation.
4. Quick fixes: FAQ wording, mainnet wording, canonical URL to `www`, `robots.txt`, `sitemap.xml`, `og:image`, headers, an Escrow section in the docs, contract addresses in the docs.

Credentials: Circle Client Key (passkey domain set to your site hostname), Circle API key, entity-free. Keys go in `.env` only, never in chat.

## 23. Delivery

A new branch in your repository and a pull request. Nothing is pushed to `main`. I do not change your live site. Contract deploys are to Arc Testnet only.

## 24. Worked example

Invoice INV-007, 250 USDC, escrow-protected, two milestones (100 and 150).
1. Freelancer shares `/pay/<wallet>/250/Logo?inv=INV-007&escrow=1`.
2. Client signs in with a passkey and, in one operation, approves and calls `createEscrow` with `ref = keccak256("INV-007")`. App shows INV-007 as In escrow.
3. Freelancer delivers milestone 0. The client approves. Anyone releases. Same for milestone 1.
4. On the last release the escrow posts feedback for the agent (`paid`, `usdc`, 250). App shows INV-007 as Paid and the freelancer's profile gains one verified job.
5. Alternative: the client goes silent after delivery. After 10 days anyone releases and the freelancer is paid.

## 21. As built, review outcome and deployment

**Deployed on Arc Testnet (chain 5042002), from the platform deployer, owner and arbiter set to the test wallet 0xcA56F8482b2B242427ce6e1fB0E8c5591BAF06b1:**

| Contract | Address | Block |
| --- | --- | --- |
| ArcLanceInvoicePay | 0xc449aa97457daeb15f2b34c73657b55dbf248342 | 76090023 |
| ArcLanceEscrowV2 | 0x957ad62cffe6038845a09506b18452320544950a | 76090035 |

Constructor wiring was read back from the chain: owner, arbiter and reputation registry match.

**Changes made during review (three rounds, 142 Foundry tests, Slither clean of High findings):**

- `renounceOwnership` is disabled. Renouncing while paused would have switched off new escrows for good.
- The arbiter is snapshotted per escrow at creation. `setArbiter` only affects later escrows.
- Registry lookups (`ownerOf`, `giveFeedback`) use low-level calls with fixed gas caps and strict reply checks (exactly 32 bytes, valid address). A hostile or broken registry cannot revert or starve a payout. The constructor requires both registries to have code.
- Paged history getters (`escrowCountOf`, `escrowIdsPage`, limit capped at 100).
- Custom errors carry context (token, escrow, status, deadline).

**Known and accepted:**

- **Issuer freeze of the contract address.** All escrow money of one token sits at one address. If the issuer of USDC or EURC blocked the escrow contract itself, every payout would be deferred and `claim` would fail too. Deferred credits protect against a blocked recipient, not a blocked escrow. Mitigation is operational: coordinate with the issuer, and keep testnet and mainnet amounts modest until an independent review.
- **Event order.** Lifecycle events are emitted after the token transfer inside the same transaction. Token logs therefore appear just before ArcLance's own event. Harmless for the app; noted for indexers.
- **Owner = arbiter** is a single point of trust. Testnet only.
- **Delivery is allowed until the client actually refunds.** A freelancer can deliver late, but then the client's 10 day review window applies as normal.
- **Registry summary is an average.** `getSummary` returns the average value, so the app computes volume as average times count.

