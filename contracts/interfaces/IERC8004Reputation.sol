// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @notice Minimal verified ERC-8004 reputation registry API used by ArcLance.
interface IERC8004Reputation {
    /// @notice Records feedback from a caller that is not the agent owner or operator.
    function giveFeedback(
        uint256 agentId,
        int128 value,
        uint8 valueDecimals,
        string calldata tag1,
        string calldata tag2,
        string calldata endpoint,
        string calldata feedbackURI,
        bytes32 feedbackHash
    ) external;
}
