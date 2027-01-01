// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test, console2} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {LaunchpadTestBase} from "./MemeLaunchpad.Base.t.sol";
import {MemeLaunchpad} from "../MemeLaunchpad.sol";
import {MockERC20} from "../test-helpers/MockERC20.sol";

/// @dev Bounded action surface for the invariant fuzzer. Reverting calls are swallowed so the
/// sequence continues; only successful state transitions are exercised by the invariants.
contract LaunchpadHandler is Test {
    uint256 internal constant MAX = type(uint256).max;
    uint256 public constant ACTOR_FUND = 1e15;
    uint256 public constant MAX_TOKENS = 10;

    MemeLaunchpad public lp;
    MockERC20 public usdc;
    address[] internal _actors;
    address[] internal _tokens;

    uint256 public ghostWithdrawn;
    bool public kDecreased;
    uint256 public ghostGraduations;
    uint256 public ghostBuys;
    uint256 public ghostSells;
    uint256 public ghostPoolSwaps;

    constructor(MemeLaunchpad lp_, MockERC20 usdc_) {
        lp = lp_;
        usdc = usdc_;
        for (uint256 i = 0; i < 3; i++) {
            address a = makeAddr(string.concat("actor", vm.toString(i)));
            _actors.push(a);
            usdc.mint(a, ACTOR_FUND);
            vm.prank(a);
            usdc.approve(address(lp), MAX);
        }
    }

    function actors() external view returns (address[] memory) {
        return _actors;
    }

    function tokens() external view returns (address[] memory) {
        return _tokens;
    }

    function _actor(uint256 seed) internal view returns (address) {
        return _actors[seed % _actors.length];
    }

    function _token(uint256 seed) internal view returns (address) {
        return _tokens[seed % _tokens.length];
    }

    function warp(uint256 dt) external {
        skip(bound(dt, 0, 90));
    }

    function create(uint256 actorSeed, uint256 buyRaw) external {
        if (_tokens.length >= MAX_TOKENS) return;
        address a = _actor(actorSeed);
        uint256 initialBuy = bound(buyRaw, 0, 3e6);
        vm.prank(a);
        try lp.createToken("T", "T", "", keccak256(abi.encode(_tokens.length + 1)), initialBuy) returns (address t) {
            _tokens.push(t);
            for (uint256 i = 0; i < _actors.length; i++) {
                vm.prank(_actors[i]);
                IERC20(t).approve(address(lp), MAX);
            }
        } catch {}
    }

    function buy(uint256 actorSeed, uint256 tokenSeed, uint256 amount) external {
        if (_tokens.length == 0) return;
        amount = bound(amount, 1, 200e6);
        vm.prank(_actor(actorSeed));
        try lp.buy(_token(tokenSeed), amount, 0, MAX) returns (uint256, uint256) {
            ghostBuys++;
        } catch {}
    }

    /// @dev A large buy intended to walk the curve to graduation once the early window has passed.
    function buyToGraduation(uint256 actorSeed, uint256 tokenSeed) external {
        if (_tokens.length == 0 || actorSeed % 8 != 0) return; // keep graduation comparatively rare
        address t = _token(tokenSeed);
        vm.prank(_actor(actorSeed));
        try lp.buy(t, 1e12, 0, MAX) returns (uint256, uint256) {
            ghostBuys++;
            if (lp.curveOf(t).graduated) ghostGraduations++;
        } catch {}
    }

    function sell(uint256 actorSeed, uint256 tokenSeed, uint256 amount) external {
        if (_tokens.length == 0) return;
        address a = _actor(actorSeed);
        address t = _token(tokenSeed);
        uint256 bal = IERC20(t).balanceOf(a);
        if (bal == 0) return;
        amount = bound(amount, 1, bal);
        vm.prank(a);
        try lp.sell(t, amount, 0, MAX) returns (uint256) {
            ghostSells++;
        } catch {}
    }

    function poolBuy(uint256 actorSeed, uint256 tokenSeed, uint256 amount) external {
        if (_tokens.length == 0) return;
        address t = _token(tokenSeed);
        amount = bound(amount, 1, 1e10);
        MemeLaunchpad.Pool memory before = lp.poolOf(t);
        vm.prank(_actor(actorSeed));
        try lp.poolBuy(t, amount, 0, MAX) returns (uint256) {
            ghostPoolSwaps++;
            _checkK(t, before);
        } catch {}
    }

    function poolSell(uint256 actorSeed, uint256 tokenSeed, uint256 amount) external {
        if (_tokens.length == 0) return;
        address a = _actor(actorSeed);
        address t = _token(tokenSeed);
        uint256 bal = IERC20(t).balanceOf(a);
        if (bal == 0) return;
        amount = bound(amount, 1, bal);
        MemeLaunchpad.Pool memory before = lp.poolOf(t);
        vm.prank(a);
        try lp.poolSell(t, amount, 0, MAX) returns (uint256) {
            ghostPoolSwaps++;
            _checkK(t, before);
        } catch {}
    }

    function withdrawFees() external {
        uint256 accrued = lp.accruedFees();
        try lp.withdrawFees() {
            ghostWithdrawn += accrued;
        } catch {}
    }

    function _checkK(address t, MemeLaunchpad.Pool memory before) internal {
        MemeLaunchpad.Pool memory after_ = lp.poolOf(t);
        if (after_.usdcReserve * after_.tokenReserve < before.usdcReserve * before.tokenReserve) {
            kDecreased = true;
        }
    }
}

