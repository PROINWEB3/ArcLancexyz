// Wallet transaction helpers shared by the Escrow and P2P pages. All transactions are real.
import { ARC, arcTxUrl } from '../config/chain-config';
import { waitForReceipt, ensureArcChain, isWalletRpcError, explainTxErrorText, walletRpcHelp } from '../lib/evm';
import { encodeApprove } from '../lib/cctp';
import { readErc20Allowance } from '../lib/contract';

export const arcChainParams = () => ({ chainIdHex: ARC.chainIdHex, name: ARC.name, rpcUrl: ARC.rpcUrl, rpcUrls: ARC.rpcUrls, explorerUrl: ARC.explorerUrl, nativeCurrency: ARC.nativeCurrency });

/** Before any transaction: the wallet must be connected and on Arc Testnet (5042002), with a clear message if it is not. */
export async function ensureArcWallet() {
  const p = WalletManager.getProvider();
  if (!p) throw new Error('Connect your wallet first.');
  await ensureArcChain(p);
}

/** Toast with the plain message and a button that copies the working RPC URL, to paste into the wallet's network settings. */
export function offerCopyRpc(chain) {
  if (typeof showToast !== 'function') return;
  const url = chain && chain.chainId !== ARC.chainId ? chain.rpcUrl : ARC.rpcUrl;
  const copy = () => {
    const done = () => showToast('RPC URL copied: ' + url);
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, () => showToast('Copy failed. The RPC URL is ' + url));
    else showToast('Copy this RPC URL into your wallet: ' + url);
  };
  showToast(walletRpcHelp(chain), { label: 'Copy RPC URL', onClick: copy });
}

/**
 * THE one place that turns a failed on-chain action (send, sign, approve, wait for receipt) into text for the user.
 * Every transaction flow must use it. When the wallet's own RPC is the problem it returns the plain RPC help and
 * offers a Copy RPC URL button. Pass the chain for bridge legs on another network.
 */
export function explainTxError(err, chain) {
  if (isWalletRpcError(err)) offerCopyRpc(chain);
  return explainTxErrorText(err, chain);
}

/** Send a transaction from the connected wallet and wait for it to be mined on Arc. Returns the hash. */
export async function runArcTx(to, data, onStatus) {
  await ensureArcWallet();
  const p = WalletManager.getProvider();
  if (onStatus) onStatus('Confirm in your wallet…');
  const hash = await p.request({ method: 'eth_sendTransaction', params: [{ from: WalletState.getAddr(), to, data }] });
  if (typeof hash !== 'string') throw new Error('Wallet did not return a transaction hash.');
  const link = { url: arcTxUrl(hash), label: 'View on explorer' };
  if (typeof showToast === 'function') showToast('Transaction pending', link);
  if (onStatus) onStatus('Waiting for Arc Testnet to confirm…');
  const receipt = await waitForReceipt(ARC.rpcUrls, hash);
  if (!receipt) throw new Error('The transaction is still pending. Check the explorer.');
  if (receipt.status !== 'success') { if (typeof showToast === 'function') showToast('Transaction failed', link); throw new Error('The transaction failed on the network.'); }
  if (typeof showToast === 'function') showToast('Transaction confirmed', link);
  return hash;
}

export async function allowanceOf(token, spender) {
  return readErc20Allowance(token, WalletState.getAddr(), spender);
}

/** Approve exactly `amount` (never unlimited). */
export async function approveExact(token, spender, amount, onStatus) {
  return runArcTx(token, encodeApprove(spender, amount), onStatus);
}
