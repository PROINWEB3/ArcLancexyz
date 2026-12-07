// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {EscrowTestBase} from "./ArcLanceEscrowV2.Base.t.sol";
import {ArcLanceEscrowV2} from "../ArcLanceEscrowV2.sol";
import {IArcLanceEscrowV2} from "../interfaces/IArcLanceEscrowV2.sol";

contract EscrowAdminTest is EscrowTestBase {
    // ------------------------------------------------------------ constructor

    function test_ConstructorStoresConfig() public view {
        assertEq(escrow.owner(), owner);
        assertEq(escrow.arbiter(), arbiter);
        assertEq(escrow.usdc(), address(usdc));
        assertEq(escrow.eurc(), address(eurc));
        assertEq(address(escrow.identityRegistry()), address(idReg));
        assertEq(address(escrow.reputationRegistry()), address(repReg));
        assertFalse(escrow.paused());
        assertEq(escrow.escrowCount(), 0);
        assertEq(escrow.MAX_MILESTONES(), 5);
        assertEq(escrow.MAX_DELIVERY_DAYS(), 180);
        assertEq(escrow.REVIEW_WINDOW(), 10 days);
        assertEq(escrow.DISPUTE_TIMEOUT(), 30 days);
        assertEq(escrow.MIN_REPUTATION_AMOUNT(), 5_000_000);
        assertEq(escrow.FEEDBACK_GAS(), 250_000);
        assertEq(escrow.FEEDBACK_GAS_RESERVE(), 50_000);
        assertEq(escrow.MAX_MILESTONE_AMOUNT(), type(uint96).max);
    }

    function _deploy(address o, address u, address e, address a, address i, address r) internal returns (ArcLanceEscrowV2) {
        return new ArcLanceEscrowV2(o, u, e, a, i, r);
    }

    function test_ConstructorRejectsZeroAddresses() public {
        bytes memory err = _err(IArcLanceEscrowV2.InvalidInput.selector);
        address u = address(usdc);
        address e = address(eurc);
        address i = address(idReg);
        address r = address(repReg);
        vm.expectRevert(err);
        _deploy(address(0), u, e, arbiter, i, r);
        vm.expectRevert(err);
        _deploy(owner, address(0), e, arbiter, i, r);
        vm.expectRevert(err);
        _deploy(owner, u, address(0), arbiter, i, r);
        vm.expectRevert(err);
        _deploy(owner, u, e, address(0), i, r);
        vm.expectRevert(err);
        _deploy(owner, u, e, arbiter, address(0), r);
        vm.expectRevert(err);
        _deploy(owner, u, e, arbiter, i, address(0));
    }

    function test_ConstructorRejectsEqualTokens() public {
        vm.expectRevert(_err(IArcLanceEscrowV2.InvalidInput.selector));
        _deploy(owner, address(usdc), address(usdc), arbiter, address(idReg), address(repReg));
    }

    function test_ConstructorRejectsRegistriesWithoutCode() public {
        bytes memory err = _err(IArcLanceEscrowV2.InvalidInput.selector);
        vm.expectRevert(err);
        _deploy(owner, address(usdc), address(eurc), arbiter, makeAddr("eoa1"), address(repReg));
        vm.expectRevert(err);
        _deploy(owner, address(usdc), address(eurc), arbiter, address(idReg), makeAddr("eoa2"));
    }

    // ------------------------------------------------------------ pause

    function test_PauseOnlyOwnerAndBlocksOnlyCreateEscrow() public {
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        escrow.pause();

        vm.prank(owner);
        escrow.pause();
        assertTrue(escrow.paused());

        vm.prank(client);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        escrow.createEscrow(freelancer, address(usdc), "t", _ms(1, M), DAYS, REF, false, 0);

        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        escrow.unpause();

        vm.prank(owner);
        escrow.unpause();
        assertFalse(escrow.paused());
        _create(1, M, false);
    }

    function test_ExistingFlowsContinueWhilePaused() public {
        // set up escrows in different states, then pause
        uint256 a = _create(2, M, true); // approve+release path, then final reputation
        uint256 b = _create(1, M, false); // dispute -> arbiter
        uint256 c = _create(1, M, false); // dispute -> expire
        uint256 d = _create(1, M, false); // undelivered -> refund
        uint256 e = _create(1, M, false); // silent client -> release after window
        _deliver(b, 0);
        _deliver(c, 0);
        _deliver(e, 0);
        vm.startPrank(client);
        escrow.disputeMilestone(b, 0, "x");
        escrow.disputeMilestone(c, 0, "x");
        vm.stopPrank();

        vm.prank(owner);
        escrow.pause();

        // deliver / approve / release (and reputation) while paused
        _deliverApproveRelease(a, 0);
        _deliverApproveRelease(a, 1);
        assertTrue(escrow.getEscrow(a).reputationPosted);
        // arbiter resolves
        vm.prank(arbiter);
        escrow.resolveDispute(b, 0, true);
        // refund undelivered + expiry + review-window release
        vm.warp(block.timestamp + 31 days);
        vm.prank(client);
        escrow.refundUndelivered(d, 0);
        escrow.expireDispute(c, 0);
        escrow.releaseMilestone(e, 0);

        assertEq(_status(b, 0), RELEASED);
        assertEq(_status(c, 0), RELEASED);
        assertEq(_status(d, 0), REFUNDED);
        assertEq(_status(e, 0), RELEASED);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function test_ClaimAndPostReputationWorkWhilePaused() public {
        uint256 id = _create(1, M, true);
        usdc.setBlocked(freelancer, true);
        _deliverApproveRelease(id, 0);
        assertEq(escrow.claimable(freelancer, address(usdc)), M);
        vm.prank(owner);
        escrow.pause();
        usdc.setBlocked(freelancer, false);
        vm.prank(freelancer);
        escrow.claim(address(usdc), other);
        assertEq(usdc.balanceOf(other), M);
    }

    // ------------------------------------------------------------ ownership

    function test_RenounceOwnershipIsDisabledForEveryone() public {
        vm.prank(owner);
        vm.expectRevert(_err(IArcLanceEscrowV2.RenounceDisabled.selector));
        escrow.renounceOwnership();
        vm.prank(stranger);
        vm.expectRevert(_err(IArcLanceEscrowV2.RenounceDisabled.selector));
        escrow.renounceOwnership();
        assertEq(escrow.owner(), owner);
    }

    function test_TwoStepOwnershipTransfer() public {
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        escrow.transferOwnership(other);

        vm.prank(owner);
        escrow.transferOwnership(other);
        assertEq(escrow.owner(), owner, "owner unchanged until accepted");
        assertEq(escrow.pendingOwner(), other);

        // pending owner has no powers yet
        vm.prank(other);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, other));
        escrow.pause();

        // only the pending owner may accept
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        escrow.acceptOwnership();

        vm.prank(other);
        escrow.acceptOwnership();
        assertEq(escrow.owner(), other);
        assertEq(escrow.pendingOwner(), address(0));

        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, owner));
        escrow.pause();
        vm.prank(other);
        escrow.pause();
    }

    // ------------------------------------------------------------ pagination

    function _createMany(uint256 n) internal {
        usdc.mint(client, n * M);
        for (uint256 i; i < n; ++i) {
            _create(1, M, false);
        }
    }

    function test_PaginationCountsAndFullList() public {
        _createMany(7);
        assertEq(escrow.escrowCountOf(client, true), 7);
        assertEq(escrow.escrowCountOf(client, false), 0);
        assertEq(escrow.escrowCountOf(freelancer, false), 7);
        assertEq(escrow.escrowCountOf(freelancer, true), 0);
        assertEq(escrow.escrowCountOf(stranger, true), 0);
        assertEq(escrow.escrowIdsOf(client, true).length, 7);
        assertEq(escrow.escrowIdsOf(freelancer, false).length, 7);
        assertEq(escrow.escrowIdsOf(freelancer, false)[3], 3);
    }

    function test_PaginationPagesAndClamping() public {
        _createMany(7);
        uint256[] memory p = escrow.escrowIdsPage(client, true, 0, 3);
        assertEq(p.length, 3);
        assertEq(p[0], 0);
        assertEq(p[2], 2);

        p = escrow.escrowIdsPage(client, true, 5, 10); // limit clamped to remaining
        assertEq(p.length, 2);
        assertEq(p[0], 5);
        assertEq(p[1], 6);

        p = escrow.escrowIdsPage(freelancer, false, 2, 2);
        assertEq(p.length, 2);
        assertEq(p[0], 2);
        assertEq(p[1], 3);

        assertEq(escrow.escrowIdsPage(client, true, 7, 5).length, 0, "offset == length");
        assertEq(escrow.escrowIdsPage(client, true, 8, 5).length, 0, "offset past end");
        assertEq(escrow.escrowIdsPage(client, true, type(uint256).max, 5).length, 0, "huge offset");
        assertEq(escrow.escrowIdsPage(client, true, 0, 0).length, 0, "zero limit");
        assertEq(escrow.escrowIdsPage(stranger, true, 0, 5).length, 0, "unknown account");
        assertEq(escrow.escrowIdsPage(client, true, 0, type(uint256).max).length, 7, "huge limit");
    }

    function test_PaginationLimitCappedAt100() public {
        _createMany(105);
        assertEq(escrow.escrowIdsPage(client, true, 0, 1000).length, 100);
        uint256[] memory tail = escrow.escrowIdsPage(client, true, 100, 1000);
        assertEq(tail.length, 5);
        assertEq(tail[4], 104);
    }

    function testFuzz_PaginationMatchesFullList(uint8 n, uint256 offset, uint256 limit) public {
        n = uint8(bound(n, 0, 12));
        _createMany(n);
        offset = bound(offset, 0, 20);
        limit = bound(limit, 0, 20);
        uint256[] memory all = escrow.escrowIdsOf(client, true);
        uint256[] memory page = escrow.escrowIdsPage(client, true, offset, limit);
        uint256 expectLen = offset >= n ? 0 : (n - offset < limit ? n - offset : limit);
        assertEq(page.length, expectLen);
        for (uint256 i; i < page.length; ++i) {
            assertEq(page[i], all[offset + i]);
        }
    }
}
