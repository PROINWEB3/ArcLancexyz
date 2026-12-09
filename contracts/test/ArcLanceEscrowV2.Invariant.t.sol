// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {ArcLanceEscrowV2} from "../ArcLanceEscrowV2.sol";
import {IArcLanceEscrowV2} from "../interfaces/IArcLanceEscrowV2.sol";
import {MockERC20} from "./mocks/MockERC20.sol";
import {MockIdentity, MockReputation} from "./mocks/MockRegistries.sol";

contract EscrowHandler is Test {
    ArcLanceEscrowV2 public escrow;
    MockERC20 public usdc;
    MockIdentity public idReg;
    address public owner;
    bool public allowBlock;

    address[3] public clients;
    address[3] public freelancers;
    address[2] public arbiters;

    uint256[] public ids;
    uint256 public ghostDeposited;
    uint256 public ghostFinishedAmount;
    uint256 public ghostReFinish;
    uint256 public totalMinted;
    mapping(uint256 => mapping(uint8 => uint256)) public finishCount;

    constructor(
        ArcLanceEscrowV2 e,
        MockERC20 u,
        MockIdentity i,
        address owner_,
        address[2] memory arbs,
        bool allowBlock_
    ) {
        escrow = e;
        usdc = u;
        idReg = i;
        owner = owner_;
        arbiters = arbs;
        allowBlock = allowBlock_;
        for (uint256 k; k < 3; ++k) {
            clients[k] = makeAddr(string.concat("hClient", vm.toString(k)));
            freelancers[k] = makeAddr(string.concat("hFreelancer", vm.toString(k)));
            u.mint(clients[k], 1e15);
            totalMinted += 1e15;
            i.setOwner(k + 1, freelancers[k]);
            vm.prank(clients[k]);
            u.approve(address(e), type(uint256).max);
        }
    }

    function idsLength() external view returns (uint256) {
        return ids.length;
    }

    // ------------------------------------------------------------ helpers

    function _pick(uint256 s, uint256 m) internal view returns (bool ok, uint256 id, uint8 idx) {
        if (ids.length == 0) return (false, 0, 0);
        id = ids[s % ids.length];
        idx = uint8(m % escrow.getEscrow(id).milestoneCount);
        ok = true;
    }

    function _status(uint256 id, uint8 idx) internal view returns (uint8) {
        return escrow.getMilestone(id, idx).status;
    }

    function _after(uint256 id, uint8 idx, uint8 s0) internal {
        uint8 s1 = _status(id, idx);
        bool f0 = s0 == 3 || s0 == 5;
        bool f1 = s1 == 3 || s1 == 5;
        if (f0 && s1 != s0) ++ghostReFinish;
        if (!f0 && f1) {
            ++finishCount[id][idx];
            ghostFinishedAmount += escrow.getMilestone(id, idx).amount;
        }
    }

    // ------------------------------------------------------------ actions

    function create(uint256 c, uint256 f, uint256 n, uint256 amt, uint256 dd, bool link) external {
        n = bound(n, 1, 5);
        amt = bound(amt, 1, 20e6);
        dd = bound(dd, 1, 20);
        address cl = clients[c % 3];
        uint256 fi = f % 3;
        IArcLanceEscrowV2.MilestoneInput[] memory ms = new IArcLanceEscrowV2.MilestoneInput[](n);
        uint256 total;
        for (uint256 i; i < n; ++i) {
            uint256 a = amt + i;
            ms[i] = IArcLanceEscrowV2.MilestoneInput(a, "w");
            total += a;
        }
        vm.prank(cl);
        try escrow.createEscrow(freelancers[fi], address(usdc), "t", ms, uint32(dd), bytes32(c), link, fi + 1) returns (uint256 id) {
            ids.push(id);
            ghostDeposited += total;
        } catch {}
    }

    function deliver(uint256 s, uint256 m) external {
        (bool ok, uint256 id, uint8 idx) = _pick(s, m);
        if (!ok) return;
        uint8 s0 = _status(id, idx);
        vm.prank(escrow.getEscrow(id).freelancer);
        try escrow.markDelivered(id, idx, "n") {} catch {}
        _after(id, idx, s0);
    }

    function approve(uint256 s, uint256 m) external {
        (bool ok, uint256 id, uint8 idx) = _pick(s, m);
        if (!ok) return;
        uint8 s0 = _status(id, idx);
        vm.prank(escrow.getEscrow(id).client);
        try escrow.approveMilestone(id, idx) {} catch {}
        _after(id, idx, s0);
    }

    function release(uint256 s, uint256 m) external {
        (bool ok, uint256 id, uint8 idx) = _pick(s, m);
        if (!ok) return;
        uint8 s0 = _status(id, idx);
        try escrow.releaseMilestone(id, idx) {} catch {}
        _after(id, idx, s0);
    }

    function dispute(uint256 s, uint256 m) external {
        (bool ok, uint256 id, uint8 idx) = _pick(s, m);
        if (!ok) return;
        uint8 s0 = _status(id, idx);
        vm.prank(escrow.getEscrow(id).client);
        try escrow.disputeMilestone(id, idx, "r") {} catch {}
        _after(id, idx, s0);
    }

    function refund(uint256 s, uint256 m) external {
        (bool ok, uint256 id, uint8 idx) = _pick(s, m);
        if (!ok) return;
        uint8 s0 = _status(id, idx);
        vm.prank(escrow.getEscrow(id).client);
        try escrow.refundUndelivered(id, idx) {} catch {}
        _after(id, idx, s0);
    }

    function resolve(uint256 s, uint256 m, bool toFreelancer) external {
        (bool ok, uint256 id, uint8 idx) = _pick(s, m);
        if (!ok) return;
        uint8 s0 = _status(id, idx);
        vm.prank(escrow.getEscrow(id).arbiter);
        try escrow.resolveDispute(id, idx, toFreelancer) {} catch {}
        _after(id, idx, s0);
    }

    function expire(uint256 s, uint256 m) external {
        (bool ok, uint256 id, uint8 idx) = _pick(s, m);
        if (!ok) return;
        uint8 s0 = _status(id, idx);
        try escrow.expireDispute(id, idx) {} catch {}
        _after(id, idx, s0);
    }

    function claim(uint256 who, uint256 to) external {
        address account = who % 2 == 0 ? clients[(who / 2) % 3] : freelancers[(who / 2) % 3];
        address dest = to % 2 == 0 ? clients[(to / 2) % 3] : freelancers[(to / 2) % 3];
        vm.prank(account);
        try escrow.claim(address(usdc), dest) {} catch {}
    }

    function setBlocked(uint256 who, bool flag) external {
        if (!allowBlock) return;
        address account = who % 2 == 0 ? clients[(who / 2) % 3] : freelancers[(who / 2) % 3];
        usdc.setBlocked(account, flag);
    }

    function rotateArbiter(uint256 s) external {
        vm.prank(owner);
        escrow.setArbiter(arbiters[s % 2]);
    }

    function pauseToggle(bool flag) external {
        vm.startPrank(owner);
        if (flag && !escrow.paused()) escrow.pause();
        if (!flag && escrow.paused()) escrow.unpause();
        vm.stopPrank();
    }

    function warp(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 0, 15 days));
    }

    // ------------------------------------------------------------ views for invariants

    function sumClaimable() public view returns (uint256 total) {
        for (uint256 i; i < 3; ++i) {
            total += escrow.claimable(clients[i], address(usdc)) + escrow.claimable(freelancers[i], address(usdc));
        }
    }

    function sumActorBalances() public view returns (uint256 total) {
        for (uint256 i; i < 3; ++i) {
            total += usdc.balanceOf(clients[i]) + usdc.balanceOf(freelancers[i]);
        }
    }

    function liveAmount() public view returns (uint256 live) {
        for (uint256 i; i < ids.length; ++i) {
            IArcLanceEscrowV2.EscrowInfo memory e = escrow.getEscrow(ids[i]);
            for (uint8 j; j < e.milestoneCount; ++j) {
                IArcLanceEscrowV2.Milestone memory ms = escrow.getMilestone(ids[i], j);
                if (ms.status != 3 && ms.status != 5) live += ms.amount;
            }
        }
    }
}

