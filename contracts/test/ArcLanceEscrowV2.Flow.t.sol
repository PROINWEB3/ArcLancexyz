// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {EscrowTestBase} from "./ArcLanceEscrowV2.Base.t.sol";
import {IArcLanceEscrowV2} from "../interfaces/IArcLanceEscrowV2.sol";
import {MockIdentity} from "./mocks/MockRegistries.sol";

contract EscrowFlowTest is EscrowTestBase {
    // ------------------------------------------------------------ creation

    function test_CreateStoresStateTransfersFundsAndEmits() public {
        IArcLanceEscrowV2.MilestoneInput[] memory ms = new IArcLanceEscrowV2.MilestoneInput[](2);
        ms[0] = IArcLanceEscrowV2.MilestoneInput(100e6, "first");
        ms[1] = IArcLanceEscrowV2.MilestoneInput(150e6, "second");
        uint256 before = usdc.balanceOf(client);

        vm.expectEmit(true, true, true, true, address(escrow));
        emit IArcLanceEscrowV2.EscrowCreated(0, freelancer, REF, client, address(usdc), 250e6, 2);
        vm.prank(client);
        uint256 id = escrow.createEscrow(freelancer, address(usdc), "Logo", ms, 30, REF, true, AGENT);

        assertEq(id, 0);
        assertEq(escrow.escrowCount(), 1);
        assertEq(usdc.balanceOf(address(escrow)), 250e6);
        assertEq(usdc.balanceOf(client), before - 250e6);

        IArcLanceEscrowV2.EscrowInfo memory e = escrow.getEscrow(id);
        assertEq(e.client, client);
        assertEq(e.freelancer, freelancer);
        assertEq(e.arbiter, arbiter);
        assertEq(e.token, address(usdc));
        assertEq(e.title, "Logo");
        assertEq(e.totalAmount, 250e6);
        assertEq(e.releasedAmount, 0);
        assertEq(e.createdAt, block.timestamp);
        assertEq(e.deliveryDays, 30);
        assertEq(e.milestoneCount, 2);
        assertEq(e.finishedCount, 0);
        assertEq(e.invoiceRef, REF);
        assertEq(e.agentId, AGENT);
        assertTrue(e.linkAgent);
        assertFalse(e.reputationPosted);

        IArcLanceEscrowV2.Milestone memory m1 = escrow.getMilestone(id, 1);
        assertEq(m1.amount, 150e6);
        assertEq(m1.description, "second");
        assertEq(m1.status, FUNDED);
    }

    function test_CreateWithEurcWorks() public {
        vm.prank(client);
        uint256 id = escrow.createEscrow(freelancer, address(eurc), "t", _ms(1, M), DAYS, REF, false, 0);
        assertEq(eurc.balanceOf(address(escrow)), M);
        assertEq(escrow.getEscrow(id).token, address(eurc));
    }

    function test_CreateRevertsUnsupportedToken() public {
        vm.prank(client);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.UnsupportedToken.selector, other));
        escrow.createEscrow(freelancer, other, "t", _ms(1, M), DAYS, REF, false, 0);
    }

    function test_CreateRevertsInvalidInputs() public {
        bytes memory e = _err(IArcLanceEscrowV2.InvalidInput.selector);
        string memory longTitle = string(new bytes(101));
        IArcLanceEscrowV2.MilestoneInput[] memory none = new IArcLanceEscrowV2.MilestoneInput[](0);

        vm.startPrank(client);
        // zero freelancer
        vm.expectRevert(e);
        escrow.createEscrow(address(0), address(usdc), "t", _ms(1, M), DAYS, REF, false, 0);
        // self freelancer
        vm.expectRevert(e);
        escrow.createEscrow(client, address(usdc), "t", _ms(1, M), DAYS, REF, false, 0);
        // empty title
        vm.expectRevert(e);
        escrow.createEscrow(freelancer, address(usdc), "", _ms(1, M), DAYS, REF, false, 0);
        // title > 100 bytes
        vm.expectRevert(e);
        escrow.createEscrow(freelancer, address(usdc), longTitle, _ms(1, M), DAYS, REF, false, 0);
        // no milestones
        vm.expectRevert(e);
        escrow.createEscrow(freelancer, address(usdc), "t", none, DAYS, REF, false, 0);
        // too many milestones
        vm.expectRevert(e);
        escrow.createEscrow(freelancer, address(usdc), "t", _ms(6, M), DAYS, REF, false, 0);
        // zero delivery days
        vm.expectRevert(e);
        escrow.createEscrow(freelancer, address(usdc), "t", _ms(1, M), 0, REF, false, 0);
        // delivery days > 180
        vm.expectRevert(e);
        escrow.createEscrow(freelancer, address(usdc), "t", _ms(1, M), 181, REF, false, 0);
        // zero amount
        vm.expectRevert(e);
        escrow.createEscrow(freelancer, address(usdc), "t", _ms(1, 0), DAYS, REF, false, 0);
        // oversize amount
        vm.expectRevert(e);
        escrow.createEscrow(freelancer, address(usdc), "t", _ms(1, uint256(type(uint96).max) + 1), DAYS, REF, false, 0);
        // empty description
        IArcLanceEscrowV2.MilestoneInput[] memory nd = new IArcLanceEscrowV2.MilestoneInput[](1);
        nd[0] = IArcLanceEscrowV2.MilestoneInput(M, "");
        vm.expectRevert(e);
        escrow.createEscrow(freelancer, address(usdc), "t", nd, DAYS, REF, false, 0);
        // description > 280 bytes
        nd[0] = IArcLanceEscrowV2.MilestoneInput(M, string(new bytes(281)));
        vm.expectRevert(e);
        escrow.createEscrow(freelancer, address(usdc), "t", nd, DAYS, REF, false, 0);
        vm.stopPrank();
        assertEq(escrow.escrowCount(), 0);
    }

    function test_CreateBoundariesAccepted() public {
        // 100-byte title, 5 milestones, 180 days, uint96 max amount, 280-byte description
        bytes memory t = new bytes(100);
        for (uint256 i; i < 100; ++i) t[i] = "t";
        bytes memory d = new bytes(280);
        for (uint256 i; i < 280; ++i) d[i] = "d";
        IArcLanceEscrowV2.MilestoneInput[] memory ms = new IArcLanceEscrowV2.MilestoneInput[](5);
        for (uint256 i; i < 5; ++i) ms[i] = IArcLanceEscrowV2.MilestoneInput(type(uint96).max, string(d));
        usdc.mint(client, 5 * uint256(type(uint96).max));
        vm.prank(client);
        uint256 id = escrow.createEscrow(freelancer, address(usdc), string(t), ms, 180, REF, false, 0);
        assertEq(escrow.getEscrow(id).totalAmount, 5 * uint256(type(uint96).max));
    }

    function test_CreateRevertsWithoutAllowance() public {
        vm.prank(other);
        vm.expectRevert();
        escrow.createEscrow(freelancer, address(usdc), "t", _ms(1, M), DAYS, REF, false, 0);
    }

    function test_CreateRevertsArbiterIsClient() public {
        usdc.mint(arbiter, M);
        vm.startPrank(arbiter);
        usdc.approve(address(escrow), M);
        vm.expectRevert(_err(IArcLanceEscrowV2.ArbiterConflict.selector));
        escrow.createEscrow(freelancer, address(usdc), "t", _ms(1, M), DAYS, REF, false, 0);
        vm.stopPrank();
    }

    function test_CreateRevertsArbiterIsFreelancer() public {
        vm.prank(client);
        vm.expectRevert(_err(IArcLanceEscrowV2.ArbiterConflict.selector));
        escrow.createEscrow(arbiter, address(usdc), "t", _ms(1, M), DAYS, REF, false, 0);
    }

    function test_CreateLinkAgentRequiresFreelancerOwnsAgent() public {
        idReg.setOwner(AGENT, other);
        vm.prank(client);
        vm.expectRevert(_err(IArcLanceEscrowV2.BadAgent.selector));
        escrow.createEscrow(freelancer, address(usdc), "t", _ms(1, M), DAYS, REF, true, AGENT);

        // nonexistent agent (ownerOf reverts)
        vm.prank(client);
        vm.expectRevert(_err(IArcLanceEscrowV2.BadAgent.selector));
        escrow.createEscrow(freelancer, address(usdc), "t", _ms(1, M), DAYS, REF, true, 999);
    }

    function test_CreateNoLinkIgnoresAgentCheck() public {
        idReg.setOwner(AGENT, other);
        vm.prank(client);
        escrow.createEscrow(freelancer, address(usdc), "t", _ms(1, M), DAYS, REF, false, AGENT);
    }

    function test_CreateRevertsOnHostileIdentityAnswers() public {
        MockIdentity.Mode[6] memory modes = [
            MockIdentity.Mode.Revert, MockIdentity.Mode.Burn, MockIdentity.Mode.Short,
            MockIdentity.Mode.Dirty, MockIdentity.Mode.Huge, MockIdentity.Mode.Empty
        ];
        for (uint256 i; i < modes.length; ++i) {
            idReg.setMode(modes[i]);
            vm.prank(client);
            vm.expectRevert(_err(IArcLanceEscrowV2.BadAgent.selector));
            escrow.createEscrow(freelancer, address(usdc), "t", _ms(1, M), DAYS, REF, true, AGENT);
        }
        // unlinked creation does not consult the registry at all
        vm.prank(client);
        escrow.createEscrow(freelancer, address(usdc), "t", _ms(1, M), DAYS, REF, false, 0);
    }

    // ------------------------------------------------------------ happy path

    function test_FullHappyPathWithInvoiceRefAndAgentLink() public {
        IArcLanceEscrowV2.MilestoneInput[] memory ms = new IArcLanceEscrowV2.MilestoneInput[](2);
        ms[0] = IArcLanceEscrowV2.MilestoneInput(100e6, "a");
        ms[1] = IArcLanceEscrowV2.MilestoneInput(150e6, "b");
        uint256 id = _createMs(ms, true);
        assertEq(escrow.getEscrow(id).invoiceRef, REF);

        // milestone 0
        vm.expectEmit(true, false, false, true, address(escrow));
        emit IArcLanceEscrowV2.MilestoneDelivered(id, 0, "done");
        _deliver(id, 0);
        assertEq(_status(id, 0), DELIVERED);
        assertEq(escrow.getMilestone(id, 0).deliveredAt, block.timestamp);
        assertEq(escrow.getMilestone(id, 0).deliveryNote, "done");

        vm.expectEmit(true, false, false, true, address(escrow));
        emit IArcLanceEscrowV2.MilestoneApproved(id, 0);
        _approve(id, 0);
        assertEq(_status(id, 0), APPROVED);
        assertEq(escrow.getMilestone(id, 0).approvedAt, block.timestamp);

        vm.expectEmit(true, false, false, true, address(escrow));
        emit IArcLanceEscrowV2.MilestoneReleased(id, 0, 100e6);
        vm.prank(stranger);
        escrow.releaseMilestone(id, 0);
        assertEq(_status(id, 0), RELEASED);
        assertEq(usdc.balanceOf(freelancer), 100e6);
        assertEq(escrow.getEscrow(id).releasedAmount, 100e6);
        assertEq(escrow.getEscrow(id).finishedCount, 1);
        assertEq(repReg.callCount(), 0, "no feedback before final milestone");

        // milestone 1 finishes the job
        _deliverApproveRelease(id, 1);
        assertEq(usdc.balanceOf(freelancer), 250e6);
        assertEq(usdc.balanceOf(address(escrow)), 0);
        IArcLanceEscrowV2.EscrowInfo memory e = escrow.getEscrow(id);
        assertEq(e.releasedAmount, 250e6);
        assertEq(e.finishedCount, 2);
        assertTrue(e.reputationPosted);
        assertEq(repReg.callCount(), 1);
    }

    function test_MarkDeliveredRevertsForNonFreelancerBadNoteAndWrongStatus() public {
        uint256 id = _create(1, M, false);
        vm.prank(client);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.NotAuthorized.selector, client));
        escrow.markDelivered(id, 0, "x");

        vm.startPrank(freelancer);
        vm.expectRevert(_err(IArcLanceEscrowV2.InvalidInput.selector));
        escrow.markDelivered(id, 0, "");
        vm.expectRevert(_err(IArcLanceEscrowV2.InvalidInput.selector));
        escrow.markDelivered(id, 0, string(new bytes(281)));
        escrow.markDelivered(id, 0, string(new bytes(280)) );
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.InvalidStatus.selector, id, 0, DELIVERED));
        escrow.markDelivered(id, 0, "again");
        vm.stopPrank();
    }

    function test_UnknownEscrowOrMilestoneReverts() public {
        uint256 id = _create(1, M, false);
        vm.prank(freelancer);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.NotFound.selector, 99));
        escrow.markDelivered(99, 0, "x");
        vm.prank(freelancer);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.NotFound.selector, id));
        escrow.markDelivered(id, 1, "x");
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.NotFound.selector, 5));
        escrow.getEscrow(5);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.NotFound.selector, id));
        escrow.getMilestone(id, 3);
    }

    function test_ApproveOnlyClientAndOnlyDelivered() public {
        uint256 id = _create(1, M, false);
        vm.prank(client);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.InvalidStatus.selector, id, 0, FUNDED));
        escrow.approveMilestone(id, 0);
        _deliver(id, 0);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.NotAuthorized.selector, stranger));
        escrow.approveMilestone(id, 0);
        _approve(id, 0);
        vm.prank(client);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.InvalidStatus.selector, id, 0, APPROVED));
        escrow.approveMilestone(id, 0);
    }

    function test_ReleaseRevertsFromFundedAndAfterRelease() public {
        uint256 id = _create(1, M, false);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.InvalidStatus.selector, id, 0, FUNDED));
        escrow.releaseMilestone(id, 0);
        _deliverApproveRelease(id, 0);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.InvalidStatus.selector, id, 0, RELEASED));
        escrow.releaseMilestone(id, 0);
        assertEq(usdc.balanceOf(freelancer), M, "paid exactly once");
    }

    // ------------------------------------------------------------ review window

    function test_DeliveredThenClientSilent_ReleaseTooEarlyThenExactlyTenDays() public {
        uint256 id = _create(1, M, false);
        _deliver(id, 0);
        uint256 t0 = block.timestamp;
        uint256 eligible = t0 + 10 days;

        vm.warp(t0 + 1 days);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.TooEarly.selector, eligible));
        escrow.releaseMilestone(id, 0);

        vm.warp(eligible - 1);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.TooEarly.selector, eligible));
        escrow.releaseMilestone(id, 0);

        vm.warp(eligible);
        vm.expectEmit(true, false, false, true, address(escrow));
        emit IArcLanceEscrowV2.MilestoneReleased(id, 0, M);
        vm.prank(stranger);
        escrow.releaseMilestone(id, 0);

        assertEq(usdc.balanceOf(freelancer), M);
        assertEq(usdc.balanceOf(client) , 1e15 - M);
        assertEq(_status(id, 0), RELEASED);
    }

    function test_ClientCanDisputeJustBeforeWindowEnds() public {
        uint256 id = _create(1, M, false);
        _deliver(id, 0);
        vm.warp(block.timestamp + 10 days - 1);
        vm.expectEmit(true, false, true, true, address(escrow));
        emit IArcLanceEscrowV2.MilestoneDisputed(id, 0, client, "bad");
        vm.prank(client);
        escrow.disputeMilestone(id, 0, "bad");
        assertEq(_status(id, 0), DISPUTED);
        assertEq(escrow.getMilestone(id, 0).disputedAt, block.timestamp);
    }

    function test_ClientCannotDisputeAtOrAfterReviewWindow() public {
        uint256 id = _create(1, M, false);
        _deliver(id, 0);
        uint256 closed = block.timestamp + 10 days;
        vm.warp(closed);
        vm.prank(client);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.ReviewWindowClosed.selector, closed));
        escrow.disputeMilestone(id, 0, "late");
        vm.warp(closed + 5 days);
        vm.prank(client);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.ReviewWindowClosed.selector, closed));
        escrow.disputeMilestone(id, 0, "late");
    }

    function test_DisputeRevertsFromFundedApprovedWrongCallerAndBadReason() public {
        uint256 id = _create(2, M, false);
        vm.prank(client);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.InvalidStatus.selector, id, 0, FUNDED));
        escrow.disputeMilestone(id, 0, "no work");

        _deliver(id, 0);
        vm.prank(freelancer);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.NotAuthorized.selector, freelancer));
        escrow.disputeMilestone(id, 0, "x");
        vm.startPrank(client);
        vm.expectRevert(_err(IArcLanceEscrowV2.InvalidInput.selector));
        escrow.disputeMilestone(id, 0, "");
        vm.expectRevert(_err(IArcLanceEscrowV2.InvalidInput.selector));
        escrow.disputeMilestone(id, 0, string(new bytes(281)));
        escrow.approveMilestone(id, 0);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.InvalidStatus.selector, id, 0, APPROVED));
        escrow.disputeMilestone(id, 0, "changed mind");
        vm.stopPrank();
    }

    function test_ClientHasNoReclaimPathAfterDelivery() public {
        uint256 id = _create(2, M, false);
        _deliver(id, 0);
        _deliver(id, 1);
        _approve(id, 1);
        vm.warp(block.timestamp + 365 days); // far past delivery deadline and review window

        vm.startPrank(client);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.InvalidStatus.selector, id, 0, DELIVERED));
        escrow.refundUndelivered(id, 0);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.InvalidStatus.selector, id, 1, APPROVED));
        escrow.refundUndelivered(id, 1);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.ReviewWindowClosed.selector, uint256(block.timestamp) - 365 days + 10 days));
        escrow.disputeMilestone(id, 0, "x");
        vm.stopPrank();
        // only the freelancer can be paid
        escrow.releaseMilestone(id, 0);
        escrow.releaseMilestone(id, 1);
        assertEq(usdc.balanceOf(freelancer), 2 * M);
        assertEq(usdc.balanceOf(client), 1e15 - 2 * M);
    }

    // ------------------------------------------------------------ refund undelivered

    function test_RefundUndeliveredOnlyAfterDeadline() public {
        uint256 id = _create(2, M, false);
        uint256 deadline = block.timestamp + uint256(DAYS) * 1 days;

        vm.prank(client);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.TooEarly.selector, deadline));
        escrow.refundUndelivered(id, 0);

        vm.warp(deadline - 1);
        vm.prank(client);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.TooEarly.selector, deadline));
        escrow.refundUndelivered(id, 0);

        vm.warp(deadline);
        vm.expectEmit(true, false, false, true, address(escrow));
        emit IArcLanceEscrowV2.MilestoneRefunded(id, 0, M);
        vm.prank(client);
        escrow.refundUndelivered(id, 0);
        assertEq(_status(id, 0), REFUNDED);
        assertEq(usdc.balanceOf(client), 1e15 - 2 * M + M);
        assertEq(escrow.getEscrow(id).releasedAmount, 0);
        assertEq(escrow.getEscrow(id).finishedCount, 1);

        vm.prank(client);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.InvalidStatus.selector, id, 0, REFUNDED));
        escrow.refundUndelivered(id, 0);
    }

    function test_RefundUndeliveredOnlyClient() public {
        uint256 id = _create(1, M, false);
        vm.warp(block.timestamp + 30 days);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.NotAuthorized.selector, stranger));
        escrow.refundUndelivered(id, 0);
        vm.prank(freelancer);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.NotAuthorized.selector, freelancer));
        escrow.refundUndelivered(id, 0);
    }

    function test_FreelancerCanStillDeliverAfterDeadlineBeforeRefund() public {
        uint256 id = _create(1, M, false);
        vm.warp(block.timestamp + uint256(DAYS) * 1 days + 3 days);
        _deliver(id, 0);
        assertEq(_status(id, 0), DELIVERED);
        // client can no longer refund; client's only options are approve/dispute
        vm.prank(client);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.InvalidStatus.selector, id, 0, DELIVERED));
        escrow.refundUndelivered(id, 0);
        // and can still dispute within the window
        vm.prank(client);
        escrow.disputeMilestone(id, 0, "bad");
        assertEq(_status(id, 0), DISPUTED);
    }

    function test_DeliverAfterRefundReverts() public {
        uint256 id = _create(1, M, false);
        vm.warp(block.timestamp + uint256(DAYS) * 1 days);
        vm.prank(client);
        escrow.refundUndelivered(id, 0);
        vm.prank(freelancer);
        vm.expectRevert(abi.encodeWithSelector(IArcLanceEscrowV2.InvalidStatus.selector, id, 0, REFUNDED));
        escrow.markDelivered(id, 0, "late");
    }
}

