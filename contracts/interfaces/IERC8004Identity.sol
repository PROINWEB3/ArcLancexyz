// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @notice Minimal ERC-8004 identity registry API used by ArcLance.
interface IERC8004Identity {
    /// @notice Returns the agent owner; reverts if the agent does not exist.
    function ownerOf(uint256 agentId) external view returns (address);
}