abstract contract EscrowInvariantBase is Test {
    ArcLanceEscrowV2 internal escrow;
    MockERC20 internal usdc;
    EscrowHandler internal handler;

    function _allowBlock() internal pure virtual returns (bool);

    function setUp() public {
        usdc = new MockERC20("USDC", "USDC", 6);
        MockERC20 eurc = new MockERC20("EURC", "EURC", 6);
        MockIdentity idReg = new MockIdentity();
        MockReputation repReg = new MockReputation(idReg);
        address owner = makeAddr("owner");
        address[2] memory arbs = [makeAddr("arbA"), makeAddr("arbB")];
        escrow = new ArcLanceEscrowV2(owner, address(usdc), address(eurc), arbs[0], address(idReg), address(repReg));
        handler = new EscrowHandler(escrow, usdc, idReg, owner, arbs, _allowBlock());
        targetContract(address(handler));
    }

    /// S2: token balance covers every live milestone plus every deferred credit.
    function _checkSolvency() internal view {
        assertGe(usdc.balanceOf(address(escrow)), handler.liveAmount() + handler.sumClaimable());
    }

    /// Independent ghost accounting agrees with the contract's own state.
    function _checkGhostAccounting() internal view {
        assertEq(handler.liveAmount(), handler.ghostDeposited() - handler.ghostFinishedAmount());
        assertEq(
            handler.sumActorBalances() + usdc.balanceOf(address(escrow)), handler.totalMinted(), "token conservation"
        );
    }

    /// S6: each milestone finishes at most once and never changes after finishing.
    function _checkSinglePayout() internal view {
        assertEq(handler.ghostReFinish(), 0);
        uint256 n = handler.idsLength();
        for (uint256 i; i < n; ++i) {
            uint256 id = handler.ids(i);
            IArcLanceEscrowV2.EscrowInfo memory e = escrow.getEscrow(id);
            uint256 finished;
            uint256 released;
            for (uint8 j; j < e.milestoneCount; ++j) {
                assertLe(handler.finishCount(id, j), 1);
                IArcLanceEscrowV2.Milestone memory ms = escrow.getMilestone(id, j);
                if (ms.status == 3 || ms.status == 5) ++finished;
                if (ms.status == 3) released += ms.amount;
            }
            assertEq(e.finishedCount, finished);
            assertLe(e.releasedAmount, released);
            assertLe(e.releasedAmount, e.totalAmount);
        }
    }
}

