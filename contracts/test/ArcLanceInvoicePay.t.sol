// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {ArcLanceInvoicePay} from "../ArcLanceInvoicePay.sol";
import {MockERC20} from "./mocks/MockERC20.sol";

contract InvoicePayHandler is Test {
    ArcLanceInvoicePay public pay;
    MockERC20 public usdc;
    MockERC20 public eurc;
    address[3] public payers;
    address[3] public payees;
    bytes32[] public ids;

    constructor(ArcLanceInvoicePay p, MockERC20 u, MockERC20 e) {
        pay = p;
        usdc = u;
        eurc = e;
        for (uint256 i; i < 3; ++i) {
            payers[i] = makeAddr(string.concat("payer", vm.toString(i)));
            payees[i] = makeAddr(string.concat("payee", vm.toString(i)));
            u.mint(payers[i], 1e30);
            e.mint(payers[i], 1e30);
            vm.startPrank(payers[i]);
            u.approve(address(p), type(uint256).max);
            e.approve(address(p), type(uint256).max);
            vm.stopPrank();
        }
    }

    function payInvoice(uint256 a, uint256 b, uint256 amount, uint256 refSeed, bool useEurc) external {
        address payer = payers[a % 3];
        address payee = payees[b % 3];
        address token = useEurc ? address(eurc) : address(usdc);
        amount = bound(amount, 1, 1e12);
        bytes32 ref = bytes32(refSeed % 4);
        vm.prank(payer);
        try pay.payInvoice(payee, token, amount, ref, "n") {
            ids.push(pay.invoiceIdOf(payee, token, amount, ref));
        } catch {}
    }

    function idsLength() external view returns (uint256) {
        return ids.length;
    }
}

