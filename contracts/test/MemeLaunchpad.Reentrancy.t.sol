// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {LaunchpadTestBase} from "./MemeLaunchpad.Base.t.sol";
import {MemeLaunchpad} from "../MemeLaunchpad.sol";
import {ReentrantToken, FeeOnTransferToken} from "../test-helpers/MockERC20.sol";

/// @dev The quote token re-enters the launchpad while the launchpad is mid-call (during USDC movement).
contract LaunchpadReentrancyTest is LaunchpadTestBase {
    ReentrantToken internal evil;
    MemeLaunchpad internal elp;

    function setUp() public override {
        super.setUp();
        evil = new ReentrantToken();
        elp = new MemeLaunchpad(address(evil), owner, feeRecipient, defaultParams());
        address[4] memory users = [creator, alice, bob, carol];
        for (uint256 i = 0; i < users.length; i++) {
            evil.mint(users[i], FUND);
            vm.prank(users[i]);
            evil.approve(address(elp), MAX);
        }
    }

    // ------------------------------------------------------------- helpers

    function _create(address who) internal returns (address t) {
        vm.prank(who);
        t = elp.createToken("Meme Coin", "MEME", "ipfs://meme", HASH, 0);
    }

    function _buy(address who, address t, uint256 amt) internal returns (uint256 out) {
        vm.prank(who);
        (, out) = elp.buy(t, amt, 0, MAX);
        vm.prank(who);
        IERC20(t).approve(address(elp), MAX);
    }

    function _assertBlocked() internal view {
        assertTrue(evil.reentryAttempted(), "hook never fired");
        assertFalse(evil.lastReentrySucceeded(), "reentrant call succeeded");
        assertEq(bytes4(evil.lastReturn()), ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
    }

    function _assertSolvent() internal view {
        assertGe(evil.balanceOf(address(elp)), elp.totalCurveUsdc() + elp.totalPoolUsdc() + elp.accruedFees());
    }

    function _graduated() internal returns (address t) {
        t = _create(creator);
        skip(WINDOW);
        _buy(bob, t, 1e12);
        assertTrue(elp.curveOf(t).graduated);
    }

    // ------------------------------------------------------------- attacks

    function test_CreateToken_ReentryBlocked() public {
        bytes memory data = abi.encodeCall(MemeLaunchpad.createToken, ("X", "X", "", HASH, 0));
        evil.arm(address(elp), data, false);
        address t = _create(creator);
        _assertBlocked();
        assertEq(elp.allTokensLength(), 1);
        assertEq(elp.tokenAt(0), t);
        assertEq(elp.accruedFees(), CREATE_FEE);
    }

    function test_Buy_ReentryIntoBuyBlocked() public {
        address t = _create(creator);
        skip(WINDOW);
        evil.arm(address(elp), abi.encodeCall(MemeLaunchpad.buy, (t, 10e6, 0, MAX)), false);
        uint256 out = _buy(alice, t, 50e6);
        _assertBlocked();
        assertEq(IERC20(t).balanceOf(alice), out);
        assertEq(elp.curveOf(t).usdcReserve, 49.5e6);
        _assertSolvent();
    }

    function test_Buy_ReentryIntoWithdrawFeesBlocked() public {
        address t = _create(creator);
        skip(WINDOW);
        evil.arm(address(elp), abi.encodeCall(MemeLaunchpad.withdrawFees, ()), false);
        _buy(alice, t, 50e6);
        _assertBlocked();
        assertEq(evil.balanceOf(feeRecipient), 0, "fees not drained mid-trade");
        assertEq(elp.accruedFees(), CREATE_FEE + 0.5e6);
        _assertSolvent();
    }

    function test_Buy_ReentryIntoSellBlocked() public {
        address t = _create(creator);
        skip(WINDOW);
        uint256 out = _buy(alice, t, 20e6);
        evil.arm(address(elp), abi.encodeCall(MemeLaunchpad.sell, (t, out / 2, 0, MAX)), false);
        _buy(bob, t, 20e6);
        _assertBlocked();
        assertEq(IERC20(t).balanceOf(alice), out);
    }

    function test_Sell_ReentryIntoSellBlocked() public {
        address t = _create(creator);
        skip(WINDOW);
        uint256 out = _buy(alice, t, 100e6);
        evil.arm(address(elp), abi.encodeCall(MemeLaunchpad.sell, (t, out / 4, 0, MAX)), false);
        vm.prank(alice);
        elp.sell(t, out / 2, 0, MAX);
        _assertBlocked();
        assertEq(IERC20(t).balanceOf(alice), out - out / 2);
        _assertSolvent();
    }

    function test_Sell_ReentryIntoBuyBlocked() public {
        address t = _create(creator);
        skip(WINDOW);
        uint256 out = _buy(alice, t, 100e6);
        evil.arm(address(elp), abi.encodeCall(MemeLaunchpad.buy, (t, 5e6, 0, MAX)), false);
        vm.prank(alice);
        elp.sell(t, out / 2, 0, MAX);
        _assertBlocked();
    }

    function test_PoolBuy_ReentryIntoPoolSellBlocked() public {
        address t = _graduated();
        evil.arm(address(elp), abi.encodeCall(MemeLaunchpad.poolSell, (t, 1e18, 0, MAX)), false);
        uint256 poolBefore = elp.poolOf(t).usdcReserve;
        vm.prank(alice);
        uint256 out = elp.poolBuy(t, 10e6, 0, MAX);
        _assertBlocked();
        assertEq(IERC20(t).balanceOf(alice), out);
        assertEq(elp.poolOf(t).usdcReserve, poolBefore + 10e6);
        _assertSolvent();
    }

    function test_PoolSell_ReentryIntoPoolBuyBlocked() public {
        address t = _graduated();
        evil.arm(address(elp), abi.encodeCall(MemeLaunchpad.poolBuy, (t, 1e6, 0, MAX)), false);
        uint256 bal = IERC20(t).balanceOf(bob);
        vm.prank(bob);
        elp.poolSell(t, 10_000_000e18, 0, MAX);
        _assertBlocked();
        assertEq(IERC20(t).balanceOf(bob), bal - 10_000_000e18);
        _assertSolvent();
    }

    function test_PoolBuy_ReentryIntoWithdrawFeesBlocked() public {
        address t = _graduated();
        evil.arm(address(elp), abi.encodeCall(MemeLaunchpad.withdrawFees, ()), false);
        vm.prank(alice);
        elp.poolBuy(t, 10e6, 0, MAX);
        _assertBlocked();
        assertEq(evil.balanceOf(feeRecipient), 0);
        _assertSolvent();
    }

    function test_WithdrawFees_ReentryBlocked() public {
        _create(creator);
        evil.arm(address(elp), abi.encodeCall(MemeLaunchpad.withdrawFees, ()), false);
        elp.withdrawFees();
        _assertBlocked();
        assertEq(evil.balanceOf(feeRecipient), CREATE_FEE, "paid exactly once");
        assertEq(elp.accruedFees(), 0);
    }

    function test_Buy_PropagatedReentrancyRevertsWholeTrade() public {
        address t = _create(creator);
        skip(WINDOW);
        evil.arm(address(elp), abi.encodeCall(MemeLaunchpad.withdrawFees, ()), true);
        vm.prank(alice);
        vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        elp.buy(t, 10e6, 0, MAX);
        assertEq(elp.curveOf(t).usdcReserve, 0);
        assertEq(IERC20(t).balanceOf(alice), 0);
    }

    // ---------------------------------------------------- hostile USDC behaviour

    function test_FeeOnTransferUsdc_PullIsRejected() public {
        FeeOnTransferToken fot = new FeeOnTransferToken();
        MemeLaunchpad flp = new MemeLaunchpad(address(fot), owner, feeRecipient, defaultParams());
        fot.mint(creator, FUND);
        vm.prank(creator);
        fot.approve(address(flp), MAX);
        vm.prank(creator);
        vm.expectRevert(
            abi.encodeWithSelector(MemeLaunchpad.UnexpectedUsdcTransfer.selector, CREATE_FEE, 0, CREATE_FEE * 99 / 100)
        );
        flp.createToken("A", "A", "", HASH, 0);
        assertEq(flp.allTokensLength(), 0);
    }
}