/// With no blocked parties, no credits exist and the balance equals the live milestones exactly.
contract EscrowInvariantNoBlockTest is EscrowInvariantBase {
    function _allowBlock() internal pure override returns (bool) {
        return false;
    }

    /// forge-config: default.invariant.runs = 64
    /// forge-config: default.invariant.depth = 100
    function invariant_BalanceEqualsLiveMilestonesExactly() public view {
        assertEq(handler.sumClaimable(), 0);
        assertEq(usdc.balanceOf(address(escrow)), handler.liveAmount());
    }

    /// forge-config: default.invariant.runs = 64
    /// forge-config: default.invariant.depth = 100
    function invariant_Solvency() public view {
        _checkSolvency();
    }

    /// forge-config: default.invariant.runs = 64
    /// forge-config: default.invariant.depth = 100
    function invariant_GhostAccountingAndConservation() public view {
        _checkGhostAccounting();
    }

    /// forge-config: default.invariant.runs = 64
    /// forge-config: default.invariant.depth = 100
    function invariant_EachMilestonePaysOutAtMostOnce() public view {
        _checkSinglePayout();
    }
}

/// With blocking enabled, deferred credits exist; the contract must stay solvent and exact.
contract EscrowInvariantWithBlockTest is EscrowInvariantBase {
    function _allowBlock() internal pure override returns (bool) {
        return true;
    }

    /// forge-config: default.invariant.runs = 64
    /// forge-config: default.invariant.depth = 100
    function invariant_BalanceCoversLiveMilestonesPlusCredits() public view {
        _checkSolvency();
        assertEq(usdc.balanceOf(address(escrow)), handler.liveAmount() + handler.sumClaimable());
    }

    /// forge-config: default.invariant.runs = 64
    /// forge-config: default.invariant.depth = 100
    function invariant_GhostAccountingAndConservation() public view {
        _checkGhostAccounting();
    }

    /// forge-config: default.invariant.runs = 64
    /// forge-config: default.invariant.depth = 100
    function invariant_EachMilestonePaysOutAtMostOnce() public view {
        _checkSinglePayout();
    }
}
