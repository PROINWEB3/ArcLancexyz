// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Vm} from "forge-std/Vm.sol";
import {EscrowTestBase} from "./ArcLanceEscrowV2.Base.t.sol";
import {IArcLanceEscrowV2} from "../interfaces/IArcLanceEscrowV2.sol";
import {IERC8004Reputation} from "../interfaces/IERC8004Reputation.sol";
import {MockIdentity, MockReputation} from "./mocks/MockRegistries.sol";

contract EscrowReputationTest is EscrowTestBase {
    function _feedback(uint256 id, int128 value, string memory outcome, string memory sym)
        internal
        pure
        returns (bytes memory)
    {
        return abi.encodeCall(
            IERC8004Reputation.giveFeedback,
            (AGENT, value, 6, outcome, sym, string.concat("arclance:v2:", vm_toString(id)), "", bytes32(0))
        );
    }

    function vm_toString(uint256 v) internal pure returns (string memory) {
        if (v == 0) return "0";
        uint256 len;
        for (uint256 t = v; t != 0; t /= 10) ++len;
        bytes memory b = new bytes(len);
        while (v != 0) {
            b[--len] = bytes1(uint8(48 + (v % 10)));
            v /= 10;
        }
        return string(b);
    }

    function _assertConserved() internal view {
        assertEq(
            usdc.balanceOf(address(escrow)) + usdc.balanceOf(freelancer) + usdc.balanceOf(client), 1e15, "funds conserved"
        );
    }

    // ------------------------------------------------------------ outcomes

    function test_PostsOncePaidWithCorrectValueTagsAndEndpoint() public {
        _create(1, M, false); // so the linked escrow has id 1 and the endpoint shows it
        uint256 id = _create(2, 3e6 + M, true);
        uint256 total = 2 * (3e6 + M);
        vm.expectCall(address(repReg), _feedback(id, int128(int256(total)), "paid", "usdc"), 1);
        _deliverApproveRelease(id, 0);
        _deliver(id, 1);
        _approve(id, 1);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit IArcLanceEscrowV2.ReputationPosted(id, AGENT, int128(int256(total)), "paid");
        escrow.releaseMilestone(id, 1);

        assertEq(id, 1);
        assertEq(repReg.callCount(), 1);
        assertEq(repReg.lastCaller(), address(escrow));
        assertTrue(escrow.getEscrow(id).reputationPosted);
        assertEq(usdc.balanceOf(freelancer), total);
    }

    function test_PostsEurcSymbol() public {
        vm.prank(client);
        uint256 id = escrow.createEscrow(freelancer, address(eurc), "t", _ms(1, M), DAYS, REF, true, AGENT);
        vm.expectCall(address(repReg), _feedback(id, int128(int256(M)), "paid", "eurc"), 1);
        _deliver(id, 0);
        _approve(id, 0);
        escrow.releaseMilestone(id, 0);
        assertEq(repReg.callCount(), 1);
    }

    function test_PostsPartialOutcome() public {
        uint256 id = _create(2, M, true);
        _deliverApproveRelease(id, 0);
        _dispute(id, 1);
        vm.expectCall(address(repReg), _feedback(id, int128(int256(M)), "partial", "usdc"), 1);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit IArcLanceEscrowV2.ReputationPosted(id, AGENT, int128(int256(M)), "partial");
        vm.prank(arbiter);
        escrow.resolveDispute(id, 1, false);
        assertEq(repReg.callCount(), 1);
    }

    function test_PostsRefundedOutcomeWithZeroValue() public {
        uint256 id = _create(2, M, true);
        vm.warp(block.timestamp + uint256(DAYS) * 1 days);
        vm.expectCall(address(repReg), _feedback(id, 0, "refunded", "usdc"), 1);
        vm.startPrank(client);
        escrow.refundUndelivered(id, 0);
        assertEq(repReg.callCount(), 0, "not before the last milestone finishes");
        escrow.refundUndelivered(id, 1);
        vm.stopPrank();
        assertEq(repReg.callCount(), 1);
        assertTrue(escrow.getEscrow(id).reputationPosted);
    }

    function test_ExpiredDisputeCountsOnlyFreelancerHalfAsPartial() public {
        uint256 id = _create(1, M, true);
        _dispute(id, 0);
        vm.warp(block.timestamp + 30 days);
        vm.expectCall(address(repReg), _feedback(id, int128(int256(M / 2)), "partial", "usdc"), 1);
        escrow.expireDispute(id, 0);
        assertEq(repReg.callCount(), 1);
    }

    // ------------------------------------------------------------ skips

    function test_NotLinkedEmitsNoReputationEventsAndNoCall() public {
        uint256 id = _create(1, M, false);
        vm.recordLogs();
        _deliverApproveRelease(id, 0);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            assertTrue(logs[i].topics[0] != IArcLanceEscrowV2.ReputationSkipped.selector);
            assertTrue(logs[i].topics[0] != IArcLanceEscrowV2.ReputationPosted.selector);
        }
        assertEq(repReg.callCount(), 0);
    }

    function test_SkippedWhenTotalBelowMinimum() public {
        uint256 min = escrow.MIN_REPUTATION_AMOUNT();
        uint256 id = _create(1, min - 1, true);
        _deliver(id, 0);
        _approve(id, 0);
        vm.expectEmit(true, true, false, false, address(escrow));
        emit IArcLanceEscrowV2.ReputationSkipped(id, AGENT);
        escrow.releaseMilestone(id, 0);
        assertEq(repReg.callCount(), 0);
        assertFalse(escrow.getEscrow(id).reputationPosted);
        assertEq(usdc.balanceOf(freelancer), min - 1);

        // exactly the minimum is posted
        uint256 id2 = _create(1, min, true);
        _deliverApproveRelease(id2, 0);
        assertEq(repReg.callCount(), 1);
        assertTrue(escrow.getEscrow(id2).reputationPosted);
    }

    function test_SmallJobTotalIsMeasuredOnWholeJobNotReleasedAmount() public {
        // 2 x 3 USDC = 6 >= min, but each milestone alone is below min; partial job still eligible
        uint256 id = _create(2, 3e6, true);
        _deliverApproveRelease(id, 0);
        _dispute(id, 1);
        vm.prank(arbiter);
        escrow.resolveDispute(id, 1, false);
        assertEq(repReg.callCount(), 1);
    }

    function test_PostReputationOnSmallJobKeepsReturningFalse() public {
        uint256 id = _create(1, 1e6, true);
        _deliverApproveRelease(id, 0);
        vm.expectEmit(true, true, false, false, address(escrow));
        emit IArcLanceEscrowV2.ReputationSkipped(id, AGENT);
        assertFalse(escrow.postReputation(id));
        assertEq(repReg.callCount(), 0);
    }

    function test_SkippedWhenAgentOwnerChanged() public {
        uint256 id = _create(1, M, true);
        _deliver(id, 0);
        _approve(id, 0);
        idReg.setOwner(AGENT, other);
        vm.expectEmit(true, true, false, false, address(escrow));
        emit IArcLanceEscrowV2.ReputationSkipped(id, AGENT);
        escrow.releaseMilestone(id, 0);

        assertEq(usdc.balanceOf(freelancer), M, "payout unaffected");
        assertEq(repReg.callCount(), 0);
        assertFalse(escrow.getEscrow(id).reputationPosted);

        // still skipped on retry while the owner is different
        assertFalse(escrow.postReputation(id));
        // ownership returns, retry posts
        idReg.setOwner(AGENT, freelancer);
        assertTrue(escrow.postReputation(id));
        assertEq(repReg.callCount(), 1);
    }

    function test_SkippedWhenRegistryRejectsEscrowAsOperator() public {
        idReg.setOperator(AGENT, address(escrow), true);
        uint256 id = _create(1, M, true);
        _deliverApproveRelease(id, 0);
        assertEq(repReg.callCount(), 0);
        assertFalse(escrow.getEscrow(id).reputationPosted);
        assertEq(usdc.balanceOf(freelancer), M);
    }

    // ------------------------------------------------------------ hostile reputation registries

    function _finalWithRepMode(MockReputation.Mode mode) internal returns (uint256 id) {
        id = _create(1, M, true);
        repReg.setMode(mode);
        _deliver(id, 0);
        _approve(id, 0);
        vm.expectEmit(true, true, false, false, address(escrow));
        emit IArcLanceEscrowV2.ReputationSkipped(id, AGENT);
        escrow.releaseMilestone{gas: 1_500_000}(id, 0);

        assertEq(usdc.balanceOf(freelancer), M, "payout intact");
        assertEq(_status(id, 0), RELEASED);
        assertEq(escrow.getEscrow(id).releasedAmount, M);
        assertEq(escrow.getEscrow(id).finishedCount, 1);
        assertFalse(escrow.getEscrow(id).reputationPosted);
        assertEq(repReg.callCount(), 0);
        _assertConserved();
    }

    function test_RevertingReputationRegistryNeverBlocksPayout() public {
        uint256 id = _finalWithRepMode(MockReputation.Mode.Revert);
        // registry recovers: retry posts exactly once
        repReg.setMode(MockReputation.Mode.Normal);
        assertTrue(escrow.postReputation(id));
        assertEq(repReg.callCount(), 1);
        vm.expectRevert(_err(IArcLanceEscrowV2.AlreadyPosted.selector));
        escrow.postReputation(id);
        assertEq(repReg.callCount(), 1);
    }

    function test_GasBurningReputationRegistryNeverBlocksPayout() public {
        uint256 id = _finalWithRepMode(MockReputation.Mode.Burn);
        repReg.setMode(MockReputation.Mode.Normal);
        assertTrue(escrow.postReputation(id));
    }

    function test_HugeReturndataReputationRegistryNeverBlocksPayout() public {
        // a "successful" call returning 100 kB is accepted as posted; payout must be intact either way
        uint256 id = _create(1, M, true);
        repReg.setMode(MockReputation.Mode.Huge);
        _deliverApproveRelease(id, 0);
        assertEq(usdc.balanceOf(freelancer), M);
        assertEq(_status(id, 0), RELEASED);
        _assertConserved();
        assertEq(escrow.getEscrow(id).finishedCount, 1);
    }

    function test_GasBurningRegistryOnMinimalSufficientGasStillPays() public {
        uint256 id = _create(1, M, true);
        repReg.setMode(MockReputation.Mode.Burn);
        _deliver(id, 0);
        _approve(id, 0);
        // find the smallest sufficient gas by scanning; every successful call must have paid
        bool found;
        for (uint256 g = 420_000; g <= 700_000; g += 5_000) {
            uint256 snap = vm.snapshotState();
            (bool ok,) = address(escrow).call{gas: g}(abi.encodeCall(escrow.releaseMilestone, (id, 0)));
            if (ok) {
                assertEq(usdc.balanceOf(freelancer), M, "paid when call succeeds");
                assertEq(_status(id, 0), RELEASED);
                found = true;
                vm.revertToState(snap);
                break;
            }
            assertEq(_status(id, 0), APPROVED, "failed call leaves state untouched");
            vm.revertToState(snap);
        }
        assertTrue(found);
    }

    // ------------------------------------------------------------ hostile identity registries at write time

    function _identityHostile(MockIdentity.Mode mode) internal {
        uint256 id = _create(1, M, true);
        _deliver(id, 0);
        _approve(id, 0);
        idReg.setMode(mode);
        vm.expectEmit(true, true, false, false, address(escrow));
        emit IArcLanceEscrowV2.ReputationSkipped(id, AGENT);
        escrow.releaseMilestone{gas: 1_500_000}(id, 0);
        assertEq(usdc.balanceOf(freelancer), M, "payout intact");
        assertEq(repReg.callCount(), 0, "no feedback on malformed identity answer");
        assertFalse(escrow.getEscrow(id).reputationPosted);
        _assertConserved();
        // recovery
        idReg.setMode(MockIdentity.Mode.Normal);
        assertTrue(escrow.postReputation(id));
    }

    function test_IdentityRegistryReverts() public { _identityHostile(MockIdentity.Mode.Revert); }
    function test_IdentityRegistryBurnsGas() public { _identityHostile(MockIdentity.Mode.Burn); }
    function test_IdentityRegistryShortReturndata() public { _identityHostile(MockIdentity.Mode.Short); }
    function test_IdentityRegistryDirtyUpperBits() public { _identityHostile(MockIdentity.Mode.Dirty); }
    function test_IdentityRegistryHugeReturndata() public { _identityHostile(MockIdentity.Mode.Huge); }
    function test_IdentityRegistryEmptyReturndata() public { _identityHostile(MockIdentity.Mode.Empty); }

    // ------------------------------------------------------------ gas guard

    function test_TooLittleGasOnFinalMilestoneRevertsInsufficientFeedbackGas() public {
        uint256 id = _create(1, M, true);
        _deliver(id, 0);
        _approve(id, 0);
        vm.expectRevert(_err(IArcLanceEscrowV2.InsufficientFeedbackGas.selector));
        escrow.releaseMilestone{gas: 380_000}(id, 0);
        // whole call reverted: nothing moved
        assertEq(_status(id, 0), APPROVED);
        assertEq(usdc.balanceOf(freelancer), 0);
        assertEq(usdc.balanceOf(address(escrow)), M);
        assertEq(escrow.getEscrow(id).finishedCount, 0);

        // retry with enough gas succeeds and posts
        escrow.releaseMilestone{gas: 1_000_000}(id, 0);
        assertEq(usdc.balanceOf(freelancer), M);
        assertEq(repReg.callCount(), 1);
    }

    function test_TooLittleGasOnNonFinalMilestoneIsFine() public {
        uint256 id = _create(2, M, true);
        _deliver(id, 0);
        _approve(id, 0);
        escrow.releaseMilestone{gas: 250_000}(id, 0);
        assertEq(usdc.balanceOf(freelancer), M);
    }

    function test_GasGuardNotAppliedWhenNotLinkedOrBelowMinimum() public {
        uint256 id = _create(1, M, false);
        _deliver(id, 0);
        _approve(id, 0);
        escrow.releaseMilestone{gas: 250_000}(id, 0);
        assertEq(usdc.balanceOf(freelancer), M);

        uint256 id2 = _create(1, 1e6, true);
        _deliver(id2, 0);
        _approve(id2, 0);
        escrow.releaseMilestone{gas: 250_000}(id2, 0);
        assertEq(usdc.balanceOf(freelancer), M + 1e6);
    }

    function test_PostReputationWithTooLittleGasReverts() public {
        uint256 id = _create(1, M, true);
        repReg.setMode(MockReputation.Mode.Revert);
        _deliverApproveRelease(id, 0);
        repReg.setMode(MockReputation.Mode.Normal);
        vm.expectRevert(_err(IArcLanceEscrowV2.InsufficientFeedbackGas.selector));
        escrow.postReputation{gas: 380_000}(id);
        assertTrue(escrow.postReputation{gas: 1_000_000}(id));
    }

    function testFuzz_StarvingGasNeverCausesSilentSkipOrLostPayout(uint256 gasLimit) public {
        gasLimit = bound(gasLimit, 300_000, 800_000);
        uint256 id = _create(1, M, true);
        _deliver(id, 0);
        _approve(id, 0);
        (bool ok,) = address(escrow).call{gas: gasLimit}(abi.encodeCall(escrow.releaseMilestone, (id, 0)));
        if (ok) {
            // with a healthy registry a successful call must have posted feedback and paid
            assertTrue(escrow.getEscrow(id).reputationPosted);
            assertEq(repReg.callCount(), 1);
            assertEq(usdc.balanceOf(freelancer), M);
        } else {
            assertEq(_status(id, 0), APPROVED);
            assertEq(usdc.balanceOf(freelancer), 0);
        }
    }

    // ------------------------------------------------------------ postReputation

    function test_PostReputationRevertPaths() public {
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.NotFound.selector, 0));
        escrow.postReputation(0);

        uint256 id = _create(2, M, true);
        vm.expectRevert(_err(IArcLanceEscrowV2.NotFinished.selector));
        escrow.postReputation(id);
        _deliverApproveRelease(id, 0);
        vm.expectRevert(_err(IArcLanceEscrowV2.NotFinished.selector));
        escrow.postReputation(id);

        uint256 plain = _create(1, M, false);
        _deliverApproveRelease(plain, 0);
        vm.expectRevert(_err(IArcLanceEscrowV2.BadAgent.selector));
        escrow.postReputation(plain);
    }

    function test_PostReputationRetryWorksAndCannotPostTwice() public {
        repReg.setMode(MockReputation.Mode.Revert);
        uint256 id = _create(1, M, true);
        _deliverApproveRelease(id, 0);
        assertEq(repReg.callCount(), 0);

        // still down: returns false, no revert
        assertFalse(escrow.postReputation(id));
        assertFalse(escrow.getEscrow(id).reputationPosted);

        repReg.setMode(MockReputation.Mode.Normal);
        vm.expectCall(address(repReg), _feedback(id, int128(int256(M)), "paid", "usdc"), 1);
        vm.expectEmit(true, true, false, true, address(escrow));
        emit IArcLanceEscrowV2.ReputationPosted(id, AGENT, int128(int256(M)), "paid");
        vm.prank(stranger);
        assertTrue(escrow.postReputation(id));

        vm.prank(stranger);
        vm.expectRevert(_err(IArcLanceEscrowV2.AlreadyPosted.selector));
        escrow.postReputation(id);
        assertEq(repReg.callCount(), 1);
    }

    function testFuzz_ReputationValueEqualsReleasedAmount(uint8 count, uint96 amount, uint8 resolveMask) public {
        count = uint8(bound(count, 1, 5));
        amount = uint96(bound(amount, 5e6, 1e12));
        uint256 id = _create(count, amount, true);
        uint256 released;
        for (uint8 i; i < count; ++i) {
            if ((resolveMask >> i) & 1 == 1) released += amount;
        }
        string memory outcome = released == uint256(count) * amount ? "paid" : (released > 0 ? "partial" : "refunded");
        vm.expectCall(address(repReg), _feedback(id, int128(int256(released)), outcome, "usdc"), 1);
        for (uint8 i; i < count; ++i) {
            if ((resolveMask >> i) & 1 == 1) {
                _deliverApproveRelease(id, i);
            } else {
                _dispute(id, i);
                vm.prank(arbiter);
                escrow.resolveDispute(id, i, false);
            }
        }
        assertEq(repReg.callCount(), 1);
        assertEq(escrow.getEscrow(id).releasedAmount, released);
        assertEq(usdc.balanceOf(freelancer), released);
        assertTrue(escrow.getEscrow(id).reputationPosted);
    }
}
