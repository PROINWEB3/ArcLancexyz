// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {EscrowTestBase} from "./ArcLanceEscrowV2.Base.t.sol";
import {IArcLanceEscrowV2} from "../interfaces/IArcLanceEscrowV2.sol";

contract EscrowDisputeTest is EscrowTestBase {
    address internal newArbiter = makeAddr("newArbiter");

    function _escrowSlot(uint256 id) internal pure returns (bytes32) {
        return keccak256(abi.encode(id, uint256(4))); // _escrows is storage slot 4
    }

    // ------------------------------------------------------------ resolution

    function test_ArbiterResolvesToFreelancer() public {
        uint256 id = _create(1, M, false);
        _dispute(id, 0);

        vm.expectEmit(true, false, false, true, address(escrow));
        emit IArcLanceEscrowV2.MilestoneReleased(id, 0, M);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit IArcLanceEscrowV2.DisputeResolved(id, 0, arbiter, true, M);
        vm.prank(arbiter);
        escrow.resolveDispute(id, 0, true);

        assertEq(_status(id, 0), RELEASED);
        assertEq(usdc.balanceOf(freelancer), M);
        assertEq(usdc.balanceOf(address(escrow)), 0);
        assertEq(escrow.getEscrow(id).releasedAmount, M);
        assertEq(escrow.getEscrow(id).finishedCount, 1);
        assertEq(escrow.getMilestone(id, 0).finishedAt, block.timestamp);
    }

    function test_ArbiterResolvesToClient() public {
        uint256 id = _create(1, M, false);
        _dispute(id, 0);

        vm.expectEmit(true, false, false, true, address(escrow));
        emit IArcLanceEscrowV2.MilestoneRefunded(id, 0, M);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit IArcLanceEscrowV2.DisputeResolved(id, 0, arbiter, false, M);
        vm.prank(arbiter);
        escrow.resolveDispute(id, 0, false);

        assertEq(_status(id, 0), REFUNDED);
        assertEq(usdc.balanceOf(freelancer), 0);
        assertEq(usdc.balanceOf(client), 1e15);
        assertEq(escrow.getEscrow(id).releasedAmount, 0);
        assertEq(escrow.getEscrow(id).finishedCount, 1);
    }

    function test_ResolveRevertsForNonArbiter() public {
        uint256 id = _create(1, M, false);
        _dispute(id, 0);
        address[4] memory callers = [client, freelancer, owner, stranger];
        for (uint256 i; i < callers.length; ++i) {
            vm.prank(callers[i]);
            vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.NotAuthorized.selector, callers[i]));
            escrow.resolveDispute(id, 0, true);
        }
    }

    function test_ResolveRevertsWhenNotDisputedOrAlreadyResolved() public {
        uint256 id = _create(1, M, false);
        vm.prank(arbiter);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.InvalidStatus.selector, id, 0, FUNDED));
        escrow.resolveDispute(id, 0, true);

        _deliver(id, 0);
        vm.prank(arbiter);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.InvalidStatus.selector, id, 0, DELIVERED));
        escrow.resolveDispute(id, 0, true);

        vm.prank(client);
        escrow.disputeMilestone(id, 0, "bad");
        vm.prank(arbiter);
        escrow.resolveDispute(id, 0, true);
        vm.prank(arbiter);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.InvalidStatus.selector, id, 0, RELEASED));
        escrow.resolveDispute(id, 0, false);
        assertEq(usdc.balanceOf(freelancer), M);
    }

    // ------------------------------------------------------------ arbiter snapshot

    function test_SetArbiterOnlyOwnerNonZeroAndEmits() public {
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        escrow.setArbiter(newArbiter);

        vm.prank(owner);
        vm.expectRevert(_err(IArcLanceEscrowV2.InvalidInput.selector));
        escrow.setArbiter(address(0));

        vm.expectEmit(true, true, false, false, address(escrow));
        emit IArcLanceEscrowV2.ArbiterUpdated(arbiter, newArbiter);
        vm.prank(owner);
        escrow.setArbiter(newArbiter);
        assertEq(escrow.arbiter(), newArbiter);
    }

    function test_ArbiterSnapshotPerEscrow() public {
        uint256 oldId = _create(1, M, false);
        _dispute(oldId, 0);

        vm.prank(owner);
        escrow.setArbiter(newArbiter);

        uint256 newId = _create(1, M, false);
        _dispute(newId, 0);
        assertEq(escrow.getEscrow(oldId).arbiter, arbiter);
        assertEq(escrow.getEscrow(newId).arbiter, newArbiter);

        // the new arbiter cannot touch the pre-existing escrow
        vm.prank(newArbiter);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.NotAuthorized.selector, newArbiter));
        escrow.resolveDispute(oldId, 0, true);
        // the old arbiter cannot touch the new escrow
        vm.prank(arbiter);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.NotAuthorized.selector, arbiter));
        escrow.resolveDispute(newId, 0, true);

        // each resolves its own
        vm.prank(arbiter);
        escrow.resolveDispute(oldId, 0, true);
        vm.prank(newArbiter);
        escrow.resolveDispute(newId, 0, false);
        assertEq(_status(oldId, 0), RELEASED);
        assertEq(_status(newId, 0), REFUNDED);
    }

    function test_ArbiterChangedToPartyDoesNotAffectExistingEscrow() public {
        uint256 id = _create(1, M, false);
        _dispute(id, 0);
        vm.prank(owner);
        escrow.setArbiter(client);

        // the client (now the global arbiter) cannot self-judge the escrow it is a party to
        vm.prank(client);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.NotAuthorized.selector, client));
        escrow.resolveDispute(id, 0, false);
        // the snapshotted arbiter still can
        vm.prank(arbiter);
        escrow.resolveDispute(id, 0, true);
        assertEq(usdc.balanceOf(freelancer), M);
    }

    function test_ArbiterConflictAtCreationAfterArbiterRotation() public {
        vm.prank(owner);
        escrow.setArbiter(client);
        vm.prank(client);
        vm.expectRevert(_err(IArcLanceEscrowV2.ArbiterConflict.selector));
        escrow.createEscrow(freelancer, address(usdc), "t", _ms(1, M), DAYS, REF, false, 0);

        vm.prank(owner);
        escrow.setArbiter(freelancer);
        vm.prank(client);
        vm.expectRevert(_err(IArcLanceEscrowV2.ArbiterConflict.selector));
        escrow.createEscrow(freelancer, address(usdc), "t", _ms(1, M), DAYS, REF, false, 0);
    }

    /// The resolution-time conflict check is unreachable through the public API because the snapshot is
    /// conflict-free at creation and parties are immutable. It is exercised by corrupting storage directly
    /// (implementation-aware: _escrows is slot 4, arbiter is the third word of EscrowInfo).
    function test_ArbiterConflictAtResolutionWhenSnapshotIsAParty_Freelancer() public {
        uint256 id = _create(1, M, false);
        _dispute(id, 0);
        vm.store(address(escrow), bytes32(uint256(_escrowSlot(id)) + 2), bytes32(uint256(uint160(freelancer))));
        vm.prank(freelancer);
        vm.expectRevert(_err(IArcLanceEscrowV2.ArbiterConflict.selector));
        escrow.resolveDispute(id, 0, true);
    }

    function test_ArbiterConflictAtResolutionWhenSnapshotIsAParty_Client() public {
        uint256 id = _create(1, M, false);
        _dispute(id, 0);
        vm.store(address(escrow), bytes32(uint256(_escrowSlot(id)) + 2), bytes32(uint256(uint160(client))));
        vm.prank(client);
        vm.expectRevert(_err(IArcLanceEscrowV2.ArbiterConflict.selector));
        escrow.resolveDispute(id, 0, false);
    }

    // ------------------------------------------------------------ expiry

    function test_ExpireDisputeBeforeThirtyDaysReverts() public {
        uint256 id = _create(1, M, false);
        _dispute(id, 0);
        uint256 eligible = block.timestamp + 30 days;
        vm.warp(eligible - 1);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.TooEarly.selector, eligible));
        escrow.expireDispute(id, 0);
    }

    function test_ExpireDisputeAfterThirtyDaysSplitsHalfRoundedDownToFreelancer() public {
        uint256 odd = 10e6 + 1;
        uint256 id = _create(1, odd, false);
        _dispute(id, 0);
        vm.warp(block.timestamp + 30 days); // exactly the boundary

        vm.expectEmit(true, false, false, true, address(escrow));
        emit IArcLanceEscrowV2.DisputeExpired(id, 0, odd / 2, odd - odd / 2);
        vm.prank(stranger);
        escrow.expireDispute(id, 0);

        assertEq(usdc.balanceOf(freelancer), odd / 2);
        assertEq(usdc.balanceOf(client), 1e15 - odd + (odd - odd / 2));
        assertEq(usdc.balanceOf(address(escrow)), 0);
        assertEq(escrow.getEscrow(id).releasedAmount, odd / 2, "only freelancer half counts");
        assertEq(_status(id, 0), RELEASED);
        assertEq(escrow.getEscrow(id).finishedCount, 1);
    }

    function test_ExpireDisputeRevertsOnWrongStatusAndSecondCall() public {
        uint256 id = _create(1, M, false);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.InvalidStatus.selector, id, 0, FUNDED));
        escrow.expireDispute(id, 0);
        _dispute(id, 0);
        vm.warp(block.timestamp + 31 days);
        escrow.expireDispute(id, 0);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.InvalidStatus.selector, id, 0, RELEASED));
        escrow.expireDispute(id, 0);
    }

    function test_ArbiterCanStillResolveAfterTimeoutUntilSomeoneExpires() public {
        uint256 id = _create(1, M, false);
        _dispute(id, 0);
        vm.warp(block.timestamp + 90 days);
        vm.prank(arbiter);
        escrow.resolveDispute(id, 0, true);
        assertEq(usdc.balanceOf(freelancer), M);
    }

    function testFuzz_ExpireSplitConservesAmount(uint96 amount, uint32 extra) public {
        amount = uint96(bound(amount, 1, 1e12));
        uint256 id = _create(1, amount, false);
        _dispute(id, 0);
        vm.warp(block.timestamp + 30 days + bound(extra, 0, 365 days));
        uint256 cBefore = usdc.balanceOf(client);
        escrow.expireDispute(id, 0);
        assertEq(usdc.balanceOf(freelancer), amount / 2);
        assertEq(usdc.balanceOf(client) - cBefore, amount - amount / 2);
        assertEq(usdc.balanceOf(freelancer) + (usdc.balanceOf(client) - cBefore), amount);
        assertEq(escrow.getEscrow(id).releasedAmount, amount / 2);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }
}
