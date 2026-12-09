// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {ArcLanceEscrowV2} from "../ArcLanceEscrowV2.sol";
import {IArcLanceEscrowV2} from "../interfaces/IArcLanceEscrowV2.sol";
import {IERC8004Identity} from "../interfaces/IERC8004Identity.sol";
import {IERC8004Reputation} from "../interfaces/IERC8004Reputation.sol";
import {MockERC20} from "./mocks/MockERC20.sol";
import {MockIdentity, MockReputation} from "./mocks/MockRegistries.sol";

abstract contract EscrowTestBase is Test {
    ArcLanceEscrowV2 internal escrow;
    MockERC20 internal usdc;
    MockERC20 internal eurc;
    MockIdentity internal idReg;
    MockReputation internal repReg;

    address internal owner = makeAddr("owner");
    address internal arbiter = makeAddr("arbiter");
    address internal client = makeAddr("client");
    address internal freelancer = makeAddr("freelancer");
    address internal stranger = makeAddr("stranger");
    address internal other = makeAddr("other");

    uint256 internal constant AGENT = 7;
    bytes32 internal constant REF = keccak256("INV-007");
    uint32 internal constant DAYS = 7;
    uint256 internal constant M = 10e6; // default milestone amount (10 USDC)

    uint8 internal constant FUNDED = 0;
    uint8 internal constant DELIVERED = 1;
    uint8 internal constant APPROVED = 2;
    uint8 internal constant RELEASED = 3;
    uint8 internal constant DISPUTED = 4;
    uint8 internal constant REFUNDED = 5;

    function setUp() public virtual {
        usdc = new MockERC20("USDC", "USDC", 6);
        eurc = new MockERC20("EURC", "EURC", 6);
        idReg = new MockIdentity();
        repReg = new MockReputation(idReg);
        escrow = new ArcLanceEscrowV2(owner, address(usdc), address(eurc), arbiter, address(idReg), address(repReg));
        idReg.setOwner(AGENT, freelancer);

        usdc.mint(client, 1e15);
        eurc.mint(client, 1e15);
        vm.startPrank(client);
        usdc.approve(address(escrow), type(uint256).max);
        eurc.approve(address(escrow), type(uint256).max);
        vm.stopPrank();
    }

    // ------------------------------------------------------------ helpers

    function _ms(uint256 n, uint256 amount) internal pure returns (IArcLanceEscrowV2.MilestoneInput[] memory ms) {
        ms = new IArcLanceEscrowV2.MilestoneInput[](n);
        for (uint256 i; i < n; ++i) {
            ms[i] = IArcLanceEscrowV2.MilestoneInput({amount: amount, description: "work"});
        }
    }

    function _create(uint256 n, uint256 amount, bool link) internal returns (uint256 id) {
        vm.prank(client);
        id = escrow.createEscrow(freelancer, address(usdc), "Logo", _ms(n, amount), DAYS, REF, link, link ? AGENT : 0);
    }

    function _createMs(IArcLanceEscrowV2.MilestoneInput[] memory ms, bool link) internal returns (uint256 id) {
        vm.prank(client);
        id = escrow.createEscrow(freelancer, address(usdc), "Logo", ms, DAYS, REF, link, link ? AGENT : 0);
    }

    function _deliver(uint256 id, uint8 i) internal {
        vm.prank(freelancer);
        escrow.markDelivered(id, i, "done");
    }

    function _approve(uint256 id, uint8 i) internal {
        vm.prank(client);
        escrow.approveMilestone(id, i);
    }

    function _deliverApproveRelease(uint256 id, uint8 i) internal {
        _deliver(id, i);
        _approve(id, i);
        vm.prank(stranger);
        escrow.releaseMilestone(id, i);
    }

    function _dispute(uint256 id, uint8 i) internal {
        _deliver(id, i);
        vm.prank(client);
        escrow.disputeMilestone(id, i, "bad");
    }

    function _status(uint256 id, uint8 i) internal view returns (uint8) {
        return escrow.getMilestone(id, i).status;
    }

    function _err(bytes4 sel) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(sel);
    }
}
