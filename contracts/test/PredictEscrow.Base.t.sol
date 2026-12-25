// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {PredictEscrow} from "../PredictEscrow.sol";
import {MockERC20} from "../test-helpers/MockERC20.sol";

/// @dev Shared fixture. Lane 0 (D=300), epoch IDX=10: opensAt 3000, locksAt 3300, endsAt 3600.
abstract contract PredictEscrowTestBase is Test {
    PredictEscrow internal esc;
    MockERC20 internal usdc;

    address internal owner = makeAddr("owner");
    address internal operator = makeAddr("operator");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");
    address internal dave = makeAddr("dave");
    address internal feeTo = makeAddr("feeTo");
    address internal stranger = makeAddr("stranger");

    uint16 internal constant FEE = 300;
    uint256 internal constant MIN = 1e6;
    uint256 internal constant MAX = 1_000e6;
    uint32 internal constant BUF = 30;
    uint32 internal constant STALE = 3600;

    uint8 internal constant LANE = 0;
    uint64 internal constant IDX = 10;
    uint256 internal constant OPENS = 3000;
    uint256 internal constant LOCKS = 3300;
    uint256 internal constant ENDS = 3600;

    uint8 internal constant UP = 1;
    uint8 internal constant DOWN = 2;

    function setUp() public virtual {
        usdc = new MockERC20();
        esc = new PredictEscrow(usdc, owner, operator, FEE, MIN, MAX, BUF, STALE);
        address[4] memory users = [alice, bob, carol, dave];
        for (uint256 i; i < users.length; ++i) {
            usdc.mint(users[i], 1_000_000e6);
            vm.prank(users[i]);
            usdc.approve(address(esc), type(uint256).max);
        }
        vm.warp(OPENS);
    }

    function _predict(address who, uint8 side, uint256 amt) internal {
        vm.prank(who);
        esc.predict(LANE, IDX, side, amt);
    }

    function _lock(uint128 price) internal {
        vm.warp(LOCKS);
        vm.prank(operator);
        esc.lockRound(LANE, IDX, price);
    }

    function _settle(uint128 price) internal {
        vm.warp(ENDS);
        vm.prank(operator);
        esc.settleRound(LANE, IDX, price);
    }

    function _claim(address who) internal {
        vm.prank(who);
        esc.claim(LANE, IDX);
    }

    /// @dev alice 100 UP, carol 50 UP, bob 200 DOWN (USDC units), all at opensAt.
    function _standardRound() internal {
        _predict(alice, UP, 100e6);
        _predict(carol, UP, 50e6);
        _predict(bob, DOWN, 200e6);
    }

    function _round() internal view returns (PredictEscrow.Round memory) {
        return esc.getRound(LANE, IDX);
    }

    function _pos(address who) internal view returns (PredictEscrow.Position memory) {
        return esc.getPosition(LANE, IDX, who);
    }

    function _bal(address who) internal view returns (uint256) {
        return usdc.balanceOf(who);
    }
}
