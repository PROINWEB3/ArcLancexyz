# ArcLance FAQ & Platform Facts

## What is ArcLance?
ArcLance is a borderless, non-custodial stablecoin payment platform for freelancers, remote contractors, and digital creators, built on Arc Testnet (Chain ID: 5042002). It is built by 𝐇𝐚𝐬𝐧𝐚𝐢𝐧𝐀𝐈⚡ (HasnainAI). It enables self-custodial invoicing, direct peer-to-peer payments, token swaps, multi-chain bridging via Circle CCTP, and Escrow (milestones with a 10-day review window and one arbiter for disputes; testnet only; no guaranteed protection).

## Networks & Tokens
- **Chain:** Arc Testnet (Chain ID: 5042002). Mainnet is planned.
- **Gas Fee Model:** On Arc Network, network gas fees are paid natively in USDC, not ETH.
- **Supported Tokens on Arc:**
  - USDC (6 decimals): Native fee token and standard settlement currency.
  - EURC (6 decimals): Euro-denominated stablecoin issued by Circle.
  - cirBTC (8 decimals): Bitcoin test token on Arc.
- **Tokens are Testnet Only:** All tokens on Arc Testnet are for testing and demonstration; they hold no real-world monetary value.

## Features
1. **Payments (Send & Receive):**
   - Direct transfer of USDC, EURC, and cirBTC.
   - Non-custodial: transfers execute directly via the user's connected Web3 wallet (MetaMask, Rabby, OKX, etc.) or passkey.
   - Every transaction generates a verifiable link on the Arc explorer (https://explorer.testnet.arc.io).
   - The Receive QR code is drawn by api.qrserver.com, which receives the wallet address and the visitor's IP address. It will be replaced with a QR code made in the browser.
2. **Invoices:**
   - Create downloadable PDF invoices with customizable line items and currency display.
   - Invoices are stored locally in the user's browser (off-chain) for privacy with a 7-day session cache.
   - Invoices are not stored on-chain or in a cloud database. A paid invoice leaves only the payee, token, amount and an invoice hash on-chain.
   - Usernames are recorded on-chain through the UsernameRegistry contract (0x18B54eCC8D05Da7DD07F4E812063fE739fC8016F). The link between a username and a wallet address is public and permanent, so users should not use real names or private text as usernames.
3. **Pay Link:**
   - Shareable link format: `https://arclance.xyz/pay/<username-or-address>/<amount>/<label>`.
   - Clients open the link, connect their wallet, and pay directly to the freelancer's wallet address.
4. **Token Swap:**
   - Uses Circle StableFX fixed-rate quotes for USDC and EURC.
   - cirBTC cannot be swapped.
   - Fixed quotes with zero slippage configuration.
5. **Cross-Chain Bridge:**
   - Powered by Circle CCTP (Cross-Chain Transfer Protocol).
   - Burns tokens on the source testnet and mints native tokens on the destination testnet.
   - Supports USDC across 12 testnets and EURC between supported chains.
6. **Escrow (Testnet Demo):**
   - Locks USDC or EURC for a job split into 1 to 5 milestones. After the freelancer marks a milestone delivered, the client has 10 days to approve or dispute. If the client does nothing, the freelancer can claim the payment after the 10 days. If the freelancer never delivers by the deadline set when the escrow was created, the client can take that milestone back. Disputes are decided by one arbiter; if nobody decides within 30 days, anyone can split the amount 50/50. When all milestones are finished, the result can be written to the freelancer's ERC-8004 profile (jobs of 5 USDC or more, when the client entered the freelancer's profile number). No guaranteed protection; testnet only.
   - Only neutral labels (for example "Escrow job", "Milestone 1"), amounts, addresses and hashes go on-chain. The real title, descriptions and delivery notes stay off-chain in the browser, and dispute reasons are fixed category codes.
7. **P2P Trading:**
   - Peer-to-peer fiat-to-USDC exchange with local payment methods across Pakistan (PKR), India (INR), Bangladesh (BDT), and Nigeria (NGN).
   - Contract holds USDC in escrow until seller confirms payment receipt.
   - Payment details are NOT written on-chain. Only a salted hash is. The seller keeps the details in the browser and sends them to the buyer directly (copy and paste); the buyer's page checks them against the hash. Buyer references and dispute reasons are fixed codes.
   - The 8 early P2P ads contain test text that stays public on-chain; a P2P v2 contract is planned (docs/p2p-v2-design.md).
   - P2P on this testnet contract is experimental. After an order is marked paid there is no timeout. Disputes are decided by one arbiter. P2P v2 is planned.

## Wallet says "HTTP request failed" or "Failed to fetch"?
- **What it means:** your wallet could not reach the RPC address it has saved for Arc Testnet. This usually happens when Arc Testnet was added to the wallet by hand with an old address (the old Arc RPC host on the `.network` domain no longer exists). ArcLance itself uses working endpoints, but your wallet uses its own saved one.
- **The fix:** in your wallet, set the Arc Testnet RPC URL to `https://rpc.testnet.arc.io` with Chain ID `5042002`, currency symbol `USDC` (18 decimals) and explorer `https://explorer.testnet.arc.io`. ArcLance shows this message with a "Copy RPC URL" button when it detects the problem. Menu names differ between wallet versions.
- **MetaMask:** open the network list, find Arc Testnet and open its settings (edit). Change the RPC URL to `https://rpc.testnet.arc.io`, save, and try again. If you cannot edit it, remove the Arc Testnet network and reconnect on ArcLance: it adds the network again with the right addresses.
- **Rabby:** open the chain list or network settings, choose Arc Testnet and change its RPC URL to `https://rpc.testnet.arc.io`. Rabby can also keep several RPC addresses for one chain: select the working one.
- **OKX Wallet:** OKX lets you pick the RPC when you confirm a transaction. On the confirm screen open the network or RPC selector and choose `https://rpc.testnet.arc.io`. You can also edit the Arc Testnet network in the wallet's network settings.
- **Still failing?** Make sure the wallet is on Arc Testnet (Chain ID 5042002), wait a minute and try again, and check that you have test USDC for the network fee (Arc pays gas in USDC).

## Security & Safety Rules
- **Never share your seed phrase, private key, or password with anyone.** ArcLance team members and official admins will never ask for them.
- Official admins will never direct-message (DM) you first.
- Never share screenshots displaying personal private credentials.
- Always check that your wallet is on Arc Testnet (5042002) and that recipient addresses are 42-character hex addresses starting with `0x`.

## Support & Official Channels
- **Official Website:** https://arclance.xyz
- **Support Email:** support@arclance.xyz
- **General Inquiries:** hello@arclance.xyz
- **Official X (Twitter):** https://x.com/Arclancexyz (@Arclancexyz)
- **Builder X:** https://x.com/Hasnain_Akhtar_ (𝐇𝐚𝐬𝐧𝐚𝐢𝐧𝐀𝐈⚡)
- **Telegram:** https://t.me/HasnainSE
- **Code Repository:** https://github.com/PROINWEB3/ArcLancexyz
- If unsure about any platform fact, contact support@arclance.xyz.

## Latest Updates & News
- **Testnet Status:** ArcLance is running live on Arc Testnet. Mainnet deployment is planned for the future.
- **AI Assistant Upgrade:** Multilingual assistance supporting English, Urdu (script & Roman), Hindi, Bengali, Nigerian Pidgin, Hausa, Yoruba, and Igbo.
- **Note on news:** News and announcements can become outdated; verify the latest status in our official Telegram or X channels.

