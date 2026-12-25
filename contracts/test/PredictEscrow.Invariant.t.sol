// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {PredictEscrow} from "../PredictEscrow.sol";
import {MockERC20} from "../test-helpers/MockERC20.sol";

/// @dev Drives predict / lock / settle / stale / claim / fee withdrawal on lane 0 with bounded inputs.
contract PredictHandler is Test {
    PredictEscrow public esc;
    MockERC20 public usdc;
    address public owner;
    address public operator;
    address public feeSink = address(0xFEE);

    uint8 internal constant LANE = 0;
    uint256 internal constant D = 300;
    uint256 internal constant MIN = 1e6;
    uint256 internal constant MAX = 1_000e6;

    address[] internal _actors;
    uint64[] internal _rounds;
    mapping(uint64 => bool) internal _seen;
    uint256 internal _ptr;

    uint256 public ghostIn;
    uint256 public ghostOut;

    constructor(PredictEscrow esc_, MockERC20 usdc_, address owner_, address operator_) {
        esc = esc_;
        usdc = usdc_;
        owner = owner_;
        operator = operator_;
        for (uint256 i; i < 6; ++i) {
            address a = makeAddr(string.concat("actor", vm.toString(i)));
            _actors.push(a);
            usdc.mint(a, 1_000_000_000e6);
            vm.prank(a);
            usdc.approve(address(esc), type(uint256).max);
        }
        vm.warp(10_000);
    }

    function actorsLength() external view returns (uint256) {
        return _actors.length;
    }

    function actorAt(uint256 i) external view returns (address) {
        return _actors[i];
    }

    function roundsLength() external view returns (uint256) {
        return _rounds.length;
    }

    function roundAt(uint256 i) external view returns (uint64) {
        return _rounds[i];
    }

    function _warpTo(uint256 ts) internal {
        if (ts > block.timestamp) vm.warp(ts);
    }

    function predict(uint256 actorSeed, uint8 sideSeed, uint256 amount) external {
        address a = _actors[actorSeed % _actors.length];
        uint8 side = (sideSeed % 2) + 1;
        amount = bound(amount, MIN, MAX);
        uint64 cur = uint64(block.timestamp / D);
        (, uint64 locksAt,) = esc.roundTimes(LANE, cur);
        if (block.timestamp + esc.lockBuffer() >= locksAt) {
            cur += 1;
            _warpTo(uint256(cur) * D);
        }
        vm.prank(a);
        try esc.predict(LANE, cur, side, amount) {
            ghostIn += amount;
            if (!_seen[cur]) {
                _seen[cur] = true;
                _rounds.push(cur);
            }
        } catch {}
    }

    function advance(uint256 seed) external {
        while (_ptr < _rounds.length) {
            PredictEscrow.Status s = esc.getRound(LANE, _rounds[_ptr]).status;
            if (s == PredictEscrow.Status.Settled || s == PredictEscrow.Status.Refunded) ++_ptr;
            else break;
        }
        if (_ptr >= _rounds.length) return;
        uint64 idx = _rounds[_ptr];
        (, uint64 locksAt, uint64 endsAt) = esc.roundTimes(LANE, idx);
        PredictEscrow.Status st = esc.getRound(LANE, idx).status;
        if (seed % 5 == 4) {
            _warpTo(uint256(endsAt) + esc.staleTimeout() + 1);
            try esc.refundStale(LANE, idx) {} catch {}
        } else if (st == PredictEscrow.Status.Open) {
            _warpTo(locksAt);
            vm.prank(operator);
            try esc.lockRound(LANE, idx, 100) {} catch {}
        } else {
            _warpTo(endsAt);
            uint128 price = seed % 3 == 0 ? 100 : (seed % 3 == 1 ? 150 : 50);
            vm.prank(operator);
            try esc.settleRound(LANE, idx, price) {} catch {}
        }
    }

    function claim(uint256 actorSeed, uint256 roundSeed) external {
        if (_rounds.length == 0) return;
        address a = _actors[actorSeed % _actors.length];
        uint64 idx = _rounds[roundSeed % _rounds.length];
        uint256 before = usdc.balanceOf(a);
        vm.prank(a);
        try esc.claim(LANE, idx) {
            ghostOut += usdc.balanceOf(a) - before;
        } catch {}
    }

    function withdrawFees(uint256 amount) external {
        amount = bound(amount, 0, esc.accruedFees());
        vm.prank(owner);
        try esc.withdrawFees(feeSink, amount) {
            ghostOut += amount;
        } catch {}
    }
}

/// forge-config: default.invariant.runs = 40
/// forge-config: default.invariant.depth = 80
contract PredictEscrowInvariantTest is Test {
    PredictEscrow internal esc;
    MockERC20 internal usdc;
    PredictHandler internal handler;
    address internal owner = makeAddr("owner");
    address internal operator = makeAddr("operator");

    function setUp() public {
        usdc = new MockERC20();
        esc = new PredictEscrow(usdc, owner, operator, 300, 1e6, 1_000e6, 30, 3600);
        handler = new PredictHandler(esc, usdc, owner, operator);
        targetContract(address(handler));
    }

    function _liabilities() internal view returns (uint256 total) {
        uint256 n = handler.roundsLength();
        uint256 m = handler.actorsLength();
        for (uint256 i; i < n; ++i) {
            uint64 idx = handler.roundAt(i);
            PredictEscrow.Round memory r = esc.getRound(0, idx);
            if (r.status == PredictEscrow.Status.Open || r.status == PredictEscrow.Status.Locked) {
                total += uint256(r.poolUp) + r.poolDown;
            } else {
                for (uint256 j; j < m; ++j) {
                    total += esc.claimable(0, idx, handler.actorAt(j));
                }
            }
        }
    }

    /// @dev USDC balance always covers unclaimed liabilities plus accrued (withdrawable) fees.
    function invariant_BalanceCoversLiabilitiesAndFees() public view {
        assertGe(usdc.balanceOf(address(esc)), _liabilities() + esc.accruedFees());
    }

    /// @dev Exact conservation: everything staked is either still in the contract or was paid out.
    function invariant_ConservationOfFunds() public view {
        assertEq(usdc.balanceOf(address(esc)), handler.ghostIn() - handler.ghostOut());
    }

    /// @dev Rounding dust is bounded: at most one base unit per participating position.
    function invariant_DustBounded() public view {
        uint256 excess = usdc.balanceOf(address(esc)) - _liabilities() - esc.accruedFees();
        assertLe(excess, handler.roundsLength() * handler.actorsLength());
    }
}
