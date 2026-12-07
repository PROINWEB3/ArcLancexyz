// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title ArcLanceInvoicePay
/// @notice One-time exact invoice payments sent directly from payer to payee.
/// @dev No owner, pause, upgrade mechanism or token withdrawal mechanism.
contract ArcLanceInvoicePay is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice Supported USDC token.
    address public immutable usdc;
    /// @notice Supported EURC token.
    address public immutable eurc;
    /// @notice Whether the invoice terms have been paid.
    mapping(bytes32 => bool) public paid;

    error InvalidInput();
    error UnsupportedToken(address token);
    error AlreadyPaid(bytes32 invoiceId);

    event InvoicePaid(
        bytes32 indexed invoiceId,
        address indexed payee,
        address indexed payer,
        address token,
        uint256 amount,
        bytes32 ref,
        string note
    );

    /// @notice Sets the two distinct nonzero supported token addresses permanently.
    constructor(address usdc_, address eurc_) {
        if (usdc_ == address(0) || eurc_ == address(0) || usdc_ == eurc_) revert InvalidInput();
        usdc = usdc_;
        eurc = eurc_;
    }

    /// @notice Pays exactly amount directly to payee, once per invoice ID.
    /// @dev Notes are at most 140 bytes. The paid flag is set before the transfer.
    function payInvoice(address payee, address token, uint256 amount, bytes32 ref, string calldata note)
        external
        nonReentrant
    {
        if (token != usdc && token != eurc) revert UnsupportedToken(token);
        if (
            payee == address(0) || payee == msg.sender || payee == address(this)
                || amount == 0 || bytes(note).length > 140
        ) revert InvalidInput();
        bytes32 invoiceId = invoiceIdOf(payee, token, amount, ref);
        if (paid[invoiceId]) revert AlreadyPaid(invoiceId);
        paid[invoiceId] = true;
        IERC20(token).safeTransferFrom(msg.sender, payee, amount);
        emit InvoicePaid(invoiceId, payee, msg.sender, token, amount, ref, note);
    }

    /// @notice Computes the chain- and contract-specific commitment to invoice terms.
    function invoiceIdOf(address payee, address token, uint256 amount, bytes32 ref)
        public
        view
        returns (bytes32)
    {
        return keccak256(abi.encode(block.chainid, address(this), payee, token, amount, ref));
    }
}
