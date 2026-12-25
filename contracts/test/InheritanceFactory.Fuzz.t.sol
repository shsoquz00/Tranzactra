// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {InheritanceTestBase} from "./InheritanceFactory.Base.t.sol";
import {InheritanceWallet} from "../InheritanceFactory.sol";
import {ArcVault} from "../ArcVault.sol";

contract InheritanceFuzzTest is InheritanceTestBase {
    uint256 internal constant MAX_AMT = 100_000_000e6;

    function setUp() public override {
        super.setUp();
        usdc.mint(alice, MAX_AMT * 2);
    }

    function testFuzz_SweepBoundaryIsExactlyUnlockPlusSixtyDays(uint256 amount, uint256 tierSeed, uint256 lateness)
        public
    {
        amount = bound(amount, ONE, MAX_AMT);
        uint32 d = _tier(tierSeed);
        uint256 id = _wDeposit(amount, d, heir);
        uint256 unlock = START + uint256(d) * 1 days;
        uint256 eligible = unlock + GRACE;
        assertEq(wallet.sweepEligibleAt(id), eligible);

        vm.warp(eligible - 1);
        vm.prank(heir);
        vm.expectRevert(abi.encodeWithSelector(InheritanceWallet.GracePeriodActive.selector, eligible));
        wallet.sweep(id);

        lateness = bound(lateness, 0, 5 * 365 days);
        vm.warp(eligible + lateness);
        vm.prank(heir);
        wallet.sweep(id);
        assertTrue(wallet.collected(id));
    }

    function testFuzz_SweepPaysPrincipalPlusMinOfRewardAndPool(uint256 amount, uint256 tierSeed, uint256 funding)
        public
    {
        amount = bound(amount, ONE, MAX_AMT);
        uint32 d = _tier(tierSeed);
        uint256 id = _wDeposit(amount, d, heir);
        uint256 reward = _rewardOf(id);
        funding = bound(funding, 0, reward * 2 + 5);
        if (funding > 0) _fund(funding);
        vm.warp(START + uint256(d) * 1 days + GRACE);
        uint256 expectedReward = funding < reward ? funding : reward;
        uint256 b = usdc.balanceOf(heir);
        vm.expectEmit(true, true, false, true, address(wallet));
        emit InheritanceWallet.Collected(id, heir, amount + expectedReward, true);
        vm.prank(heir);
        wallet.sweep(id);
        assertEq(usdc.balanceOf(heir) - b, amount + expectedReward);
        assertEq(usdc.balanceOf(address(wallet)), 0);
        assertEq(vault.totalPrincipal(), 0);
    }

    function testFuzz_OwnerWithdrawMatchesVaultPayoutAtAnyTimeAfterMaturity(
        uint256 amount,
        uint256 tierSeed,
        uint256 after_,
        uint256 funding
    ) public {
        amount = bound(amount, ONE, MAX_AMT);
        uint32 d = _tier(tierSeed);
        uint256 id = _wDeposit(amount, d, heir);
        uint256 reward = _rewardOf(id);
        funding = bound(funding, 0, reward * 2);
        if (funding > 0) _fund(funding);
        after_ = bound(after_, 0, 3 * 365 days);
        vm.warp(START + uint256(d) * 1 days + after_);
        uint256 b = usdc.balanceOf(alice);
        vm.prank(alice);
        wallet.withdraw(id);
        uint256 expectedReward = funding < reward ? funding : reward;
        assertEq(usdc.balanceOf(alice) - b, amount + expectedReward);
        assertEq(wallet.nomineeOf(id), address(0));
    }

    function testFuzz_OwnerEarlyWithdrawForwardsExactPenaltyAdjustedAmount(uint256 amount, uint256 tierSeed) public {
        amount = bound(amount, ONE, MAX_AMT);
        uint32 d = _tier(tierSeed);
        uint256 id = _wDeposit(amount, d, heir);
        vm.startPrank(alice);
        wallet.requestEarlyUnlock(id);
        skip(3 days);
        uint256 b = usdc.balanceOf(alice);
        wallet.withdraw(id);
        vm.stopPrank();
        assertEq(usdc.balanceOf(alice) - b, amount - amount * 500 / 10_000);
        assertEq(usdc.balanceOf(address(wallet)), 0);
    }

    function testFuzz_NonNomineeNeverSweeps(address caller, uint256 lateness) public {
        uint256 id = _wDeposit(10e6, 7, heir);
        vm.assume(caller != heir);
        vm.warp(START + 7 days + GRACE + bound(lateness, 0, 365 days));
        vm.prank(caller);
        vm.expectRevert(InheritanceWallet.NotNominee.selector);
        wallet.sweep(id);
    }

    function testFuzz_NonOwnerNeverCallsOwnerFunctions(address caller) public {
        vm.assume(caller != alice);
        uint256 id = _wDeposit(10e6, 7, heir);
        vm.startPrank(caller);
        vm.expectRevert(InheritanceWallet.NotOwner.selector);
        wallet.deposit(10e6, 7, heir);
        vm.expectRevert(InheritanceWallet.NotOwner.selector);
        wallet.setNominee(id, heir2);
        vm.expectRevert(InheritanceWallet.NotOwner.selector);
        wallet.requestEarlyUnlock(id);
        vm.expectRevert(InheritanceWallet.NotOwner.selector);
        wallet.withdraw(id);
        vm.stopPrank();
    }

    function testFuzz_SetNomineeAcceptsAnyAddressExceptOwnerWalletVault(address nominee) public {
        uint256 id = _wDeposit(10e6, 7, heir);
        vm.prank(alice);
        if (nominee == alice) vm.expectRevert(InheritanceWallet.NomineeIsOwner.selector);
        else if (nominee == address(wallet)) vm.expectRevert(InheritanceWallet.NomineeIsWallet.selector);
        else if (nominee == address(vault)) vm.expectRevert(InheritanceWallet.NomineeIsVault.selector);
        wallet.setNominee(id, nominee);
        if (nominee != alice && nominee != address(wallet) && nominee != address(vault)) {
            assertEq(wallet.nomineeOf(id), nominee);
        } else {
            assertEq(wallet.nomineeOf(id), heir);
        }
    }
}
