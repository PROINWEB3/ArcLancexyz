// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {EscrowTestBase} from "./ArcLanceEscrowV2.Base.t.sol";
import {IArcLanceEscrowV2} from "../interfaces/IArcLanceEscrowV2.sol";

contract EscrowFuzzTest is EscrowTestBase {
    uint256 internal constant START = 1e15;

    function testFuzz_CreateAnyCountAndAmounts(uint8 n, uint96[5] memory raw, uint32 deliveryDays) public {
        n = uint8(bound(n, 1, 5));
        deliveryDays = uint32(bound(deliveryDays, 1, 180));
        IArcLanceEscrowV2.MilestoneInput[] memory ms = new IArcLanceEscrowV2.MilestoneInput[](n);
        uint256 total;
        for (uint256 i; i < n; ++i) {
            uint256 a = bound(raw[i], 1, 1e12);
            ms[i] = IArcLanceEscrowV2.MilestoneInput(a, "w");
            total += a;
        }
        vm.prank(client);
        uint256 id = escrow.createEscrow(freelancer, address(usdc), "t", ms, deliveryDays, REF, false, 0);
        IArcLanceEscrowV2.EscrowInfo memory e = escrow.getEscrow(id);
        assertEq(e.totalAmount, total);
        assertEq(e.milestoneCount, n);
        assertEq(usdc.balanceOf(address(escrow)), total);
        assertEq(usdc.balanceOf(client), START - total);
        uint256 sum;
        for (uint8 i; i < n; ++i) sum += escrow.getMilestone(id, i).amount;
        assertEq(sum, total);
    }

    function testFuzz_MilestoneCountOutOfRangeReverts(uint8 n) public {
        vm.assume(n == 0 || n > 5);
        vm.prank(client);
        vm.expectRevert(_err(IArcLanceEscrowV2.InvalidInput.selector));
        escrow.createEscrow(freelancer, address(usdc), "t", _ms(n, M), DAYS, REF, false, 0);
    }

    function testFuzz_DeliveryDaysRange(uint32 d) public {
        vm.prank(client);
        if (d == 0 || d > 180) vm.expectRevert(_err(IArcLanceEscrowV2.InvalidInput.selector));
        escrow.createEscrow(freelancer, address(usdc), "t", _ms(1, M), d, REF, false, 0);
    }

    function testFuzz_AmountRange(uint256 amount) public {
        usdc.mint(client, type(uint96).max);
        vm.prank(client);
        if (amount == 0 || amount > type(uint96).max) vm.expectRevert(_err(IArcLanceEscrowV2.InvalidInput.selector));
        escrow.createEscrow(freelancer, address(usdc), "t", _ms(1, amount), DAYS, REF, false, 0);
    }

    function testFuzz_ReviewWindowBoundary(uint32 elapsed) public {
        elapsed = uint32(bound(elapsed, 0, 30 days));
        uint256 relId = _create(1, M, false);
        uint256 disId = _create(1, M, false);
        _deliver(relId, 0);
        _deliver(disId, 0);
        vm.warp(block.timestamp + elapsed);

        // release: only at or after 10 days
        if (elapsed < 10 days) {
            vm.expectRevert();
            escrow.releaseMilestone(relId, 0);
        } else {
            escrow.releaseMilestone(relId, 0);
            assertEq(usdc.balanceOf(freelancer), M);
        }
        // dispute: only strictly before 10 days
        vm.prank(client);
        if (elapsed >= 10 days) vm.expectRevert();
        escrow.disputeMilestone(disId, 0, "r");
        assertEq(_status(disId, 0), elapsed >= 10 days ? DELIVERED : DISPUTED);
    }

    function testFuzz_ReleaseWindowAndDisputeNeverBothSucceed(uint32 elapsed) public {
        elapsed = uint32(bound(elapsed, 0, 20 days));
        uint256 id = _create(1, M, false);
        _deliver(id, 0);
        vm.warp(block.timestamp + elapsed);
        vm.prank(client);
        (bool disputed,) = address(escrow).call(abi.encodeCall(escrow.disputeMilestone, (id, 0, "r")));
        (bool released,) = address(escrow).call(abi.encodeCall(escrow.releaseMilestone, (id, 0)));
        assertFalse(disputed && released);
        assertTrue(disputed || released, "one of them is always available");
    }

    function testFuzz_RefundDeadlineBoundary(uint32 dd, uint32 elapsed) public {
        dd = uint32(bound(dd, 1, 180));
        elapsed = uint32(bound(elapsed, 0, 200 days));
        vm.prank(client);
        uint256 id = escrow.createEscrow(freelancer, address(usdc), "t", _ms(1, M), dd, REF, false, 0);
        vm.warp(block.timestamp + elapsed);
        vm.prank(client);
        if (elapsed < uint256(dd) * 1 days) vm.expectRevert();
        escrow.refundUndelivered(id, 0);
        if (elapsed >= uint256(dd) * 1 days) assertEq(usdc.balanceOf(client), START);
        else assertEq(usdc.balanceOf(client), START - M);
    }

    function testFuzz_ExpireBoundary(uint32 elapsed) public {
        elapsed = uint32(bound(elapsed, 0, 60 days));
        uint256 id = _create(1, M, false);
        _dispute(id, 0);
        vm.warp(block.timestamp + elapsed);
        if (elapsed < 30 days) vm.expectRevert();
        escrow.expireDispute(id, 0);
    }

    /// Each milestone ends in one of six ways; funds must always be conserved and each milestone finishes once.
    function testFuzz_MixedLifecycleConservesFunds(uint8 n, uint96 amount, uint32 pathSeed) public {
        n = uint8(bound(n, 1, 5));
        amount = uint96(bound(amount, 1, 1e12));
        uint256 id = _create(n, amount, true);
        uint256 expectFreelancer;
        for (uint8 i; i < n; ++i) {
            uint256 path = (pathSeed >> (i * 3)) % 6;
            if (path == 0) {
                _deliverApproveRelease(id, i);
                expectFreelancer += amount;
            } else if (path == 1) {
                _deliver(id, i);
                vm.warp(block.timestamp + 10 days);
                escrow.releaseMilestone(id, i);
                expectFreelancer += amount;
            } else if (path == 2) {
                _dispute(id, i);
                vm.prank(arbiter);
                escrow.resolveDispute(id, i, true);
                expectFreelancer += amount;
            } else if (path == 3) {
                _dispute(id, i);
                vm.prank(arbiter);
                escrow.resolveDispute(id, i, false);
            } else if (path == 4) {
                _dispute(id, i);
                vm.warp(block.timestamp + 30 days);
                escrow.expireDispute(id, i);
                expectFreelancer += amount / 2;
            } else {
                vm.warp(block.timestamp + uint256(DAYS) * 1 days);
                vm.prank(client);
                escrow.refundUndelivered(id, i);
            }
            assertEq(escrow.getEscrow(id).finishedCount, i + 1);
        }
        IArcLanceEscrowV2.EscrowInfo memory e = escrow.getEscrow(id);
        assertEq(e.releasedAmount, expectFreelancer);
        assertEq(usdc.balanceOf(freelancer), expectFreelancer);
        assertEq(usdc.balanceOf(address(escrow)), 0);
        assertEq(usdc.balanceOf(client) + usdc.balanceOf(freelancer), START);
        assertEq(e.finishedCount, n);
        // total amount >= 5 USDC reputation threshold is not guaranteed for small amounts
        if (uint256(n) * amount >= escrow.MIN_REPUTATION_AMOUNT()) assertTrue(e.reputationPosted);
        else assertFalse(e.reputationPosted);
    }

    function testFuzz_OnlyFreelancerCanDeliverOnlyClientCanApprove(address caller) public {
        vm.assume(caller != freelancer && caller != client);
        uint256 id = _create(1, M, false);
        vm.prank(caller);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.NotAuthorized.selector, caller));
        escrow.markDelivered(id, 0, "x");
        _deliver(id, 0);
        vm.prank(caller);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.NotAuthorized.selector, caller));
        escrow.approveMilestone(id, 0);
        vm.prank(caller);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.NotAuthorized.selector, caller));
        escrow.disputeMilestone(id, 0, "x");
    }

    function testFuzz_ReleaseAlwaysPaysFreelancerNoMatterWhoCalls(address caller) public {
        vm.assume(caller != address(0) && caller != freelancer && caller != address(escrow) && caller != client);
        uint256 id = _create(1, M, false);
        _deliver(id, 0);
        _approve(id, 0);
        vm.prank(caller);
        escrow.releaseMilestone(id, 0);
        assertEq(usdc.balanceOf(freelancer), M);
        assertEq(usdc.balanceOf(caller), 0);
    }
}