/// forge-config: default.invariant.runs = 100
/// forge-config: default.invariant.depth = 250
contract LaunchpadInvariantTest is LaunchpadTestBase {
    LaunchpadHandler internal h;

    function setUp() public override {
        super.setUp();
        h = new LaunchpadHandler(lp, usdc);
        targetContract(address(h));
    }

    /// @dev Solvency: USDC held covers every curve reserve, every pool reserve and accrued fees.
    function invariant_Solvency() public view {
        uint256 liabilities = lp.totalCurveUsdc() + lp.totalPoolUsdc() + lp.accruedFees();
        assertGe(usdc.balanceOf(address(lp)), liabilities);
    }

    /// @dev Stronger: with no donations, accounting is exact (no USDC is created, lost or stranded).
    function invariant_UsdcBalanceEqualsLiabilitiesExactly() public view {
        assertEq(usdc.balanceOf(address(lp)), lp.totalCurveUsdc() + lp.totalPoolUsdc() + lp.accruedFees());
    }

    /// @dev The cached aggregates equal the sums over all per-token state.
    function invariant_AggregatesEqualPerTokenSums() public view {
        address[] memory ts = h.tokens();
        uint256 curveSum;
        uint256 poolSum;
        for (uint256 i = 0; i < ts.length; i++) {
            curveSum += lp.curveOf(ts[i]).usdcReserve;
            poolSum += lp.poolOf(ts[i]).usdcReserve;
        }
        assertEq(lp.totalCurveUsdc(), curveSum);
        assertEq(lp.totalPoolUsdc(), poolSum);
        assertEq(lp.allTokensLength(), ts.length);
    }

    /// @dev Every token's supply is fixed and held only by the launchpad and the trading actors,
    /// and the launchpad's balance is exactly its curve + pool token reserves.
    function invariant_TokenBalancesReconcileToTotalSupply() public view {
        address[] memory ts = h.tokens();
        address[] memory as_ = h.actors();
        for (uint256 i = 0; i < ts.length; i++) {
            IERC20 tk = IERC20(ts[i]);
            assertEq(tk.totalSupply(), TOTAL);
            uint256 held = tk.balanceOf(address(lp));
            uint256 sum = held;
            for (uint256 j = 0; j < as_.length; j++) {
                sum += tk.balanceOf(as_[j]);
            }
            assertEq(sum, TOTAL, "supply not fully accounted for");
            MemeLaunchpad.Curve memory c = lp.curveOf(ts[i]);
            // Before graduation the launchpad also escrows the pool seed (TOTAL - curveTokens).
            uint256 poolSide = c.graduated ? lp.poolOf(ts[i]).tokenReserve : TOTAL - CURVE;
            assertEq(held, c.tokenReserve + poolSide, "launchpad token balance != reserves");
        }
    }

    /// @dev Per-token state machine: curve phase XOR pool phase, never both.
    function invariant_CurveAndPoolPhasesAreExclusive() public view {
        address[] memory ts = h.tokens();
        for (uint256 i = 0; i < ts.length; i++) {
            MemeLaunchpad.Curve memory c = lp.curveOf(ts[i]);
            MemeLaunchpad.Pool memory p = lp.poolOf(ts[i]);
            if (c.graduated) {
                assertEq(c.usdcReserve, 0);
                assertEq(c.tokenReserve, 0);
                assertGt(p.usdcReserve, 0);
                assertGt(p.tokenReserve, 0);
            } else {
                assertEq(p.usdcReserve, 0);
                assertEq(p.tokenReserve, 0);
                assertGt(c.tokenReserve, 0);
                assertLe(c.tokenReserve, CURVE);
            }
        }
    }

    /// @dev A constant-product pool never loses value on a swap.
    function invariant_PoolProductNeverDecreases() public view {
        assertFalse(h.kDecreased());
    }

    /// @dev Total USDC is conserved between actors, the launchpad and the fee recipient.
    function invariant_UsdcIsConserved() public view {
        address[] memory as_ = h.actors();
        uint256 total = usdc.balanceOf(address(lp)) + usdc.balanceOf(feeRecipient);
        for (uint256 i = 0; i < as_.length; i++) {
            total += usdc.balanceOf(as_[i]);
        }
        assertEq(total, as_.length * h.ACTOR_FUND());
        assertEq(usdc.balanceOf(feeRecipient), h.ghostWithdrawn());
    }

    /// @dev Coverage probe: prints how many successful actions of each kind the fuzzer reached.
    function afterInvariant() public view {
        console2.log("buys", h.ghostBuys());
        console2.log("sells", h.ghostSells());
        console2.log("graduations", h.ghostGraduations());
        console2.log("poolSwaps", h.ghostPoolSwaps());
        console2.log("feesWithdrawn", h.ghostWithdrawn());
    }
}
