// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {EscrowTestBase} from "./ArcLanceEscrowV2.Base.t.sol";
import {IArcLanceEscrowV2} from "../interfaces/IArcLanceEscrowV2.sol";
import {MockERC20} from "./mocks/MockERC20.sol";

contract EscrowDeferredTest is EscrowTestBase {
    function _credit(address who) internal view returns (uint256) {
        return escrow.claimable(who, address(usdc));
    }

    // ------------------------------------------------------------ blocked freelancer

    function test_BlockedFreelancerPayoutIsDeferredAndEscrowCompletes() public {
        uint256 id = _create(1, M, false);
        _deliver(id, 0);
        _approve(id, 0);
        usdc.setBlocked(freelancer, true);

        vm.expectEmit(true, true, false, true, address(escrow));
        emit IArcLanceEscrowV2.PayoutDeferred(freelancer, address(usdc), M);
        vm.expectEmit(true, false, false, true, address(escrow));
        emit IArcLanceEscrowV2.MilestoneReleased(id, 0, M);
        escrow.releaseMilestone(id, 0);

        assertEq(_status(id, 0), RELEASED);
        assertEq(escrow.getEscrow(id).finishedCount, 1, "milestone finished");
        assertEq(escrow.getEscrow(id).releasedAmount, M);
        assertEq(_credit(freelancer), M);
        assertEq(usdc.balanceOf(freelancer), 0);
        assertEq(usdc.balanceOf(address(escrow)), M, "funds stay until claimed");

        // cannot be released again to double-credit
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.InvalidStatus.selector, id, 0, RELEASED));
        escrow.releaseMilestone(id, 0);
    }

    function test_BlockedFreelancerClaimsToAnotherAddress() public {
        uint256 id = _create(1, M, false);
        usdc.setBlocked(freelancer, true);
        _deliverApproveRelease(id, 0);

        vm.expectEmit(true, true, true, true, address(escrow));
        emit IArcLanceEscrowV2.Claimed(freelancer, address(usdc), other, M);
        vm.prank(freelancer); // the blocked account itself redirects the credit
        escrow.claim(address(usdc), other);

        assertEq(usdc.balanceOf(other), M);
        assertEq(_credit(freelancer), 0);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function test_ClaimWithNoCreditReverts() public {
        vm.prank(stranger);
        vm.expectRevert(_err(IArcLanceEscrowV2.NoCredit.selector));
        escrow.claim(address(usdc), stranger);

        // a credit in one token does not allow claiming another, nor can others take it
        uint256 id = _create(1, M, false);
        usdc.setBlocked(freelancer, true);
        _deliverApproveRelease(id, 0);
        vm.prank(freelancer);
        vm.expectRevert(_err(IArcLanceEscrowV2.NoCredit.selector));
        escrow.claim(address(eurc), other);
        vm.prank(client);
        vm.expectRevert(_err(IArcLanceEscrowV2.NoCredit.selector));
        escrow.claim(address(usdc), client);
        vm.prank(stranger);
        vm.expectRevert(_err(IArcLanceEscrowV2.NoCredit.selector));
        escrow.claim(address(usdc), stranger);
        assertEq(_credit(freelancer), M);
    }

    function test_ClaimToZeroAddressReverts() public {
        uint256 id = _create(1, M, false);
        usdc.setBlocked(freelancer, true);
        _deliverApproveRelease(id, 0);
        vm.prank(freelancer);
        vm.expectRevert(_err(IArcLanceEscrowV2.InvalidInput.selector));
        escrow.claim(address(usdc), address(0));
        assertEq(_credit(freelancer), M);
    }

    function test_FailedClaimRestoresCredit() public {
        uint256 id = _create(1, M, false);
        usdc.setBlocked(freelancer, true);
        _deliverApproveRelease(id, 0);

        // destination is blocked too: the token transfer reverts and the credit must survive
        usdc.setBlocked(other, true);
        vm.prank(freelancer);
        vm.expectRevert();
        escrow.claim(address(usdc), other);
        assertEq(_credit(freelancer), M, "credit restored");
        assertEq(usdc.balanceOf(address(escrow)), M);

        // retry to a good address
        vm.prank(freelancer);
        escrow.claim(address(usdc), stranger);
        assertEq(usdc.balanceOf(stranger), M);
        assertEq(_credit(freelancer), 0);

        // second claim has nothing left
        vm.prank(freelancer);
        vm.expectRevert(_err(IArcLanceEscrowV2.NoCredit.selector));
        escrow.claim(address(usdc), stranger);
    }

    function test_CreditsAccumulateAcrossMilestones() public {
        uint256 id = _create(3, M, false);
        usdc.setBlocked(freelancer, true);
        for (uint8 i; i < 3; ++i) _deliverApproveRelease(id, i);
        assertEq(_credit(freelancer), 3 * M);
        assertEq(escrow.getEscrow(id).finishedCount, 3);
        vm.prank(freelancer);
        escrow.claim(address(usdc), other);
        assertEq(usdc.balanceOf(other), 3 * M);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function test_PayoutRecoversOnceUnblocked() public {
        uint256 id = _create(2, M, false);
        usdc.setBlocked(freelancer, true);
        _deliverApproveRelease(id, 0);
        usdc.setBlocked(freelancer, false);
        _deliverApproveRelease(id, 1);
        assertEq(usdc.balanceOf(freelancer), M, "second milestone paid directly");
        assertEq(_credit(freelancer), M, "first still deferred");
        vm.prank(freelancer);
        escrow.claim(address(usdc), freelancer);
        assertEq(usdc.balanceOf(freelancer), 2 * M);
    }

    // ------------------------------------------------------------ blocked client

    function test_BlockedClientRefundUndeliveredIsDeferred() public {
        uint256 id = _create(1, M, false);
        vm.warp(block.timestamp + uint256(DAYS) * 1 days);
        usdc.setBlocked(client, true);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit IArcLanceEscrowV2.PayoutDeferred(client, address(usdc), M);
        vm.prank(client);
        escrow.refundUndelivered(id, 0);

        assertEq(_status(id, 0), REFUNDED);
        assertEq(escrow.getEscrow(id).finishedCount, 1);
        assertEq(_credit(client), M);

        uint256 before = usdc.balanceOf(other);
        vm.prank(client);
        escrow.claim(address(usdc), other);
        assertEq(usdc.balanceOf(other) - before, M);
    }

    function test_BlockedClientArbiterRefundIsDeferred() public {
        uint256 id = _create(1, M, false);
        _dispute(id, 0);
        usdc.setBlocked(client, true);
        vm.prank(arbiter);
        escrow.resolveDispute(id, 0, false);
        assertEq(_status(id, 0), REFUNDED);
        assertEq(_credit(client), M);
        assertEq(escrow.getEscrow(id).releasedAmount, 0);
    }

    function test_ArbiterReleaseToBlockedFreelancerIsDeferred() public {
        uint256 id = _create(1, M, false);
        _dispute(id, 0);
        usdc.setBlocked(freelancer, true);
        vm.prank(arbiter);
        escrow.resolveDispute(id, 0, true);
        assertEq(_status(id, 0), RELEASED);
        assertEq(_credit(freelancer), M);
    }

    // ------------------------------------------------------------ expiry split with blocked parties

    function _expiredDispute(uint256 amount) internal returns (uint256 id) {
        id = _create(1, amount, false);
        _dispute(id, 0);
        vm.warp(block.timestamp + 30 days);
    }

    function test_ExpireWithBlockedFreelancerDefersOnlyFreelancerHalf() public {
        uint256 odd = M + 1;
        uint256 id = _expiredDispute(odd);
        uint256 cBefore = usdc.balanceOf(client);
        usdc.setBlocked(freelancer, true);
        escrow.expireDispute(id, 0);
        assertEq(_credit(freelancer), odd / 2);
        assertEq(usdc.balanceOf(client) - cBefore, odd - odd / 2);
        assertEq(escrow.getEscrow(id).releasedAmount, odd / 2);
        assertEq(usdc.balanceOf(address(escrow)), odd / 2);
        assertEq(escrow.getEscrow(id).finishedCount, 1);
    }

    function test_ExpireWithBlockedClientDefersOnlyClientHalf() public {
        uint256 odd = M + 1;
        uint256 id = _expiredDispute(odd);
        usdc.setBlocked(client, true);
        escrow.expireDispute(id, 0);
        assertEq(_credit(client), odd - odd / 2);
        assertEq(usdc.balanceOf(freelancer), odd / 2);
        assertEq(usdc.balanceOf(address(escrow)), odd - odd / 2);
    }

    function test_ExpireWithBothBlockedStillFinishesAndBothClaim() public {
        uint256 id = _expiredDispute(M);
        usdc.setBlocked(client, true);
        usdc.setBlocked(freelancer, true);
        escrow.expireDispute(id, 0);
        assertEq(_credit(client), M / 2);
        assertEq(_credit(freelancer), M / 2);
        assertEq(_status(id, 0), RELEASED);
        assertEq(usdc.balanceOf(address(escrow)), M);

        vm.prank(client);
        escrow.claim(address(usdc), other);
        vm.prank(freelancer);
        escrow.claim(address(usdc), stranger);
        assertEq(usdc.balanceOf(other), M / 2);
        assertEq(usdc.balanceOf(stranger), M / 2);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function test_BlockedFreelancerFinalMilestoneStillPostsReputation() public {
        uint256 id = _create(2, M, true);
        usdc.setBlocked(freelancer, true);
        _deliverApproveRelease(id, 0);
        _deliverApproveRelease(id, 1);
        IArcLanceEscrowV2.EscrowInfo memory e = escrow.getEscrow(id);
        assertEq(e.finishedCount, 2);
        assertTrue(e.reputationPosted);
        assertEq(repReg.callCount(), 1);
    }

    function testFuzz_BlockedPartiesNeverBreakConservation(uint96 amount, bool blockF, bool blockC, bool toFreelancer) public {
        amount = uint96(bound(amount, 1, 1e12));
        uint256 id = _create(1, amount, false);
        _dispute(id, 0);
        usdc.setBlocked(freelancer, blockF);
        usdc.setBlocked(client, blockC);
        vm.prank(arbiter);
        escrow.resolveDispute(id, 0, toFreelancer);

        uint256 credits = _credit(freelancer) + _credit(client);
        assertEq(usdc.balanceOf(address(escrow)), credits);
        assertEq(usdc.balanceOf(freelancer) + usdc.balanceOf(client) + credits, 1e15);
        assertEq(escrow.getEscrow(id).finishedCount, 1);
    }
}
