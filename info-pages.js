// Plain information pages: Terms, Privacy, About, Contact, "How to pay an ArcLance invoice" and Roadmap.
// Every statement here describes what the app does today. Facts the owner has not given are left as
// a clearly marked placeholder (see TBD) and listed in the change report.
import { SITE } from '../config/site';

const TBD = '<span class="placeholder">[TO BE ADDED BY OWNER]</span>';

const ul = (items) => `<ul style="margin:8px 0 0 18px;display:flex;flex-direction:column;gap:6px">${items.map((i) => `<li>${i}</li>`).join('')}</ul>`;
const ol = (items) => `<ol style="margin:8px 0 0 20px;display:flex;flex-direction:column;gap:8px">${items.map((i) => `<li>${i}</li>`).join('')}</ol>`;
const sec = (title, body) => `<div style="background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:18px 20px"><div style="font-size:14px;font-weight:700;margin-bottom:8px">${title}</div><div style="font-size:13px;color:var(--text2);line-height:1.8">${body}</div></div>`;
const testnetNote = '<strong style="color:var(--text)">Testnet demo - no real money.</strong> ArcLance runs on Arc Testnet. All tokens used here are test tokens with no real value.';

export const INFO_PAGES = {
  terms: {
    title: 'Terms',
    summary: 'Plain-language terms for the testnet demo',
    sections: () => [
      sec('This is a summary, not a legal agreement', `${testnetNote}<br>This page explains in plain words how the demo works. It is not a signed contract. Final legal terms: ${TBD}`),
      sec('Testnet demo, no real funds', ul([
        'Do not send or deposit real money or real tokens. Test tokens come from the Faucet and have no value.',
        'Balances, history and receipts describe test activity only.',
        'Nothing on ArcLance is legal, tax or financial advice.',
      ])),
      sec('Non-custodial', ul([
        'ArcLance never holds your funds or your keys. Your own wallet signs every transaction directly.',
        'ArcLance cannot reverse a transaction, recover a lost wallet, or recover a seed phrase. Never share your seed phrase or private key with anyone, including ArcLance.',
      ])),
      sec('Your data stays in your browser', 'Invoices, reminders, contacts, history and the private P2P payment details you enter are saved only in this browser. Clearing the browser data deletes them, and ArcLance has no copy to restore. Use Export backup on the Invoices page. Usernames are different: they are recorded on the blockchain and are public. See the Privacy page.'),
      sec('USDC and EURC issuer risks', ul([
        'USDC and EURC are issued by Circle. Circle can blacklist (freeze) addresses and can act under its own policies and the law. ArcLance cannot override that.',
        'USDC is designed to track $1 USD and EURC to track the euro. Neither is guaranteed to hold its value.',
        'The Escrow and P2P contracts on testnet have not been independently audited and can contain bugs. Their settings (including the single dispute arbiter) are described in Docs.',
      ])),
      sec('Other services', 'Swaps, bridging, prices and exchange rates use services from other companies (for example Circle and its partners, price and rate providers, public blockchain nodes). Their terms and availability apply, and they can change or stop.'),
      sec('No warranty, responsibility', `The demo is provided as it is, without promises about availability, accuracy or fitness for a purpose. You use it at your own risk. Legal entity, contact and governing law: ${TBD}`),
      sec('Changes', `These terms can change as the product changes. Effective date: ${TBD}`),
    ],
  },
  privacy: {
    title: 'Privacy',
    summary: 'What is stored, what leaves your browser, and what is public',
    sections: () => [
      sec('Short version', `${testnetNote}<br>ArcLance has no accounts and no ArcLance database of your data. What you create is saved in this browser, except usernames, which are recorded on the blockchain. Blockchain transactions are public.`),
      sec('Saved in this browser only', ul([
        'Invoices, contacts and payment reminders.',
        'P2P: the private payment details you enter for an ad, and the random salt that protects them. They are kept as readable text in this browser\'s storage, so anyone who can open this browser profile can read them. They are not sent to ArcLance or to the blockchain.',
        'Escrow: the real title, milestone descriptions and delivery notes you write. The optional note on Send is also kept only on this device.',
        'A cache of your transaction, swap and bridge history, and the assistant chat history.',
        'Your wallet is not remembered. You connect and sign again each time you open the site.',
        'Clear your browser data and all of this is gone. ArcLance cannot restore it. Use Export backup (Invoices page). For P2P, the separate "Export private details" file contains your payment details and salts, so keep it offline and never share it.',
      ])),
      sec('Public on the blockchain', ul([
        'Every transaction is public: addresses, amounts and times.',
        'Usernames: a username you register is recorded in the UsernameRegistry contract on the blockchain. The link between the username and your wallet address is public and permanent. Releasing a name stops it from resolving, but the earlier records stay in the blockchain history. Do not use your real name or anything private as a username.',
        'P2P, escrow and invoice payments write only addresses, amounts, salted hashes, fixed category codes and neutral labels such as "Escrow job" or "Milestone 1". P2P payment details, escrow delivery notes and dispute reasons are not written to the blockchain. P2P details go from the seller to the buyer outside ArcLance (copy and paste) and the buyer\'s page checks them against the hash.',
        'An optional freelancer profile (name and one-line description) is public on the blockchain if you create it.',
        'The 8 early P2P ads contain test text that stays public on-chain; a P2P v2 contract is planned (docs/p2p-v2-design.md).',
      ])),
      sec('Requests your browser makes to other services', ul([
        'Public blockchain nodes (balances, transactions) and the Arc explorer links (explorer.testnet.arc.io) you open.',
        'api.qrserver.com draws the QR code on the Receive page. It receives your wallet address and your IP address. We plan to replace it with a QR code made in your browser.',
        'Circle services for bridging (attestation) and swaps. If swap through StableFX is switched on, requests go through an ArcLance server function.',
        'CoinGecko (coin prices) and an exchange-rate service (local currency amounts).',
        'Google Fonts (the page fonts).',
        'The assistant sends your question to an AI provider only if the site owner has set one up; otherwise answers come from the built-in guide in your browser.',
        'Each of these can see your IP address, as any website you visit can.',
      ])),
      sec('Not used', 'ArcLance does not add advertising or analytics scripts and does not set tracking cookies. The hosting provider may keep ordinary server logs.'),
      sec('Your choices', 'Export a backup, import it on another device, or clear your browser data to delete what ArcLance saved. You choose which wallet connects and what you sign.'),
      sec('Who is responsible', `Operator name and privacy contact: ${TBD}`),
    ],
  },
  about: {
    title: 'About ArcLance',
    summary: 'Fast, borderless stablecoin payments for freelancers worldwide',
    sections: () => [
      sec('Built for freelancers', `ArcLance is a money-powered payment platform built for freelancers, remote contractors, and independent creators worldwide.<br>It lets you issue invoices, receive direct client payments in USDC and EURC, swap tokens at fixed rates, bridge across test networks, and lock USDC in escrow for one order (one order, one amount, no milestones, no guaranteed protection).<br>Fast payouts, low network fees, and no bank or KYC friction. You connect your own self-custodial wallet; ArcLance never holds your private keys, funds, or custody.`),
      sec('Builder & Community', ul([
        `Built by <span aria-label="${SITE.builderNameAria}">${SITE.builderName}</span>`,
        `Builder X: <a href="${SITE.builderX}" target="_blank" rel="noopener" style="color:var(--yellow-ink)"><span aria-label="${SITE.builderNameAria}">${SITE.builderName}</span></a>`,
        `Official X: <a href="${SITE.x}" target="_blank" rel="noopener" style="color:var(--yellow-ink)">${SITE.xHandle}</a>`,
        `Telegram: <a href="${SITE.telegram}" target="_blank" rel="noopener" style="color:var(--yellow-ink)">${SITE.telegram.replace('https://', '')}</a>`,
        `GitHub: <a href="${SITE.repo}" target="_blank" rel="noopener" style="color:var(--yellow-ink)">${SITE.repo.replace('https://', '')}</a>`,
      ])),
      sec('Status & Roadmap', ul([
        '<strong>Status:</strong> Live on <strong>Arc Testnet</strong> today (practice tokens with no real-world value). <strong>Mainnet</strong> launch is planned.',
        '<strong>Saved data across devices:</strong> Multi-device encrypted sync for invoices and usernames (planned, not available).',
        '<strong>On-chain escrow improvements:</strong> Contract locks for single orders (one order, one amount, no milestones, no guaranteed protection; planned, not available).',
        '<strong>Local cash-out guides:</strong> Country-by-country fiat ramp walkthroughs (planned, not available).',
      ])),
      sec('Privacy Statement (On-chain vs Off-chain)', ul([
        '<strong>Off-chain browser data:</strong> Invoices, contacts, reminders and your private P2P payment details are saved locally in your browser. Clearing your browser data deletes them.',
        '<strong>On-chain immutable records:</strong> Payments, bridge burns/mints, escrow state, P2P order transactions and registered usernames are broadcast to public blockchains. Blockchain data is permanent and can never be deleted or altered. Only salted hashes, codes and neutral labels are written for P2P and escrow text.',
        'ArcLance does not run tracker scripts, third-party advertising cookies, or centralized account databases.',
      ])),
      sec('Team', ul([
        `<strong>${SITE.builderName}</strong> (<a href="${SITE.builderX}" target="_blank" rel="noopener" style="color:var(--yellow-ink)">@Hasnain_Akhtar_</a>) — Lead Developer & Architecture`,
        `Want to contribute or join the team? Write to <a href="mailto:${SITE.helloEmail}" style="color:var(--yellow-ink)">${SITE.helloEmail}</a>.`,
      ])),
      sec('Contact', ul([
        `Support: <a href="mailto:${SITE.supportEmail}" style="color:var(--yellow-ink)">${SITE.supportEmail}</a>`,
        `General Inquiries: <a href="mailto:${SITE.helloEmail}" style="color:var(--yellow-ink)">${SITE.helloEmail}</a>`,
        `Support Page: <a href="#" onclick="navigate('support');return false" style="color:var(--yellow-ink)">Visit Support & Help Center</a>`,
      ])),
    ],
  },
  support: {
    title: 'Support & Help Center',
    summary: 'Official ArcLance assistance, scam warnings, and contact channels',
    sections: () => [
      sec('Important Scam & Security Warning', `<div style="background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.3);border-radius:10px;padding:12px;color:var(--red);font-weight:600;line-height:1.6">
        ArcLance team never asks for your private key, seed phrase or password. Official admins never DM first. Never share screenshots showing personal details.
      </div>`),
      sec('Contact & Inquiries', ul([
        `General Support: <a href="mailto:${SITE.supportEmail}" style="color:var(--yellow-ink)">${SITE.supportEmail}</a>`,
        `Hello / Inquiries: <a href="mailto:${SITE.helloEmail}" style="color:var(--yellow-ink)">${SITE.helloEmail}</a>`,
        `Report a Problem: <a href="mailto:${SITE.supportEmail}?subject=ArcLance%20Problem%20Report" style="color:var(--yellow-ink)">Click here to report an issue via email</a>`,
      ])),
      sec('Official Channels', ul([
        `X: <a href="${SITE.x}" target="_blank" rel="noopener" style="color:var(--yellow-ink)">${SITE.xHandle}</a>`,
        `Telegram: <a href="${SITE.telegram}" target="_blank" rel="noopener" style="color:var(--yellow-ink)">${SITE.telegram.replace('https://', '')}</a>`,
        `Code Issues: <a href="${SITE.repo}/issues" target="_blank" rel="noopener" style="color:var(--yellow-ink)">GitHub Issues</a>`,
      ])),
      sec('Frequently Asked Questions (FAQ)', ul([
        '<strong>Do I need real money to test?</strong> No. ArcLance is on Arc Testnet. Get free test USDC and EURC from the Faucet page.',
        '<strong>Why does Arc pay gas in USDC?</strong> Arc is a Layer 1 blockchain designed by Circle where gas fees are paid natively in USDC instead of volatile tokens.',
        '<strong>Are invoices stored in a cloud database?</strong> No. Invoices are stored in your local browser storage for privacy.',
        '<strong>How can I report a bug or dispute?</strong> Email support@arclance.xyz or open an issue on our GitHub repository.',
      ])),
    ],
  },
  contact: {
    title: 'Contact',
    summary: 'How to reach ArcLance',
    sections: () => [
      sec('Find us', ul([
        `X: <a href="${SITE.x}" target="_blank" rel="noopener" style="color:var(--yellow-ink)">${SITE.xHandle}</a>`,
        `Code: <a href="${SITE.repo}" target="_blank" rel="noopener" style="color:var(--yellow-ink)">${SITE.repo.replace('https://', '')}</a>`,
        `Support: <a href="mailto:${SITE.supportEmail}" style="color:var(--yellow-ink)">${SITE.supportEmail}</a>`,
        `General: <a href="mailto:${SITE.helloEmail}" style="color:var(--yellow-ink)">${SITE.helloEmail}</a>`,
      ])),
      sec('Reporting a problem or a security issue', `Support and security contact: <a href="mailto:${SITE.supportEmail}" style="color:var(--yellow-ink)">${SITE.supportEmail}</a><br>Never send a seed phrase or private key to anyone. ArcLance will never ask for one.`),
    ],
  },
  clients: {
    title: 'How to pay an ArcLance invoice',
    summary: 'For clients: five steps (testnet demo)',
    sections: () => [
      sec('Before you start', `${testnetNote} Use test tokens only.`),
      sec('Steps', ol([
        '<strong>Install a wallet.</strong> Use a browser wallet such as MetaMask. Keep your seed phrase private and never share it.',
        '<strong>Get testnet USDC.</strong> Open the Faucet page in ArcLance and follow the link to the Circle faucet. Test USDC pays for the invoice and for network fees.',
        '<strong>Open the link</strong> the freelancer sent you. It looks like <span style="font-family:\'JetBrains Mono\',monospace">https://arclance.xyz/pay/&lt;wallet address&gt;/&lt;amount&gt;/&lt;label&gt;</span>. The payment screen shows the amount and who is paid.',
        '<strong>Check the address and network.</strong> Compare the full recipient address with the one the freelancer gave you (ask them through another channel if unsure). The network must be Arc Testnet; if your wallet is on another network, ArcLance asks you to switch.',
        '<strong>Connect your wallet and pay.</strong> Press the pay button and confirm in your wallet. When the transaction is confirmed you get a link to the Arc explorer and a receipt.',
      ])),
      sec('Good to know', ul(['If a link does not open or the address looks wrong, do not pay. Ask the freelancer for a new link.'])),
    ],
  },
  guide: {
    title: 'Freelancer Guide',
    summary: 'A plain-language guide to getting paid in USDC, sharing links, cashing out, and staying safe',
    sections: () => [
      sec('1. How to get paid in USDC', ul([
        '<strong>Connect your self-custodial wallet.</strong> Use a browser wallet such as MetaMask. You hold your own private keys and funds at all times; ArcLance never takes custody.',
        '<strong>Fast settlement on Arc.</strong> Payments settle in seconds directly on Arc Testnet, with low network fees paid natively in USDC.',
        '<strong>Receive funds.</strong> Copy your wallet address by clicking your connected wallet in the top bar (then "Copy Address") or from the Receive tab under Send & Receive, then share it with your client or create a Pay Link.',
      ])),
      sec('2. How to share a Pay Link or invoice', ul([
        '<strong>Create a Pay Link.</strong> Open the Pay Link page, enter the amount and a service label, and copy your link (format: <span style="font-family:\'JetBrains Mono\',monospace">https://arclance.xyz/pay/&lt;address&gt;/&lt;amount&gt;/&lt;label&gt;</span>). Send this link to your client so they can open it and pay after confirming in their wallet. A Pay Link is just a link that carries the address, amount and label; nothing is stored for it.',
        '<strong>Create an invoice.</strong> On the Invoices page, generate a clear invoice with an invoice number, client name, description, and due date.',
        '<strong>Browser-only storage.</strong> Only invoices are saved in this browser. Clearing your browser data removes them, so export a backup regularly from the Invoices page.',
      ])),
      sec('3. How to cash out locally', `Peer-to-peer (P2P) transfers connect you directly with local buyers who send local currency (via bank transfer, mobile money, or local payment apps) in exchange for your USDC.<br><br><strong>Important safety & risk notes:</strong>${ul([
        '<strong>Verify the other party before you start:</strong> confirm their payment details and never rush.',
        '<strong>Never release funds early.</strong> Only release your USDC after you personally check your bank or payment app and confirm the cleared funds have arrived. Never rely on screenshots, SMS alerts, or payer claims.',
        '<strong>Never share your private key or seed phrase.</strong> No genuine buyer, trader, or support agent will ever ask for your private key or seed phrase.',
        '<strong>Local rules vary.</strong> Rules and taxes on cryptocurrency differ by country; check your local regulations before cashing out. This guide is for general education only and does not provide financial, legal, or tax advice.',
      ])}`),
      sec('4. How to avoid scams', ul([
        '<strong>Protect your seed phrase.</strong> Never share your seed phrase, private key, or wallet passwords with anyone, including ArcLance.',
        '<strong>Beware of impersonators.</strong> ArcLance admins and team members will never direct-message (DM) you first or ask for funds.',
        '<strong>Check addresses and networks.</strong> Always verify the recipient address and confirm your wallet is connected to Arc Testnet before approving transactions.',
        `<strong>Official help only.</strong> If you encounter a problem or suspect a scam, contact our team only at <a href="mailto:${SITE.supportEmail}" style="color:var(--yellow-ink)">${SITE.supportEmail}</a> or <a href="mailto:${SITE.helloEmail}" style="color:var(--yellow-ink)">${SITE.helloEmail}</a>. We do not provide support through WhatsApp, phone calls, or personal email addresses.`,
      ])),
      sec('5. Testnet tokens have no real value', `${testnetNote}<br>All tokens on ArcLance (testnet USDC, EURC, and cirBTC) are for testing and demonstration purposes only. They have zero monetary value and cannot be redeemed for real money. Do not send or deposit real funds. You can get free test tokens anytime from the Faucet page.`),
    ],
  },
  roadmap: {
    title: 'Roadmap (planned, no dates)',
    summary: 'What is planned for freelancers. None of this is available today.',
    sections: () => [
      sec('Planned, not available', ul([
        '<strong>Mainnet</strong> - running on Arc mainnet with real funds for fast payouts and low fees. Not available.',
        '<strong>Saved data across devices</strong> - invoices and usernames that follow you, instead of living in one browser. Not available.',
        '<strong>Real on-chain escrow for invoices</strong> - Escrow for invoices, with milestones. Today the invoice Escrow tag does not lock funds; the separate Escrow page is the on-chain version on testnet (one order, one amount). Not available for invoices.',
        '<strong>Local cash-out guides</strong> - step-by-step guides for turning USDC into local money, by country. Not available.',
      ])),
      sec('No dates', 'These are plans, not promises. Nothing here has a release date, and plans can change.'),
    ],
  },
};
