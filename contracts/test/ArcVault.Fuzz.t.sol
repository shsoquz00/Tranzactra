// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ArcVaultTestBase} from "./ArcVault.Base.t.sol";
import {ArcVault} from "../ArcVault.sol";

contract ArcVaultFuzzTest is ArcVaultTestBase {
    uint256 internal constant MAX_AMT = 100_000_000e6; // 100M USDC

    function setUp() public override {
        super.setUp();
        usdc.mint(alice, MAX_AMT * 2);
        usdc.mint(bob, MAX_AMT * 2);
    }

    // ---------------------------------------------------------------- reward arithmetic
    function testFuzz_RewardMatchesIndependentModelAndNeverExceedsAnnualRate(uint256 amount, uint256 tierSeed)
        public
    {
        amount = bound(amount, ONE, MAX_AMT);
        uint32 d = _tier(tierSeed);
        uint256 id = _deposit(alice, amount, d);
        uint256 reward = _rewardOf(id);
        assertEq(reward, _model(amount, _baseBps(d), d));
        // floor-rounded: never more than the exact fraction, and at most 1 unit less
        uint256 exactNum = amount * _baseBps(d) * d;
        assertLe(reward * 10_000 * 365, exactNum);
        assertGt((reward + 1) * 10_000 * 365, exactNum);
        // never exceeds a full year of that rate
        assertLe(reward, amount * _baseBps(d) / 10_000);
    }

    function testFuzz_BridgeBonusAddsOnePercentAnnualized(uint256 amount, uint256 fee, uint256 tierSeed) public {
        amount = bound(amount, ONE, MAX_AMT);
        fee = bound(fee, 0, amount - ONE);
        uint32 d = _tier(tierSeed);
        vm.prank(alice);
        uint256 id = vault.claimAndDeposit(_message(alice, amount, fee), "", d);
        uint256 net = amount - fee;
        assertEq(_principalOf(id), net);
        assertEq(_rewardOf(id), _model(net, _baseBps(d) + 100, d));
        // bonus portion alone is floor(net*100*d/(10_000*365)) within rounding of 1 unit
        assertApproxEqAbs(_rewardOf(id) - _model(net, _baseBps(d), d), _model(net, 100, d), 1);
    }

    function testFuzz_RewardIsMonotonicInAmountAndDuration(uint256 a1, uint256 a2) public {
        a1 = bound(a1, ONE, MAX_AMT);
        a2 = bound(a2, a1, MAX_AMT);
        usdc.mint(alice, MAX_AMT * 4);
        assertLe(_rewardOf(_deposit(alice, a1, 30)), _rewardOf(_deposit(bob, a2, 30)));
        assertLe(_rewardOf(_deposit(alice, a1, 7)), _rewardOf(_deposit(alice, a1, 30)));
        assertLe(_rewardOf(_deposit(alice, a1, 30)), _rewardOf(_deposit(alice, a1, 90)));
    }

    function testFuzz_ApyBpsRejectsUnsupportedDurations(uint32 d, bool bridge) public {
        vm.assume(d != 7 && d != 30 && d != 90);
        vm.expectRevert(ArcVault.InvalidLockDuration.selector);
        vault.apyBps(d, bridge);
    }

    // ---------------------------------------------------------------- reward pool shortfall
    function testFuzz_MatureWithdrawPaysMinOfRewardAndPool(uint256 amount, uint256 funding, uint256 tierSeed) public {
        amount = bound(amount, ONE, MAX_AMT);
        uint32 d = _tier(tierSeed);
        uint256 id = _deposit(alice, amount, d);
        uint256 reward = _rewardOf(id);
        funding = bound(funding, 0, reward * 2 + 10);
        if (funding > 0) _fund(funding);
        skip(uint256(d) * 1 days);
        uint256 b = usdc.balanceOf(alice);
        uint256 expectedReward = funding < reward ? funding : reward;
        vm.expectEmit(true, true, false, true, address(vault));
        emit ArcVault.Withdrawn(id, alice, amount, expectedReward, false);
        vm.prank(alice);
        vault.withdraw(id);
        assertEq(usdc.balanceOf(alice) - b, amount + expectedReward);
        assertEq(vault.rewardPool(), funding - expectedReward);
    }

    function testFuzz_ShortfallNeverTouchesOtherDepositorsPrincipal(uint256 aAmt, uint256 bAmt, uint256 funding)
        public
    {
        aAmt = bound(aAmt, ONE, MAX_AMT);
        bAmt = bound(bAmt, ONE, MAX_AMT);
        uint256 a = _deposit(alice, aAmt, 7);
        uint256 bId = _deposit(bob, bAmt, 90);
        funding = bound(funding, 0, _rewardOf(a) * 2);
        if (funding > 0) _fund(funding);
        skip(7 days);
        vm.prank(alice);
        vault.withdraw(a);
        // bob's principal is fully backed regardless of pool state
        assertGe(usdc.balanceOf(address(vault)), vault.totalPrincipal());
        assertEq(vault.totalPrincipal(), bAmt);
        skip(83 days);
        uint256 bb = usdc.balanceOf(bob);
        vm.prank(bob);
        vault.withdraw(bId);
        assertGe(usdc.balanceOf(bob) - bb, bAmt);
    }

    function testFuzz_TwoMatureWithdrawalsShareOnePoolWithoutOverpaying(uint256 aAmt, uint256 bAmt, uint256 funding)
        public
    {
        aAmt = bound(aAmt, ONE, MAX_AMT);
        bAmt = bound(bAmt, ONE, MAX_AMT);
        uint256 a = _deposit(alice, aAmt, 30);
        uint256 b = _deposit(bob, bAmt, 30);
        funding = bound(funding, 0, MAX_AMT);
        if (funding > 0) _fund(funding);
        skip(30 days);
        uint256 balA = usdc.balanceOf(alice);
        uint256 balB = usdc.balanceOf(bob);
        vm.prank(alice);
        vault.withdraw(a);
        vm.prank(bob);
        vault.withdraw(b);
        uint256 paidRewards = (usdc.balanceOf(alice) - balA - aAmt) + (usdc.balanceOf(bob) - balB - bAmt);
        assertLe(paidRewards, funding);
        assertEq(paidRewards + vault.rewardPool(), funding);
        assertEq(vault.totalPrincipal(), 0);
    }

    // ---------------------------------------------------------------- early unlock penalty & timing
    function testFuzz_EarlyWithdrawPenaltyFivePercentFloor(uint256 amount, uint256 tierSeed, uint256 funding) public {
        amount = bound(amount, ONE, MAX_AMT);
        funding = bound(funding, 0, MAX_AMT);
        uint32 d = _tier(tierSeed);
        uint256 id = _deposit(alice, amount, d);
        if (funding > 0) _fund(funding);
        vm.prank(alice);
        vault.requestEarlyUnlock(id);
        skip(3 days);
        uint256 penalty = amount * 500 / 10_000;
        uint256 b = usdc.balanceOf(alice);
        vm.expectEmit(true, true, false, true, address(vault));
        emit ArcVault.Withdrawn(id, alice, amount - penalty, 0, true);
        vm.prank(alice);
        vault.withdraw(id);
        assertEq(usdc.balanceOf(alice) - b, amount - penalty);
        assertEq(vault.rewardPool(), funding + penalty, "penalty is retained, no reward paid");
        assertLe(penalty * 20, amount);
        assertGt((penalty + 1) * 20, amount);
    }

    function testFuzz_EarlyUnlockDeadlineIsMinOfDelayAndMaturity(uint256 tierSeed, uint256 requestOffset) public {
        uint32 d = _tier(tierSeed);
        uint256 lockSecs = uint256(d) * 1 days;
        requestOffset = bound(requestOffset, 0, lockSecs - 1);
        uint256 id = _deposit(alice, 10e6, d);
        vm.warp(START + requestOffset);
        vm.prank(alice);
        vault.requestEarlyUnlock(id);
        uint256 deadline = requestOffset + 3 days > lockSecs ? lockSecs : requestOffset + 3 days;
        (,,,,, uint64 eu,,,) = _pos(id);
        assertEq(eu, START + deadline);
        // one second before the deadline: locked
        vm.warp(START + deadline - 1);
        vm.prank(alice);
        vm.expectRevert(ArcVault.StillLocked.selector);
        vault.withdraw(id);
        // exact deadline: succeeds; early iff before maturity
        vm.warp(START + deadline);
        vm.recordLogs();
        vm.prank(alice);
        vault.withdraw(id);
        (,,,,,,,, bool w) = _pos(id);
        assertTrue(w);
    }

    function testFuzz_WithdrawBeforeMaturityWithoutRequestAlwaysReverts(uint256 tierSeed, uint256 t) public {
        uint32 d = _tier(tierSeed);
        uint256 id = _deposit(alice, 10e6, d);
        t = bound(t, 0, uint256(d) * 1 days - 1);
        vm.warp(START + t);
        vm.prank(alice);
        vm.expectRevert(ArcVault.StillLocked.selector);
        vault.withdraw(id);
    }

    // ---------------------------------------------------------------- claim parsing
    function testFuzz_ClaimToWalletNetEqualsAmountMinusFee(uint256 amount, uint256 fee) public {
        amount = bound(amount, 0, type(uint128).max);
        fee = bound(fee, 0, amount);
        uint256 b = usdc.balanceOf(alice);
        vm.prank(alice);
        uint256 net = vault.claimToWallet(_message(alice, amount, fee), "");
        assertEq(net, amount - fee);
        assertEq(usdc.balanceOf(alice) - b, amount - fee);
    }

    function testFuzz_ClaimRejectsAnyForeignOrDirtyRecipient(bytes32 raw, uint256 amount) public {
        vm.assume(raw != bytes32(uint256(uint160(alice))));
        amount = bound(amount, 0, 1e18);
        vm.prank(alice);
        vm.expectRevert(ArcVault.NotMintRecipient.selector);
        vault.claimToWallet(_messageRaw(raw, amount, 0), "");
    }

    function testFuzz_ClaimRejectsFeeAboveAmount(uint256 amount, uint256 extra) public {
        amount = bound(amount, 0, type(uint128).max);
        extra = bound(extra, 1, type(uint128).max);
        vm.prank(alice);
        vm.expectRevert(ArcVault.InvalidBridgeFee.selector);
        vault.claimToWallet(_message(alice, amount, amount + extra), "");
    }

    function testFuzz_ClaimRejectsShortMessages(uint256 len) public {
        len = bound(len, 0, 375);
        vm.prank(alice);
        vm.expectRevert(ArcVault.MalformedMessage.selector);
        vault.claimToWallet(new bytes(len), "");
    }
}
