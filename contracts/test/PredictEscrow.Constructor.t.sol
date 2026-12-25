// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {PredictEscrowTestBase} from "./PredictEscrow.Base.t.sol";
import {PredictEscrow} from "../PredictEscrow.sol";

contract PredictEscrowConstructorTest is PredictEscrowTestBase {
    function _deploy(address token, address own, address op, uint16 fee, uint256 mn, uint256 mx)
        internal
        returns (PredictEscrow)
    {
        return new PredictEscrow(IERC20(token), own, op, fee, mn, mx, BUF, STALE);
    }

    function test_Constructor_StoresConfig() public view {
        assertEq(address(esc.usdc()), address(usdc));
        assertEq(esc.owner(), owner);
        assertEq(esc.operator(), operator);
        assertEq(esc.feeBps(), FEE);
        assertEq(esc.minStake(), MIN);
        assertEq(esc.maxStake(), MAX);
        assertEq(esc.lockBuffer(), BUF);
        assertEq(esc.staleTimeout(), STALE);
        assertFalse(esc.paused());
        assertEq(esc.accruedFees(), 0);
    }

    function test_Constructor_RevertsZeroToken() public {
        vm.expectRevert(PredictEscrow.ZeroAddress.selector);
        _deploy(address(0), owner, operator, FEE, MIN, MAX);
    }

    function test_Constructor_RevertsZeroOperator() public {
        vm.expectRevert(PredictEscrow.ZeroAddress.selector);
        _deploy(address(usdc), owner, address(0), FEE, MIN, MAX);
    }

    /// @dev Ownable's own constructor runs first, so a zero owner surfaces OwnableInvalidOwner
    ///      rather than the contract's ZeroAddress (still reverts; see report).
    function test_Constructor_RevertsZeroOwner() public {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableInvalidOwner.selector, address(0)));
        _deploy(address(usdc), address(0), operator, FEE, MIN, MAX);
    }

    function test_Constructor_FeeCapInclusive() public {
        PredictEscrow ok = _deploy(address(usdc), owner, operator, 1000, MIN, MAX);
        assertEq(ok.feeBps(), 1000);
        PredictEscrow zero = _deploy(address(usdc), owner, operator, 0, MIN, MAX);
        assertEq(zero.feeBps(), 0);
        vm.expectRevert(PredictEscrow.InvalidFee.selector);
        _deploy(address(usdc), owner, operator, 1001, MIN, MAX);
    }

    function test_Constructor_RevertsMinZero() public {
        vm.expectRevert(PredictEscrow.InvalidStakeLimits.selector);
        _deploy(address(usdc), owner, operator, FEE, 0, MAX);
    }

    function test_Constructor_RevertsMinAboveMax() public {
        vm.expectRevert(PredictEscrow.InvalidStakeLimits.selector);
        _deploy(address(usdc), owner, operator, FEE, MAX + 1, MAX);
    }

    function test_Constructor_MinEqualsMaxOk() public {
        PredictEscrow e = _deploy(address(usdc), owner, operator, FEE, 5e6, 5e6);
        assertEq(e.minStake(), 5e6);
        assertEq(e.maxStake(), 5e6);
    }

    function test_Constructor_MaxAboveUint128Reverts() public {
        vm.expectRevert(PredictEscrow.InvalidStakeLimits.selector);
        _deploy(address(usdc), owner, operator, FEE, MIN, uint256(type(uint128).max) + 1);
    }

    function test_Constructor_MaxExactlyUint128Ok() public {
        PredictEscrow e = _deploy(address(usdc), owner, operator, FEE, MIN, type(uint128).max);
        assertEq(e.maxStake(), type(uint128).max);
    }

    function test_LaneDurationsAndRoundTimes() public view {
        uint32[6] memory expected = [uint32(300), 600, 900, 300, 600, 900];
        for (uint8 l; l < 6; ++l) {
            assertEq(esc.laneDuration(l), expected[l]);
            (uint64 o, uint64 lk, uint64 en) = esc.roundTimes(l, 7);
            assertEq(o, 7 * uint64(expected[l]));
            assertEq(lk, 8 * uint64(expected[l]));
            assertEq(en, 9 * uint64(expected[l]));
        }
    }

    function test_InvalidLaneReverts() public {
        vm.expectRevert(PredictEscrow.InvalidLane.selector);
        esc.laneDuration(6);
        vm.expectRevert(PredictEscrow.InvalidLane.selector);
        esc.roundTimes(6, 1);
        vm.expectRevert(PredictEscrow.InvalidLane.selector);
        esc.getRound(6, 1);
        vm.expectRevert(PredictEscrow.InvalidLane.selector);
        esc.getPosition(6, 1, alice);
        vm.expectRevert(PredictEscrow.InvalidLane.selector);
        esc.claimable(6, 1, alice);
        vm.expectRevert(PredictEscrow.InvalidLane.selector);
        vm.prank(alice);
        esc.claim(6, 1);
    }

    function test_RoundTimesOverflowReverts() public {
        vm.expectRevert(PredictEscrow.TimestampOverflow.selector);
        esc.roundTimes(0, type(uint64).max);
    }
}
