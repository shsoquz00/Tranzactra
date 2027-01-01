// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {LaunchpadTestBase} from "./MemeLaunchpad.Base.t.sol";
import {MemeLaunchpad} from "../MemeLaunchpad.sol";

contract LaunchpadPoolTest is LaunchpadTestBase {
    address internal t; // graduated; bob holds ~all curve tokens
    address internal fresh; // not graduated

    function setUp() public override {
        super.setUp();
        t = _newToken(creator, 0);
        _graduate(t, bob);
        fresh = _newToken(alice, 0);
    }

    function _pool() internal view returns (uint256 u, uint256 k) {
        MemeLaunchpad.Pool memory p = lp.poolOf(t);
        return (p.usdcReserve, p.tokenReserve);
    }

    // --------------------------------------------------------------- poolBuy

    function test_PoolBuy_MatchesReferenceAndEmitsPoolSwap() public {
        (uint256 pu, uint256 pt) = _pool();
        uint256 amountIn = 100e6;
        uint256 expected = refPool(amountIn, pu, pt);
        uint256 aliceUsdc = usdc.balanceOf(alice);
        uint256 lpUsdc = usdc.balanceOf(address(lp));
        uint256 feesBefore = lp.accruedFees();

        vm.expectEmit(true, true, false, true, address(lp));
        emit MemeLaunchpad.PoolSwap(t, alice, true, amountIn, expected, pu + amountIn, pt - expected, block.timestamp);
        vm.prank(alice);
        uint256 out = lp.poolBuy(t, amountIn, expected, block.timestamp);

        assertEq(out, expected);
        assertEq(IERC20(t).balanceOf(alice), expected);
        assertEq(usdc.balanceOf(alice), aliceUsdc - amountIn);
        assertEq(usdc.balanceOf(address(lp)), lpUsdc + amountIn);
        (uint256 u1, uint256 t1) = _pool();
        assertEq(u1, pu + amountIn, "whole input (incl. fee) stays in pool USDC");
        assertEq(t1, pt - expected);
        assertEq(lp.totalPoolUsdc(), u1);
        assertEq(lp.accruedFees(), feesBefore, "pool fee is not protocol revenue");
        assertGe(u1 * t1, pu * pt, "k never decreases");
    }

    function test_PoolBuy_HardcodedReferenceValue() public {
        // Uniswap-V2: out = in*9970*rOut / (rIn*10000 + in*9970)
        (uint256 pu, uint256 pt) = _pool();
        uint256 expected = uint256(1e6) * 9970 * pt / (pu * 10_000 + uint256(1e6) * 9970);
        vm.prank(alice);
        assertEq(lp.poolBuy(t, 1e6, 0, MAX), expected);
    }

    function test_PoolBuy_RaisesPrice() public {
        uint256 p0 = lp.priceOf(t);
        vm.prank(alice);
        lp.poolBuy(t, 100e6, 0, MAX);
        assertGt(lp.priceOf(t), p0);
    }

    function test_PoolBuy_WorksWhilePausedAndIgnoresCurveFee() public {
        vm.startPrank(owner);
        lp.setLaunchesPaused(true);
        lp.setTradeFeeBps(300);
        vm.stopPrank();
        (uint256 pu, uint256 pt) = _pool();
        vm.prank(alice);
        assertEq(lp.poolBuy(t, 10e6, 0, MAX), refPool(10e6, pu, pt));
    }

    function test_PoolBuy_RevertsZeroAmount() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.ZeroAmount.selector, bytes32("usdcIn")));
        lp.poolBuy(t, 0, 0, MAX);
    }

    function test_PoolBuy_RevertsBeforeGraduation() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.PoolNotReady.selector, fresh));
        lp.poolBuy(fresh, 1e6, 0, MAX);
    }

    function test_PoolBuy_RevertsUnknownToken() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.UnknownToken.selector, address(9)));
        lp.poolBuy(address(9), 1e6, 0, MAX);
    }

    function test_PoolBuy_RevertsExpiredDeadline() public {
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(MemeLaunchpad.DeadlineExpired.selector, block.timestamp - 1, block.timestamp)
        );
        lp.poolBuy(t, 1e6, 0, block.timestamp - 1);
    }

    function test_PoolBuy_RevertsSlippage() public {
        (uint256 pu, uint256 pt) = _pool();
        uint256 expected = refPool(10e6, pu, pt);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.Slippage.selector, expected, expected + 1));
        lp.poolBuy(t, 10e6, expected + 1, MAX);
    }

    function test_PoolBuy_RevertsWithoutAllowance() public {
        address nobody = makeAddr("nobody");
        usdc.mint(nobody, 5e6);
        vm.prank(nobody);
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientAllowance.selector, address(lp), 0, 5e6)
        );
        lp.poolBuy(t, 5e6, 0, MAX);
    }

    // -------------------------------------------------------------- poolSell

    function test_PoolSell_MatchesReferenceAndEmitsPoolSwap() public {
        (uint256 pu, uint256 pt) = _pool();
        uint256 amountIn = 50_000_000e18;
        uint256 expected = refPool(amountIn, pt, pu);
        uint256 bobUsdc = usdc.balanceOf(bob);
        uint256 lpUsdc = usdc.balanceOf(address(lp));
        uint256 feesBefore = lp.accruedFees();

        vm.expectEmit(true, true, false, true, address(lp));
        emit MemeLaunchpad.PoolSwap(t, bob, false, expected, amountIn, pu - expected, pt + amountIn, block.timestamp);
        vm.prank(bob);
        uint256 out = lp.poolSell(t, amountIn, expected, block.timestamp);

        assertEq(out, expected);
        assertEq(usdc.balanceOf(bob), bobUsdc + expected);
        assertEq(usdc.balanceOf(address(lp)), lpUsdc - expected);
        (uint256 u1, uint256 t1) = _pool();
        assertEq(u1, pu - expected);
        assertEq(t1, pt + amountIn, "whole input (incl. fee) stays in pool tokens");
        assertEq(lp.totalPoolUsdc(), u1);
        assertEq(lp.accruedFees(), feesBefore);
        assertGe(u1 * t1, pu * pt, "k never decreases");
        assertEq(IERC20(t).balanceOf(address(lp)), t1);
    }

    function test_PoolSell_LowersPrice() public {
        uint256 p0 = lp.priceOf(t);
        vm.prank(bob);
        lp.poolSell(t, 10_000_000e18, 0, MAX);
        assertLt(lp.priceOf(t), p0);
    }

    function test_PoolSell_RevertsZeroAmount() public {
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.ZeroAmount.selector, bytes32("tokensIn")));
        lp.poolSell(t, 0, 0, MAX);
    }

    function test_PoolSell_RevertsZeroOutputForDust() public {
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.ZeroOutput.selector, t, 1));
        lp.poolSell(t, 1, 0, MAX);
    }

    function test_PoolSell_RevertsBeforeGraduation() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.PoolNotReady.selector, fresh));
        lp.poolSell(fresh, 1e18, 0, MAX);
    }

    function test_PoolSell_RevertsUnknownToken() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.UnknownToken.selector, address(9)));
        lp.poolSell(address(9), 1e18, 0, MAX);
    }

    function test_PoolSell_RevertsExpiredDeadline() public {
        vm.prank(bob);
        vm.expectRevert(
            abi.encodeWithSelector(MemeLaunchpad.DeadlineExpired.selector, block.timestamp - 1, block.timestamp)
        );
        lp.poolSell(t, 1e18, 0, block.timestamp - 1);
    }

    function test_PoolSell_RevertsSlippage() public {
        (uint256 pu, uint256 pt) = _pool();
        uint256 expected = refPool(1_000_000e18, pt, pu);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.Slippage.selector, expected, expected + 1));
        lp.poolSell(t, 1_000_000e18, expected + 1, MAX);
    }

    function test_PoolSell_RevertsWithoutTokenBalance() public {
        _approveTok(carol, t);
        vm.prank(carol);
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, carol, 0, 1_000_000e18)
        );
        lp.poolSell(t, 1_000_000e18, 0, MAX);
    }

    function test_PoolSell_RevertsWithoutTokenAllowance() public {
        vm.prank(bob);
        IERC20(t).approve(address(lp), 0);
        vm.prank(bob);
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientAllowance.selector, address(lp), 0, 1_000_000e18)
        );
        lp.poolSell(t, 1_000_000e18, 0, MAX);
    }

    // ----------------------------------------------------------------- quotes

    function test_PoolQuoteBuy_MatchesExecutionExactly() public {
        uint256 q = lp.poolQuoteBuy(t, 77e6);
        (uint256 pu, uint256 pt) = _pool();
        assertEq(q, refPool(77e6, pu, pt));
        vm.prank(alice);
        assertEq(lp.poolBuy(t, 77e6, 0, MAX), q);
    }

    function test_PoolQuoteSell_MatchesExecutionExactly() public {
        uint256 q = lp.poolQuoteSell(t, 33_333_333e18);
        (uint256 pu, uint256 pt) = _pool();
        assertEq(q, refPool(33_333_333e18, pt, pu));
        vm.prank(bob);
        assertEq(lp.poolSell(t, 33_333_333e18, 0, MAX), q);
    }

    function test_PoolQuotes_ZeroInputQuoteZero() public view {
        assertEq(lp.poolQuoteBuy(t, 0), 0);
        assertEq(lp.poolQuoteSell(t, 0), 0);
    }

    function test_PoolQuotes_RevertBeforeGraduationAndForUnknown() public {
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.PoolNotReady.selector, fresh));
        lp.poolQuoteBuy(fresh, 1e6);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.PoolNotReady.selector, fresh));
        lp.poolQuoteSell(fresh, 1e18);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.UnknownToken.selector, address(9)));
        lp.poolQuoteBuy(address(9), 1);
    }

    // ----------------------------------------------------- locked liquidity

    function test_Pool_RoundTripsLoseToFees() public {
        vm.prank(alice);
        uint256 tokens = lp.poolBuy(t, 100e6, 0, MAX);
        _approveTok(alice, t);
        vm.prank(alice);
        uint256 back = lp.poolSell(t, tokens, 0, MAX);
        assertLt(back, 100e6);
    }

    function test_Pool_ManySwapsKeepUsdcAccountingExact() public {
        for (uint256 i = 0; i < 6; i++) {
            vm.prank(alice);
            uint256 tk = lp.poolBuy(t, (i + 1) * 13e6, 0, MAX);
            _approveTok(alice, t);
            vm.prank(alice);
            lp.poolSell(t, tk / 2, 0, MAX);
        }
        (uint256 u, uint256 tk2) = _pool();
        assertEq(lp.totalPoolUsdc(), u);
        assertEq(IERC20(t).balanceOf(address(lp)), tk2);
        assertGe(usdc.balanceOf(address(lp)), lp.totalPoolUsdc() + lp.accruedFees() + lp.totalCurveUsdc());
    }

    function test_Pool_CurveStateStaysGraduatedAndEmpty() public {
        vm.prank(alice);
        lp.poolBuy(t, 100e6, 0, MAX);
        MemeLaunchpad.Curve memory c = lp.curveOf(t);
        assertTrue(c.graduated);
        assertEq(c.usdcReserve, 0);
        assertEq(c.tokenReserve, 0);
    }

    function test_Pool_IsolatedPerToken() public {
        address g2 = _newToken(carol, 0);
        _graduate(g2, alice);
        (uint256 u0, uint256 t0) = _pool();
        vm.prank(bob);
        lp.poolBuy(g2, 100e6, 0, MAX);
        (uint256 u1, uint256 t1) = _pool();
        assertEq(u1, u0);
        assertEq(t1, t0);
    }
}