contract ArcLanceInvoicePayTest is Test {
    ArcLanceInvoicePay internal pay;
    MockERC20 internal usdc;
    MockERC20 internal eurc;

    address internal payer = makeAddr("payer");
    address internal payee = makeAddr("payee");
    address internal other = makeAddr("other");
    bytes32 internal constant REF = keccak256("INV-007");
    uint256 internal constant AMOUNT = 250e6;

    event InvoicePaid(
        bytes32 indexed invoiceId,
        address indexed payee,
        address indexed payer,
        address token,
        uint256 amount,
        bytes32 ref,
        string note
    );

    InvoicePayHandler internal handler;

    function setUp() public {
        usdc = new MockERC20("USDC", "USDC", 6);
        eurc = new MockERC20("EURC", "EURC", 6);
        pay = new ArcLanceInvoicePay(address(usdc), address(eurc));
        usdc.mint(payer, 1_000_000e6);
        eurc.mint(payer, 1_000_000e6);
        vm.startPrank(payer);
        usdc.approve(address(pay), type(uint256).max);
        eurc.approve(address(pay), type(uint256).max);
        vm.stopPrank();

        handler = new InvoicePayHandler(pay, usdc, eurc);
        targetContract(address(handler));
    }

    // ---------------------------------------------------------------- constructor

    function test_ConstructorStoresTokens() public view {
        assertEq(pay.usdc(), address(usdc));
        assertEq(pay.eurc(), address(eurc));
    }

    function test_ConstructorRejectsZeroUsdc() public {
        vm.expectRevert(ArcLanceInvoicePay.InvalidInput.selector);
        new ArcLanceInvoicePay(address(0), address(eurc));
    }

    function test_ConstructorRejectsZeroEurc() public {
        vm.expectRevert(ArcLanceInvoicePay.InvalidInput.selector);
        new ArcLanceInvoicePay(address(usdc), address(0));
    }

    function test_ConstructorRejectsEqualTokens() public {
        vm.expectRevert(ArcLanceInvoicePay.InvalidInput.selector);
        new ArcLanceInvoicePay(address(usdc), address(usdc));
    }

    // ---------------------------------------------------------------- happy path

    function test_ExactPaymentPaysPayeeDirectlyAndContractHoldsNothing() public {
        bytes32 id = pay.invoiceIdOf(payee, address(usdc), AMOUNT, REF);
        assertFalse(pay.paid(id));

        vm.prank(payer);
        pay.payInvoice(payee, address(usdc), AMOUNT, REF, "thanks");

        assertTrue(pay.paid(id));
        assertEq(usdc.balanceOf(payee), AMOUNT);
        assertEq(usdc.balanceOf(payer), 1_000_000e6 - AMOUNT);
        assertEq(usdc.balanceOf(address(pay)), 0);
        assertEq(eurc.balanceOf(address(pay)), 0);
    }

    function test_EmitsInvoicePaid() public {
        bytes32 id = pay.invoiceIdOf(payee, address(usdc), AMOUNT, REF);
        vm.expectEmit(true, true, true, true, address(pay));
        emit InvoicePaid(id, payee, payer, address(usdc), AMOUNT, REF, "hello");
        vm.prank(payer);
        pay.payInvoice(payee, address(usdc), AMOUNT, REF, "hello");
    }

    function test_EurcPaymentWorks() public {
        vm.prank(payer);
        pay.payInvoice(payee, address(eurc), AMOUNT, REF, "");
        assertEq(eurc.balanceOf(payee), AMOUNT);
        assertTrue(pay.paid(pay.invoiceIdOf(payee, address(eurc), AMOUNT, REF)));
    }

    function test_ThirdPartyPayerIsRecordedAndPayeeGetsExactAmount() public {
        usdc.mint(other, AMOUNT);
        vm.startPrank(other);
        usdc.approve(address(pay), AMOUNT);
        bytes32 id = pay.invoiceIdOf(payee, address(usdc), AMOUNT, REF);
        vm.expectEmit(true, true, true, true, address(pay));
        emit InvoicePaid(id, payee, other, address(usdc), AMOUNT, REF, "");
        pay.payInvoice(payee, address(usdc), AMOUNT, REF, "");
        vm.stopPrank();
        assertEq(usdc.balanceOf(payee), AMOUNT);
        assertEq(usdc.balanceOf(other), 0);
    }

    function test_NoteOfExactly140BytesAccepted() public {
        bytes memory note = new bytes(140);
        for (uint256 i; i < 140; ++i) note[i] = "a";
        vm.prank(payer);
        pay.payInvoice(payee, address(usdc), AMOUNT, REF, string(note));
        assertEq(usdc.balanceOf(payee), AMOUNT);
    }

    // ---------------------------------------------------------------- duplicates & commitment

    function test_SecondPaymentOfSameInvoiceRevertsAlreadyPaid() public {
        vm.prank(payer);
        pay.payInvoice(payee, address(usdc), AMOUNT, REF, "");
        bytes32 id = pay.invoiceIdOf(payee, address(usdc), AMOUNT, REF);

        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(ArcLanceInvoicePay.AlreadyPaid.selector, id));
        pay.payInvoice(payee, address(usdc), AMOUNT, REF, "");

        // a different payer can't double pay either, and the payee only received once
        usdc.mint(other, AMOUNT);
        vm.startPrank(other);
        usdc.approve(address(pay), AMOUNT);
        vm.expectRevert(abi.encodeWithSelector(ArcLanceInvoicePay.AlreadyPaid.selector, id));
        pay.payInvoice(payee, address(usdc), AMOUNT, REF, "");
        vm.stopPrank();
        assertEq(usdc.balanceOf(payee), AMOUNT);
    }

    function test_DifferentAmountGivesDifferentIdAndDoesNotMarkFirstPaid() public {
        bytes32 first = pay.invoiceIdOf(payee, address(usdc), AMOUNT, REF);
        bytes32 second = pay.invoiceIdOf(payee, address(usdc), AMOUNT + 1, REF);
        assertNotEq(first, second);

        vm.prank(payer);
        pay.payInvoice(payee, address(usdc), AMOUNT + 1, REF, "");
        assertTrue(pay.paid(second));
        assertFalse(pay.paid(first));
    }

    function test_DifferentTokenGivesDifferentIdAndDoesNotMarkFirstPaid() public {
        bytes32 first = pay.invoiceIdOf(payee, address(usdc), AMOUNT, REF);
        bytes32 second = pay.invoiceIdOf(payee, address(eurc), AMOUNT, REF);
        assertNotEq(first, second);

        vm.prank(payer);
        pay.payInvoice(payee, address(eurc), AMOUNT, REF, "");
        assertTrue(pay.paid(second));
        assertFalse(pay.paid(first));

        // the real USDC invoice can still be paid afterwards
        vm.prank(payer);
        pay.payInvoice(payee, address(usdc), AMOUNT, REF, "");
        assertTrue(pay.paid(first));
    }

    function test_InvoiceIdIsBoundToChainAndContract() public {
        ArcLanceInvoicePay pay2 = new ArcLanceInvoicePay(address(usdc), address(eurc));
        assertNotEq(
            pay.invoiceIdOf(payee, address(usdc), AMOUNT, REF), pay2.invoiceIdOf(payee, address(usdc), AMOUNT, REF)
        );
        bytes32 before = pay.invoiceIdOf(payee, address(usdc), AMOUNT, REF);
        vm.chainId(12345);
        assertNotEq(before, pay.invoiceIdOf(payee, address(usdc), AMOUNT, REF));
    }

    function testFuzz_InvoiceIdCommitsToAllTerms(address p, address t, uint256 a, bytes32 r, address p2, address t2, uint256 a2, bytes32 r2)
        public
        view
    {
        bytes32 id = pay.invoiceIdOf(p, t, a, r);
        assertEq(id, keccak256(abi.encode(block.chainid, address(pay), p, t, a, r)));
        bool same = p == p2 && t == t2 && a == a2 && r == r2;
        if (same) assertEq(id, pay.invoiceIdOf(p2, t2, a2, r2));
        else assertNotEq(id, pay.invoiceIdOf(p2, t2, a2, r2));
    }

    function testFuzz_PayingOneInvoiceNeverMarksAnotherPaid(uint96 amount, uint96 otherAmount, bytes32 ref, bytes32 otherRef) public {
        amount = uint96(bound(amount, 1, 1e12));
        otherAmount = uint96(bound(otherAmount, 1, 1e12));
        vm.assume(amount != otherAmount || ref != otherRef);
        vm.prank(payer);
        pay.payInvoice(payee, address(usdc), amount, ref, "");
        assertTrue(pay.paid(pay.invoiceIdOf(payee, address(usdc), amount, ref)));
        assertFalse(pay.paid(pay.invoiceIdOf(payee, address(usdc), otherAmount, otherRef)));
        assertFalse(pay.paid(pay.invoiceIdOf(payee, address(eurc), amount, ref)));
        assertFalse(pay.paid(pay.invoiceIdOf(other, address(usdc), amount, ref)));
    }

    function testFuzz_PaymentMovesExactlyAmountAndKeepsContractEmpty(uint96 amount, bytes32 ref, bool useEurc) public {
        amount = uint96(bound(amount, 1, 1_000_000e6));
        MockERC20 token = useEurc ? eurc : usdc;
        uint256 payerBefore = token.balanceOf(payer);
        vm.prank(payer);
        pay.payInvoice(payee, address(token), amount, ref, "x");
        assertEq(token.balanceOf(payee), amount);
        assertEq(token.balanceOf(payer), payerBefore - amount);
        assertEq(token.balanceOf(address(pay)), 0);
    }

    // ---------------------------------------------------------------- reverts

    function test_RevertsPayeeZero() public {
        vm.prank(payer);
        vm.expectRevert(ArcLanceInvoicePay.InvalidInput.selector);
        pay.payInvoice(address(0), address(usdc), AMOUNT, REF, "");
    }

    function test_RevertsPayeeSelf() public {
        vm.prank(payer);
        vm.expectRevert(ArcLanceInvoicePay.InvalidInput.selector);
        pay.payInvoice(payer, address(usdc), AMOUNT, REF, "");
    }

    function test_RevertsPayeeIsContract() public {
        vm.prank(payer);
        vm.expectRevert(ArcLanceInvoicePay.InvalidInput.selector);
        pay.payInvoice(address(pay), address(usdc), AMOUNT, REF, "");
    }

    function test_RevertsZeroAmount() public {
        vm.prank(payer);
        vm.expectRevert(ArcLanceInvoicePay.InvalidInput.selector);
        pay.payInvoice(payee, address(usdc), 0, REF, "");
    }

    function test_RevertsNoteOver140Bytes() public {
        bytes memory note = new bytes(141);
        for (uint256 i; i < 141; ++i) note[i] = "a";
        vm.prank(payer);
        vm.expectRevert(ArcLanceInvoicePay.InvalidInput.selector);
        pay.payInvoice(payee, address(usdc), AMOUNT, REF, string(note));
    }

    function test_RevertsUnsupportedToken() public {
        MockERC20 rogue = new MockERC20("R", "R", 6);
        rogue.mint(payer, AMOUNT);
        vm.startPrank(payer);
        rogue.approve(address(pay), AMOUNT);
        vm.expectRevert(abi.encodeWithSelector(ArcLanceInvoicePay.UnsupportedToken.selector, address(rogue)));
        pay.payInvoice(payee, address(rogue), AMOUNT, REF, "");
        vm.expectRevert(abi.encodeWithSelector(ArcLanceInvoicePay.UnsupportedToken.selector, address(0)));
        pay.payInvoice(payee, address(0), AMOUNT, REF, "");
        vm.stopPrank();
    }

    function test_BlockedPayeeRevertsAndPayerKeepsFundsAndInvoiceStaysUnpaid() public {
        usdc.setBlocked(payee, true);
        uint256 before = usdc.balanceOf(payer);
        vm.prank(payer);
        vm.expectRevert();
        pay.payInvoice(payee, address(usdc), AMOUNT, REF, "");
        assertEq(usdc.balanceOf(payer), before);
        assertFalse(pay.paid(pay.invoiceIdOf(payee, address(usdc), AMOUNT, REF)));

        usdc.setBlocked(payee, false);
        vm.prank(payer);
        pay.payInvoice(payee, address(usdc), AMOUNT, REF, "");
        assertEq(usdc.balanceOf(payee), AMOUNT);
    }

    function test_RevertsWithoutAllowanceOrBalance() public {
        address broke = makeAddr("broke");
        vm.prank(broke);
        vm.expectRevert();
        pay.payInvoice(payee, address(usdc), AMOUNT, REF, "");
        assertFalse(pay.paid(pay.invoiceIdOf(payee, address(usdc), AMOUNT, REF)));
    }

    function testFuzz_NoteLengthBoundary(uint8 len) public {
        bytes memory note = new bytes(len);
        for (uint256 i; i < len; ++i) note[i] = "z";
        vm.prank(payer);
        if (len > 140) vm.expectRevert(ArcLanceInvoicePay.InvalidInput.selector);
        pay.payInvoice(payee, address(usdc), AMOUNT, REF, string(note));
    }

    // ---------------------------------------------------------------- invariants (S1)

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 50
    function invariant_ContractNeverHoldsTokens() public view {
        assertEq(usdc.balanceOf(address(pay)), 0);
        assertEq(eurc.balanceOf(address(pay)), 0);
    }

    /// forge-config: default.invariant.runs = 32
    /// forge-config: default.invariant.depth = 50
    function invariant_EveryRecordedInvoiceIsPaid() public view {
        uint256 n = handler.idsLength();
        for (uint256 i; i < n; ++i) {
            assertTrue(pay.paid(handler.ids(i)));
        }
    }
}
