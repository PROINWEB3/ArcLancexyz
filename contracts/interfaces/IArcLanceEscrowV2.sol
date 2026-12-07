// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC8004Identity} from "./IERC8004Identity.sol";
import {IERC8004Reputation} from "./IERC8004Reputation.sol";

/// @notice ArcLance V2 milestone escrow types and application API.
/// @dev Ownership and pause introspection are additionally inherited from OpenZeppelin.
interface IArcLanceEscrowV2 {
    enum MilestoneStatus { Funded, Delivered, Approved, Released, Disputed, Refunded }

    struct MilestoneInput {
        uint256 amount;
        string description;
    }

    struct EscrowInfo {
        address client;
        address freelancer;
        /// @notice Arbiter snapshotted at creation; later global updates do not affect this escrow.
        address arbiter;
        address token;
        string title;
        uint256 totalAmount;
        uint256 releasedAmount;
        uint64 createdAt;
        uint32 deliveryDays;
        uint8 milestoneCount;
        uint8 finishedCount;
        bytes32 invoiceRef;
        uint256 agentId;
        bool linkAgent;
        bool reputationPosted;
    }

    struct Milestone {
        uint256 amount;
        string description;
        uint8 status;
        uint64 deliveredAt;
        string deliveryNote;
        uint64 approvedAt;
        uint64 finishedAt;
        uint64 disputedAt;
    }

    error NotAuthorized(address caller);
    error UnsupportedToken(address token);
    error InvalidInput();
    error NotFound(uint256 id);
    error InvalidStatus(uint256 id, uint8 index, uint8 actual);
    error TooEarly(uint256 eligibleAt);
    error ReviewWindowClosed(uint256 closedAt);
    error ArbiterConflict();
    error BadAgent();
    error NoCredit();
    error NotFinished();
    error AlreadyPosted();
    error InsufficientFeedbackGas();
    error RenounceDisabled();

    event EscrowCreated(
        uint256 indexed id, address indexed freelancer, bytes32 indexed invoiceRef,
        address client, address token, uint256 total, uint8 milestones
    );
    event MilestoneDelivered(uint256 indexed id, uint8 index, string note);
    event MilestoneApproved(uint256 indexed id, uint8 index);
    event MilestoneReleased(uint256 indexed id, uint8 index, uint256 amount);
    event MilestoneDisputed(uint256 indexed id, uint8 index, address indexed by, string reason);
    event MilestoneRefunded(uint256 indexed id, uint8 index, uint256 amount);
    event DisputeResolved(
        uint256 indexed id, uint8 index, address indexed arbiter, bool releasedToFreelancer, uint256 amount
    );
    event DisputeExpired(uint256 indexed id, uint8 index, uint256 freelancerAmount, uint256 clientAmount);
    event PayoutDeferred(address indexed account, address indexed token, uint256 amount);
    event Claimed(address indexed account, address indexed token, address indexed to, uint256 amount);
    event ArbiterUpdated(address indexed previousArbiter, address indexed newArbiter);
    event ReputationPosted(uint256 indexed id, uint256 indexed agentId, int128 value, string outcome);
    event ReputationSkipped(uint256 indexed id, uint256 indexed agentId);

    /// @notice Creates and funds 1 to 5 milestones; IDs start at zero.
    function createEscrow(
        address freelancer, address token, string calldata title, MilestoneInput[] calldata milestones,
        uint32 deliveryDays, bytes32 invoiceRef, bool linkAgent, uint256 agentId
    ) external returns (uint256 id);
    /// @notice Freelancer marks a Funded milestone Delivered with a 1 to 280 byte note.
    function markDelivered(uint256 id, uint8 index, string calldata note) external;
    /// @notice Client approves a Delivered milestone for immediate release by anyone.
    function approveMilestone(uint256 id, uint8 index) external;
    /// @notice Pays freelancer for an Approved milestone or a Delivered one after review.
    function releaseMilestone(uint256 id, uint8 index) external;
    /// @notice Client disputes Delivered work strictly before the review deadline.
    function disputeMilestone(uint256 id, uint8 index, string calldata reason) external;
    /// @notice Client refunds a still Funded milestone at or after its delivery deadline.
    function refundUndelivered(uint256 id, uint8 index) external;
    /// @notice Nonconflicted arbiter snapshotted at escrow creation resolves a Disputed milestone.
    function resolveDispute(uint256 id, uint8 index, bool toFreelancer) external;
    /// @notice Splits a stale dispute, rounding the freelancer's half down.
    function expireDispute(uint256 id, uint8 index) external;
    /// @notice Withdraws the caller's whole token credit to a nonzero address.
    function claim(address token, address to) external;
    /// @notice Retries feedback for a finished linked job; returns whether it posted.
    function postReputation(uint256 id) external returns (bool);
    /// @notice Owner selects a nonzero arbiter for future escrows only; existing snapshots are unchanged.
    function setArbiter(address newArbiter) external;
    /// @notice Owner pauses creation only.
    function pause() external;
    /// @notice Owner resumes creation.
    function unpause() external;
    /// @notice Returns a job header or reverts if it does not exist.
    function getEscrow(uint256 id) external view returns (EscrowInfo memory);
    /// @notice Returns a milestone or reverts if it does not exist.
    function getMilestone(uint256 id, uint8 index) external view returns (Milestone memory);
    /// @notice Returns the number of escrows created.
    function escrowCount() external view returns (uint256);
    /// @notice Returns IDs associated with the account's selected role.
    function escrowIdsOf(address account, bool asClient) external view returns (uint256[] memory);
    /// @notice Returns the number of IDs associated with the account's selected role.
    function escrowCountOf(address account, bool asClient) external view returns (uint256);
    /// @notice Returns a page of IDs; limit is clamped to 100 and an offset past the end returns empty.
    function escrowIdsPage(address account, bool asClient, uint256 offset, uint256 limit)
        external view returns (uint256[] memory);
    /// @notice Returns deferred token credit belonging to the account.
    function claimable(address account, address token) external view returns (uint256);
    /// @notice Returns the arbiter for future escrows; existing escrows use their stored snapshot.
    function arbiter() external view returns (address);
    /// @notice Returns the immutable USDC address.
    function usdc() external view returns (address);
    /// @notice Returns the immutable EURC address.
    function eurc() external view returns (address);
    /// @notice Returns the immutable identity registry.
    function identityRegistry() external view returns (IERC8004Identity);
    /// @notice Returns the immutable reputation registry.
    function reputationRegistry() external view returns (IERC8004Reputation);
}
