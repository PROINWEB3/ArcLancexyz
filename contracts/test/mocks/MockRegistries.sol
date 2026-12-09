// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @notice Mock ERC-8004 identity registry with hostile modes.
contract MockIdentity {
    enum Mode { Normal, Revert, Burn, Short, Dirty, Huge, Empty }

    Mode public mode;
    mapping(uint256 => address) public owners;
    mapping(uint256 => mapping(address => bool)) public operators;

    function setMode(Mode m) external {
        mode = m;
    }

    function setOwner(uint256 agentId, address o) external {
        owners[agentId] = o;
    }

    function setOperator(uint256 agentId, address op, bool ok) external {
        operators[agentId][op] = ok;
    }

    function ownerOf(uint256 agentId) external view returns (address) {
        Mode m = mode;
        address o = owners[agentId];
        if (m == Mode.Normal) {
            require(o != address(0), "nonexistent agent");
            return o;
        }
        if (m == Mode.Revert) revert("identity down");
        if (m == Mode.Burn) {
            assembly {
                invalid()
            }
        }
        if (m == Mode.Short) {
            assembly {
                mstore(0, shl(96, o))
                return(0, 31)
            }
        }
        if (m == Mode.Dirty) {
            assembly {
                mstore(0, or(o, shl(200, 1)))
                return(0, 32)
            }
        }
        if (m == Mode.Huge) {
            assembly {
                mstore(0, o)
                return(0, 50000)
            }
        }
        assembly {
            return(0, 0)
        }
    }
}

/// @notice Mock ERC-8004 reputation registry. Rejects feedback from the agent owner or an operator,
/// records the last call, and has hostile modes.
contract MockReputation {
    enum Mode { Normal, Revert, Burn, Huge }

    MockIdentity public immutable identity;
    Mode public mode;
    uint256 public callCount;
    address public lastCaller;

    error SelfFeedback();

    constructor(MockIdentity identity_) {
        identity = identity_;
    }

    function setMode(Mode m) external {
        mode = m;
    }

    function giveFeedback(uint256 agentId, int128, uint8, string calldata, string calldata, string calldata, string calldata, bytes32)
        external
    {
        Mode m = mode;
        if (m == Mode.Revert) revert("reputation down");
        if (m == Mode.Burn) {
            assembly {
                invalid()
            }
        }
        if (m == Mode.Huge) {
            assembly {
                return(0, 100000)
            }
        }
        if (msg.sender == identity.owners(agentId) || identity.operators(agentId, msg.sender)) revert SelfFeedback();
        ++callCount;
        lastCaller = msg.sender;
    }
}
