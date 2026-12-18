# ArcLance

ArcLance is a borderless USDC payment platform for freelancers on Arc Testnet: send, receive, swap and bridge stablecoins, create invoices and pay links, and ask the built-in AI assistant for help.

Built with [Arc Studio](https://studio.arc.io)

## Tech stack

- Vite, TypeScript and React (hosts the top-level error boundary)
- The ArcLance interface ported from the original single-page site (plain JavaScript sections in `src/legacy`)
- Wallet detection through EIP-6963
- QR codes drawn in the browser with the MIT-licensed QR Code generator by Project Nayuki (`src/lib/vendor/qrcodegen.ts`; its license text is in `src/lib/vendor/qrcodegen.LICENSE.txt`)

## Development

Prerequisites: Node.js 20+ (or Bun).

```
npm install
npm run dev
npm run build
npm run preview
```

### Network configuration

ArcLance runs on Arc Testnet only (chain ID 5042002). All chain IDs, RPC and explorer URLs, token addresses and contract addresses live in `src/config/chain-config.ts`. Bridging uses Circle CCTP V2 between Arc Testnet and the testnets listed there.

### Environment variables

Copy `.env.example` to `.env`. Every variable is optional.

Only the `VITE_` variables listed below reach the browser, each one on its own. Other variables, including the ones Vercel adds about the build (commit author, commit message, project IDs), are not included in the public script. If you add a new `VITE_` variable, also add it by name to the list in `src/config/chain-config.ts`.

- `VITE_ESCROW_ADDRESS`: address of the milestone escrow contract on Arc Testnet. While empty, the Escrow page shows "Contract not deployed on this network".
- `VITE_P2P_ADDRESS`: address of the P2P contract on Arc Testnet. While empty, the P2P page shows "Contract not deployed on this network".
- `VITE_USERNAME_REGISTRY_ADDRESS` (optional): overrides the username registry. While empty, the app uses the verified registry `0x18B54eCC8D05Da7DD07F4E812063fE739fC8016F` on Arc Testnet. Set it to `none` to turn the registry off, so usernames stay in this browser only.
- `VITE_INVOICE_PAY_ADDRESS`, `VITE_ESCROW_V2_ADDRESS` (optional): override the live Arc Testnet addresses of the invoice payment and escrow v2 contracts.
- `VITE_CLIENT_KEY`, `VITE_CLIENT_URL` (optional): Circle passkey wallet. While the key is empty the "Pay without a wallet app" option stays hidden. The key's Allowed Domain and the Console passkey Domain Name must both be the site hostname.
- `VITE_ONRAMP_ENABLED`, `VITE_ONRAMP_WIDGET_BASE_URL` (optional): show the card purchase button (Circle sandbox on testnet).
- `CIRCLE_API_KEY`, `ONRAMP_NONCE_SECRET`, `ONRAMP_API_BASE_URL`, `ONRAMP_REFERRER_DOMAIN` (optional, server-side only): used by `api/onramp.js` to start a card purchase. The Circle key is a secret and is never sent to the browser.
- `STABLEFX_API_KEY` (optional, server-side only): Circle StableFX sandbox key, format `TEST_API_KEY:<id>:<secret>`. Enables the Swap page. `STABLEFX_ENV` (optional): only `sandbox` is accepted.
- `AI_API_KEY`, `AI_API_URL`, `AI_MODEL` (optional, server-side only): enable the AI service for the assistant. Never prefixed with `VITE_`.
- `PRIVATE_KEY`, `ARBITER_ADDRESS`, `OWNER_ADDRESS`, `USDC_ADDRESS`, `EURC_ADDRESS`, `ARC_TESTNET_RPC_URL` (optional): used only by the contract deploy script, never by the app.

### Contracts on Arc Testnet

All five contracts are verified on the Arc Testnet explorer (full match). The compiler settings, constructor arguments and Standard JSON inputs are in [`verification/VERIFY.md`](verification/VERIFY.md).

| Contract | Explorer link | Status |
| --- | --- | --- |
| UsernameRegistry | [0x18B54e…016F](https://explorer.testnet.arc.io/address/0x18B54eCC8D05Da7DD07F4E812063fE739fC8016F) | current |
| ArcLanceInvoicePay | [0xc449…8342](https://explorer.testnet.arc.io/address/0xc449aa97457daeb15f2b34c73657b55dbf248342) | current |
| ArcLanceEscrowV2 | [0x957a…950a](https://explorer.testnet.arc.io/address/0x957ad62cffe6038845a09506b18452320544950a) | current |
| ArcLanceEscrow (old) | [0xae2e…8c61](https://explorer.testnet.arc.io/address/0xae2eca889198f06b808a043430e94bf062d38c61) | legacy, kept for existing data |
| ArcLanceP2P | [0xc1fe…cb4e](https://explorer.testnet.arc.io/address/0xc1fe0448bfbdfaf1beace88f3a4b6275c2afcb4e) | legacy, kept for existing data |

What is public: P2P, escrow and invoice payments write only addresses, amounts, salted hashes, fixed category codes and neutral labels. P2P payment details are kept in the seller's browser storage and sent to the buyer outside ArcLance (copy and paste). Usernames are recorded on-chain, and the username to address link is public and permanent. The Receive QR code is drawn in the browser, so the wallet address is not sent to any service for it. The 8 early P2P ads contain test text that stays public on-chain; a P2P v2 contract is planned (`docs/p2p-v2-design.md`).

### Smart contracts (Hardhat)

The Escrow and P2P contracts live in `contracts/ArcLanceEscrow.sol` and `contracts/ArcLanceP2P.sol`, with their interfaces in `contracts/interfaces/`.

```
npm run hh:compile
npm run hh:test
npm run deploy:arc-testnet
```

Deployment reads `PRIVATE_KEY` and `ARBITER_ADDRESS` from `.env` (see `.env.example`). Use a testnet-only key and never commit `.env`.

### Invoice payments, escrow v2 and reputation (Foundry)

`contracts/ArcLanceInvoicePay.sol` takes an exact, one-time invoice payment and sends it straight to the freelancer, so the app can mark the invoice Paid by itself. `contracts/ArcLanceEscrowV2.sol` is the milestone escrow with a 10 day client review window, refunds for undelivered work, pull-based payouts and an ERC-8004 track record. The older escrow keeps working and stays readable. The design and the review outcome are in `docs/ArcLanceV2-design.md`.

```
forge build
forge test
```

Both contracts are live on Arc Testnet; their addresses are in `src/config/chain-config.ts`. The test wallet is the owner and the arbiter, which is fine on testnet only.

### AI assistant

The assistant answers from a built-in guide. To also use an AI service, set `AI_API_KEY` (optional `AI_API_URL`, `AI_MODEL`) on the server. The key is read only by `api/chat.js` (a Vercel function, and a Vite middleware in development) and never reaches the browser. Without a key the assistant shows a note and uses the built-in guide.

### P2P countries

Countries and payment methods are defined in `src/config/p2p-countries.ts`.

### Swap (two routes)

The Swap page has a "Swap with" switch:

- **Circle App Kit** (default): runs in the browser with your own wallet (MetaMask, Rabby or any injected wallet) on Arc Testnet. It needs no API key and no environment variable. You see a real estimate (rate, minimum received, provider fee, gas) before you swap, and the SDK asks your wallet for the permit or approval. Tokens: USDC, EURC and cirBTC.
- **Circle StableFX**: fixed-rate quotes, USDC and EURC only, through the server function described below.

### Swap (Circle StableFX route)

Swaps use Circle StableFX on Arc Testnet. The key stays on the server in `api/stablefx.js`. Locally, add `STABLEFX_API_KEY=...` to `.env` and restart the dev server. On Vercel, add it under Project Settings, Environment Variables, then redeploy. Run the swap tests with `npm run test:swap` (they use a mocked Circle and need no key).

### Testnet deployment

Deployed on Arc Testnet (chain ID 5042002):

- ArcLanceEscrow: `0xae2eca889198f06b808a043430e94bf062d38c61`
- ArcLanceP2P: `0xc1fe0448bfbdfaf1beace88f3a4b6275c2afcb4e`

Set them as `VITE_ESCROW_ADDRESS` and `VITE_P2P_ADDRESS`.

### Tests

```
npm run test:swap    # all tests in tests/ (mocked Circle, no key needed)
npm run hh:test      # Escrow and P2P contract tests
```

### Hosting

The app is a static Vite build plus two small serverless functions in `api/` (`stablefx.js` for Swap and `chat.js` for the optional AI service). Vercel runs both as-is: import the project, set the environment variables above under Project Settings, Environment Variables (`VITE_` values are read at build time, so redeploy after changing them), and `vercel.json` already routes `/pay/...` links to the app. A static-only host works for everything except Swap and the AI service.
