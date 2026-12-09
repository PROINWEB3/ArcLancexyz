// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IArcLanceEscrowV2} from "./interfaces/IArcLanceEscrowV2.sol";
import {IERC8004Identity} from "./interfaces/IERC8004Identity.sol";
import {IERC8004Reputation} from "./interfaces/IERC8004Reputation.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

/// @title ArcLanceEscrowV2
/// @notice Immutable milestone escrow with deferred payouts and optional ERC-8004 feedback.
/// @dev Pausing affects creation only. No administrative withdrawal or upgrade mechanism exists.
contract ArcLanceEscrowV2 is IArcLanceEscrowV2, Ownable2Step, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice Maximum milestones in one job.
    uint256 public constant MAX_MILESTONES = 5;
    /// @notice Maximum delivery deadline measured in days from creation.
    uint256 public constant MAX_DELIVERY_DAYS = 180;
    /// @notice Time after delivery during which the client may dispute.
    uint256 public constant REVIEW_WINDOW = 10 days;
    /// @notice Time after dispute before anyone may execute a neutral split.
    uint256 public constant DISPUTE_TIMEOUT = 30 days;
    /// @notice Minimum total job amount eligible for feedback, in six-decimal units.
    uint256 public constant MIN_REPUTATION_AMOUNT = 5_000_000;
    /// @notice Gas forwarded to the identity registry for an ownership lookup.
    uint256 public constant IDENTITY_LOOKUP_GAS = 100_000;
    /// @notice Gas forwarded to the reputation registry.
    uint256 public constant FEEDBACK_GAS = 250_000;
    /// @notice Gas reserve required before attempting feedback.
    uint256 public constant FEEDBACK_GAS_RESERVE = 50_000;
    /// @notice Per-milestone amount cap keeps all feedback values within int128.
    uint256 public constant MAX_MILESTONE_AMOUNT = type(uint96).max;

    /// @inheritdoc IArcLanceEscrowV2
    address public immutable override usdc;
    /// @inheritdoc IArcLanceEscrowV2
    address public immutable override eurc;
    /// @inheritdoc IArcLanceEscrowV2
    IERC8004Identity public immutable override identityRegistry;
    /// @inheritdoc IArcLanceEscrowV2
    IERC8004Reputation public immutable override reputationRegistry;

    address private _arbiter;
    uint256 private _escrowCount;
    mapping(uint256 => EscrowInfo) private _escrows;
    mapping(uint256 => mapping(uint8 => Milestone)) private _milestones;
    mapping(address => uint256[]) private _clientEscrowIds;
    mapping(address => uint256[]) private _freelancerEscrowIds;
    /// @inheritdoc IArcLanceEscrowV2
    mapping(address => mapping(address => uint256)) public override claimable;

    /// @notice Sets the initial owner, arbiter and permanent token and registry addresses.
    constructor(
        address initialOwner,
        address usdc_,
        address eurc_,
        address arbiter_,
        address identityRegistry_,
        address reputationRegistry_
    ) Ownable(_validatedOwner(initialOwner)) {
        if (
            usdc_ == address(0) || eurc_ == address(0) || arbiter_ == address(0)
                || identityRegistry_ == address(0) || reputationRegistry_ == address(0)
                || usdc_ == eurc_
                || identityRegistry_.code.length == 0 || reputationRegistry_.code.length == 0
        ) revert InvalidInput();
        usdc = usdc_;
        eurc = eurc_;
        _arbiter = arbiter_;
        identityRegistry = IERC8004Identity(identityRegistry_);
        reputationRegistry = IERC8004Reputation(reputationRegistry_);
    }

    /// @inheritdoc IArcLanceEscrowV2
    function createEscrow(
        address freelancer,
        address token,
        string calldata title,
        MilestoneInput[] calldata milestones,
        uint32 deliveryDays,
        bytes32 invoiceRef,
        bool linkAgent,
        uint256 agentId
    ) external override whenNotPaused nonReentrant returns (uint256 id) {
        if (token != usdc && token != eurc) revert UnsupportedToken(token);
        if (
            freelancer == address(0) || freelancer == msg.sender
                || bytes(title).length == 0 || bytes(title).length > 100
                || milestones.length == 0 || milestones.length > MAX_MILESTONES
                || deliveryDays == 0 || deliveryDays > MAX_DELIVERY_DAYS
        ) revert InvalidInput();
        if (msg.sender == _arbiter || freelancer == _arbiter) revert ArbiterConflict();
        if (linkAgent) {
            (bool ok, address agentOwner) = _agentOwner(agentId);
            if (!ok || agentOwner != freelancer) revert BadAgent();
        }

        uint256 total;
        for (uint256 i; i < milestones.length; ++i) {
            MilestoneInput calldata input = milestones[i];
            if (
                input.amount == 0 || input.amount > MAX_MILESTONE_AMOUNT
                    || bytes(input.description).length == 0 || bytes(input.description).length > 280
            ) revert InvalidInput();
            total += input.amount;
        }

        id = _escrowCount++;
        // Assign fields individually to keep creation's stack usage bounded.
        EscrowInfo storage escrow = _escrows[id];
        escrow.client = msg.sender;
        escrow.freelancer = freelancer;
        escrow.arbiter = _arbiter;
        escrow.token = token;
        escrow.title = title;
        escrow.totalAmount = total;
        escrow.createdAt = uint64(block.timestamp);
        escrow.deliveryDays = deliveryDays;
        escrow.milestoneCount = uint8(milestones.length);
        escrow.invoiceRef = invoiceRef;
        escrow.agentId = agentId;
        escrow.linkAgent = linkAgent;
        for (uint256 i; i < milestones.length; ++i) {
            Milestone storage milestone = _milestones[id][uint8(i)];
            milestone.amount = milestones[i].amount;
            milestone.description = milestones[i].description;
            // Funded is zero; all timestamps and counters start at zero.
        }
        _clientEscrowIds[msg.sender].push(id);
        _freelancerEscrowIds[freelancer].push(id);

        IERC20(token).safeTransferFrom(msg.sender, address(this), total);
        _emitEscrowCreated(id);
    }

    /// @inheritdoc IArcLanceEscrowV2
    function markDelivered(uint256 id, uint8 index, string calldata note) external override {
        (EscrowInfo storage escrow, Milestone storage milestone) = _getMilestone(id, index);
        if (msg.sender != escrow.freelancer) revert NotAuthorized(msg.sender);
        if (milestone.status != uint8(MilestoneStatus.Funded)) revert InvalidStatus(id, index, milestone.status);
        if (bytes(note).length == 0 || bytes(note).length > 280) revert InvalidInput();
        milestone.deliveredAt = uint64(block.timestamp);
        milestone.deliveryNote = note;
        milestone.status = uint8(MilestoneStatus.Delivered);
        emit MilestoneDelivered(id, index, note);
    }

    /// @inheritdoc IArcLanceEscrowV2
    function approveMilestone(uint256 id, uint8 index) external override {
        (EscrowInfo storage escrow, Milestone storage milestone) = _getMilestone(id, index);
        if (msg.sender != escrow.client) revert NotAuthorized(msg.sender);
        if (milestone.status != uint8(MilestoneStatus.Delivered)) revert InvalidStatus(id, index, milestone.status);
        milestone.approvedAt = uint64(block.timestamp);
        milestone.status = uint8(MilestoneStatus.Approved);
        emit MilestoneApproved(id, index);
    }

    /// @inheritdoc IArcLanceEscrowV2
    function releaseMilestone(uint256 id, uint8 index) external override nonReentrant {
        (EscrowInfo storage escrow, Milestone storage milestone) = _getMilestone(id, index);
        if (milestone.status == uint8(MilestoneStatus.Delivered)) {
            if (block.timestamp < uint256(milestone.deliveredAt) + REVIEW_WINDOW) revert TooEarly(uint256(milestone.deliveredAt) + REVIEW_WINDOW);
        } else if (milestone.status != uint8(MilestoneStatus.Approved)) {
            revert InvalidStatus(id, index, milestone.status);
        }
        uint256 amount = milestone.amount;
        milestone.status = uint8(MilestoneStatus.Released);
        milestone.finishedAt = uint64(block.timestamp);
        escrow.releasedAmount += amount;
        _pay(escrow.token, escrow.freelancer, amount);
        emit MilestoneReleased(id, index, amount);
        _finish(id);
    }

    /// @inheritdoc IArcLanceEscrowV2
    function disputeMilestone(uint256 id, uint8 index, string calldata reason) external override {
        (EscrowInfo storage escrow, Milestone storage milestone) = _getMilestone(id, index);
        if (msg.sender != escrow.client) revert NotAuthorized(msg.sender);
        if (milestone.status != uint8(MilestoneStatus.Delivered)) revert InvalidStatus(id, index, milestone.status);
        if (block.timestamp >= uint256(milestone.deliveredAt) + REVIEW_WINDOW) revert ReviewWindowClosed(uint256(milestone.deliveredAt) + REVIEW_WINDOW);
        if (bytes(reason).length == 0 || bytes(reason).length > 280) revert InvalidInput();
        milestone.status = uint8(MilestoneStatus.Disputed);
        milestone.disputedAt = uint64(block.timestamp);
        emit MilestoneDisputed(id, index, msg.sender, reason);
    }

    /// @inheritdoc IArcLanceEscrowV2
    function refundUndelivered(uint256 id, uint8 index) external override nonReentrant {
        (EscrowInfo storage escrow, Milestone storage milestone) = _getMilestone(id, index);
        if (msg.sender != escrow.client) revert NotAuthorized(msg.sender);
        if (milestone.status != uint8(MilestoneStatus.Funded)) revert InvalidStatus(id, index, milestone.status);
        if (block.timestamp < uint256(escrow.createdAt) + uint256(escrow.deliveryDays) * 1 days) {
            revert TooEarly(uint256(escrow.createdAt) + uint256(escrow.deliveryDays) * 1 days);
        }
        milestone.status = uint8(MilestoneStatus.Refunded);
        milestone.finishedAt = uint64(block.timestamp);
        _pay(escrow.token, escrow.client, milestone.amount);
        emit MilestoneRefunded(id, index, milestone.amount);
        _finish(id);
    }

    /// @inheritdoc IArcLanceEscrowV2
    function resolveDispute(uint256 id, uint8 index, bool toFreelancer)
        external
        override
        nonReentrant
    {
        (EscrowInfo storage escrow, Milestone storage milestone) = _getMilestone(id, index);
        if (msg.sender != escrow.arbiter) revert NotAuthorized(msg.sender);
        if (escrow.arbiter == escrow.client || escrow.arbiter == escrow.freelancer) revert ArbiterConflict();
        if (milestone.status != uint8(MilestoneStatus.Disputed)) revert InvalidStatus(id, index, milestone.status);
        uint256 amount = milestone.amount;
        milestone.finishedAt = uint64(block.timestamp);
        if (toFreelancer) {
            milestone.status = uint8(MilestoneStatus.Released);
            escrow.releasedAmount += amount;
        } else {
            milestone.status = uint8(MilestoneStatus.Refunded);
        }
        _pay(escrow.token, toFreelancer ? escrow.freelancer : escrow.client, amount);
        if (toFreelancer) emit MilestoneReleased(id, index, amount);
        else emit MilestoneRefunded(id, index, amount);
        emit DisputeResolved(id, index, msg.sender, toFreelancer, amount);
        _finish(id);
    }

    /// @inheritdoc IArcLanceEscrowV2
    function expireDispute(uint256 id, uint8 index) external override nonReentrant {
        (EscrowInfo storage escrow, Milestone storage milestone) = _getMilestone(id, index);
        if (milestone.status != uint8(MilestoneStatus.Disputed)) revert InvalidStatus(id, index, milestone.status);
        if (block.timestamp < uint256(milestone.disputedAt) + DISPUTE_TIMEOUT) revert TooEarly(uint256(milestone.disputedAt) + DISPUTE_TIMEOUT);
        uint256 freelancerAmount = milestone.amount / 2;
        uint256 clientAmount = milestone.amount - freelancerAmount;
        milestone.status = uint8(MilestoneStatus.Released);
        milestone.finishedAt = uint64(block.timestamp);
        escrow.releasedAmount += freelancerAmount;
        _pay(escrow.token, escrow.freelancer, freelancerAmount);
        _pay(escrow.token, escrow.client, clientAmount);
        emit DisputeExpired(id, index, freelancerAmount, clientAmount);
        _finish(id);
    }

    /// @inheritdoc IArcLanceEscrowV2
    function claim(address token, address to) external override nonReentrant {
        if (to == address(0)) revert InvalidInput();
        uint256 amount = claimable[msg.sender][token];
        if (amount == 0) revert NoCredit();
        claimable[msg.sender][token] = 0;
        // A failed withdrawal restores the caller's credit by reverting atomically.
        IERC20(token).safeTransfer(to, amount);
        emit Claimed(msg.sender, token, to, amount);
    }

    /// @inheritdoc IArcLanceEscrowV2
    function postReputation(uint256 id) external override nonReentrant returns (bool) {
        if (id >= _escrowCount) revert NotFound(id);
        EscrowInfo storage escrow = _escrows[id];
        if (escrow.finishedCount != escrow.milestoneCount) revert NotFinished();
        if (!escrow.linkAgent) revert BadAgent();
        if (escrow.reputationPosted) revert AlreadyPosted();
        return _tryPostReputation(id);
    }

    /// @inheritdoc IArcLanceEscrowV2
    function getEscrow(uint256 id) external view override returns (EscrowInfo memory) {
        if (id >= _escrowCount) revert NotFound(id);
        return _escrows[id];
    }

    /// @inheritdoc IArcLanceEscrowV2
    function getMilestone(uint256 id, uint8 index) external view override returns (Milestone memory) {
        (, Milestone storage milestone) = _getMilestone(id, index);
        return milestone;
    }

    /// @inheritdoc IArcLanceEscrowV2
    function escrowCount() external view override returns (uint256) {
        return _escrowCount;
    }

    /// @inheritdoc IArcLanceEscrowV2
    function escrowIdsOf(address account, bool asClient)
        external
        view
        override
        returns (uint256[] memory)
    {
        if (asClient) return _clientEscrowIds[account];
        return _freelancerEscrowIds[account];
    }

    /// @inheritdoc IArcLanceEscrowV2
    function escrowCountOf(address account, bool asClient) external view override returns (uint256) {
        return asClient ? _clientEscrowIds[account].length : _freelancerEscrowIds[account].length;
    }

    /// @inheritdoc IArcLanceEscrowV2
    function escrowIdsPage(address account, bool asClient, uint256 offset, uint256 limit)
        external
        view
        override
        returns (uint256[] memory ids)
    {
        uint256[] storage history = asClient ? _clientEscrowIds[account] : _freelancerEscrowIds[account];
        if (limit > 100) limit = 100;
        if (offset >= history.length) return new uint256[](0);
        uint256 remaining = history.length - offset;
        if (limit > remaining) limit = remaining;
        ids = new uint256[](limit);
        for (uint256 i; i < limit; ++i) {
            ids[i] = history[offset + i];
        }
    }

    /// @inheritdoc IArcLanceEscrowV2
    function arbiter() external view override returns (address) {
        return _arbiter;
    }

    /// @inheritdoc IArcLanceEscrowV2
    function setArbiter(address newArbiter) external override onlyOwner {
        if (newArbiter == address(0)) revert InvalidInput();
        address previousArbiter = _arbiter;
        _arbiter = newArbiter;
        emit ArbiterUpdated(previousArbiter, newArbiter);
    }

    /// @inheritdoc IArcLanceEscrowV2
    function pause() external override onlyOwner {
        _pause();
    }

    /// @inheritdoc IArcLanceEscrowV2
    function unpause() external override onlyOwner {
        _unpause();
    }

    /// @notice Ownership cannot be renounced; use the two-step ownership transfer instead.
    function renounceOwnership() public pure override {
        revert RenounceDisabled();
    }

    function _pay(address token, address to, uint256 amount) private {
        if (amount == 0) return;
        if (!IERC20(token).trySafeTransfer(to, amount)) {
            claimable[to][token] += amount;
            emit PayoutDeferred(to, token, amount);
        }
    }

    function _finish(uint256 id) private {
        EscrowInfo storage escrow = _escrows[id];
        ++escrow.finishedCount;
        if (escrow.finishedCount == escrow.milestoneCount) _tryPostReputation(id);
    }

    function _tryPostReputation(uint256 id) private returns (bool) {
        EscrowInfo storage escrow = _escrows[id];
        if (!escrow.linkAgent) return false;
        if (escrow.reputationPosted || escrow.totalAmount < MIN_REPUTATION_AMOUNT) {
            emit ReputationSkipped(id, escrow.agentId);
            return false;
        }
        if (gasleft() < IDENTITY_LOOKUP_GAS * 64 / 63 + FEEDBACK_GAS * 64 / 63 + FEEDBACK_GAS_RESERVE) {
            revert InsufficientFeedbackGas();
        }
        (bool ok, address agentOwner) = _agentOwner(escrow.agentId);
        if (!ok || agentOwner != escrow.freelancer) {
            emit ReputationSkipped(id, escrow.agentId);
            return false;
        }
        string memory outcome = escrow.releasedAmount == escrow.totalAmount
            ? "paid" : (escrow.releasedAmount > 0 ? "partial" : "refunded");
        string memory tokenSymbol = escrow.token == usdc ? "usdc" : "eurc";
        // At most five uint96 amounts sum to less than int128.max and 1e38.
        int128 value = int128(int256(escrow.releasedAmount));
        if (_sendFeedback(
            escrow.agentId, value, outcome, tokenSymbol,
            string.concat("arclance:v2:", Strings.toString(id))
        )) {
            escrow.reputationPosted = true;
            emit ReputationPosted(id, escrow.agentId, value, outcome);
            return true;
        } else {
            emit ReputationSkipped(id, escrow.agentId);
            return false;
        }
    }

    function _agentOwner(uint256 agentId) private view returns (bool ok, address owner) {
        address registry = address(identityRegistry);
        bytes memory data = abi.encodeCall(IERC8004Identity.ownerOf, (agentId));
        assembly ("memory-safe") {
            ok := staticcall(IDENTITY_LOOKUP_GAS, registry, add(data, 0x20), mload(data), 0, 0x20)
            let word := mload(0)
            ok := and(ok, and(eq(returndatasize(), 0x20), iszero(shr(160, word))))
            if ok { owner := word }
        }
    }

    function _sendFeedback(
        uint256 agentId,
        int128 value,
        string memory outcome,
        string memory tokenSymbol,
        string memory endpoint
    ) private returns (bool ok) {
        address registry = address(reputationRegistry);
        bytes memory data = abi.encodeCall(
            IERC8004Reputation.giveFeedback,
            (agentId, value, 6, outcome, tokenSymbol, endpoint, "", bytes32(0))
        );
        assembly ("memory-safe") {
            ok := call(FEEDBACK_GAS, registry, 0, add(data, 0x20), mload(data), 0, 0)
        }
    }

    function _getMilestone(uint256 id, uint8 index)
        private
        view
        returns (EscrowInfo storage escrow, Milestone storage milestone)
    {
        if (id >= _escrowCount) revert NotFound(id);
        escrow = _escrows[id];
        if (index >= escrow.milestoneCount) revert NotFound(id);
        milestone = _milestones[id][index];
    }

    function _emitEscrowCreated(uint256 id) private {
        EscrowInfo storage escrow = _escrows[id];
        emit EscrowCreated(
            id, escrow.freelancer, escrow.invoiceRef, escrow.client,
            escrow.token, escrow.totalAmount, escrow.milestoneCount
        );
    }

    function _validatedOwner(address initialOwner) private pure returns (address) {
        if (initialOwner == address(0)) revert InvalidInput();
        return initialOwner;
    }
}
