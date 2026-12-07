import { parseAbi } from 'viem'

/**
 * Interface of ArcLanceInvoicePay (contracts/ArcLanceInvoicePay.sol).
 *
 * payInvoice pulls exactly `amount` from the caller (who approves that exact amount first) and sends it
 * straight to the payee. Each invoice ID can be paid once. The invoice ID commits to payee, token,
 * amount and reference, so a payment with different terms never counts as this invoice.
 */
export const INVOICE_PAY_ABI = parseAbi([
  'function payInvoice(address payee, address token, uint256 amount, bytes32 ref, string note)',
  'function paid(bytes32 invoiceId) view returns (bool)',
  'function invoiceIdOf(address payee, address token, uint256 amount, bytes32 ref) view returns (bytes32)',
  'event InvoicePaid(bytes32 indexed invoiceId, address indexed payee, address indexed payer, address token, uint256 amount, bytes32 ref, string note)',
])
