// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MemeLaunchpad} from "../MemeLaunchpad.sol";
import {MemeToken} from "../MemeToken.sol";
import {MockERC20} from "../test-helpers/MockERC20.sol";

/// @dev Shared fixtures, constants and an independent (plain-arithmetic, no mulDiv) reference model.
abstract contract LaunchpadTestBase is Test {
    uint256 internal constant T0 = 1_700_000_000;
    uint256 internal constant TOTAL = 1_000_000_000e18;
    uint256 internal constant CREATE_FEE = 1e6;
    uint256 internal constant TRADE_BPS = 100;
    uint256 internal constant GRAD_BPS = 200;
    uint256 internal constant POOL_BPS = 30;
    uint256 internal constant V_USDC = 170e6;
    uint256 internal constant V_TOK = 1_073_000_000e18;
    uint256 internal constant CURVE = 800_000_000e18;
    uint256 internal constant COOLDOWN = 30;
    uint256 internal constant WINDOW = 60;
    uint256 internal constant CAP_BPS = 200;
    uint256 internal constant EARLY_CAP = 16_000_000e18; // CURVE * 2%
    uint256 internal constant FUND = 1e15;
    uint256 internal constant MAX = type(uint256).max;
    bytes32 internal constant HASH = keccak256("meta");

    MockERC20 internal usdc;
    MemeLaunchpad internal lp;

    address internal owner = makeAddr("owner");
    address internal feeRecipient = makeAddr("feeRecipient");
    address internal creator = makeAddr("creator");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");

    function defaultParams() internal pure returns (MemeLaunchpad.Parameters memory p) {
        p = MemeLaunchpad.Parameters({
            createFee: CREATE_FEE,
            tradeFeeBps: TRADE_BPS,
            graduationFeeBps: GRAD_BPS,
            poolFeeBps: POOL_BPS,
            virtualUsdc: V_USDC,
            virtualTokens: V_TOK,
            curveTokens: CURVE,
            createCooldown: COOLDOWN,
            earlyWindow: WINDOW,
            earlyCapBps: CAP_BPS
        });
    }

    function setUp() public virtual {
        vm.warp(T0);
        usdc = new MockERC20();
        lp = new MemeLaunchpad(address(usdc), owner, feeRecipient, defaultParams());
        address[4] memory users = [creator, alice, bob, carol];
        for (uint256 i = 0; i < users.length; i++) {
            usdc.mint(users[i], FUND);
            vm.prank(users[i]);
            usdc.approve(address(lp), MAX);
        }
    }

    // ---------------------------------------------------------------- actions

    function _newToken(address who, uint256 initialBuy) internal returns (address t) {
        vm.prank(who);
        t = lp.createToken("Meme Coin", "MEME", "ipfs://meme", HASH, initialBuy);
    }

    function _approveTok(address who, address t) internal {
        vm.prank(who);
        IERC20(t).approve(address(lp), MAX);
    }

    /// @dev Buys and leaves `who` with a max token approval so they can sell afterwards.
    function _buyAs(address who, address t, uint256 maxIn) internal returns (uint256 used, uint256 out) {
        vm.prank(who);
        (used, out) = lp.buy(t, maxIn, 0, MAX);
        _approveTok(who, t);
    }

    function _sellAs(address who, address t, uint256 amount) internal returns (uint256 got) {
        vm.prank(who);
        got = lp.sell(t, amount, 0, MAX);
    }

    /// @dev Moves past the early window and empties the curve with an oversized buy.
    function _graduate(address t, address who) internal returns (uint256 used, uint256 out) {
        skip(WINDOW);
        (used, out) = _buyAs(who, t, 1e12);
        assertTrue(lp.curveOf(t).graduated, "not graduated");
    }

    function _str(uint256 n) internal pure returns (string memory) {
        bytes memory b = new bytes(n);
        for (uint256 i = 0; i < n; i++) b[i] = "a";
        return string(b);
    }

    // ------------------------------------------------------- reference model

    function _ceil(uint256 a, uint256 b) internal pure returns (uint256) {
        return (a + b - 1) / b;
    }

    function _xy(address t) internal view returns (uint256 x, uint256 y) {
        MemeLaunchpad.Curve memory c = lp.curveOf(t);
        x = V_USDC + c.usdcReserve;
        y = V_TOK - (CURVE - c.tokenReserve);
    }

    function refBuy(uint256 x, uint256 y, uint256 reserve, uint256 maxIn, uint256 feeBps)
        internal
        pure
        returns (uint256 used, uint256 out, uint256 fee, bool grad)
    {
        used = maxIn;
        fee = maxIn * feeBps / 10_000;
        uint256 net = maxIn - fee;
        out = y * net / (x + net);
        if (out >= reserve) {
            out = reserve;
            uint256 needed = _ceil(x * out, y - out);
            used = _ceil(needed * 10_000, 10_000 - feeBps);
            fee = used * feeBps / 10_000;
            grad = true;
        }
    }

    function refBuyNow(address t, uint256 maxIn)
        internal
        view
        returns (uint256 used, uint256 out, uint256 fee, bool grad)
    {
        (uint256 x, uint256 y) = _xy(t);
        return refBuy(x, y, lp.curveOf(t).tokenReserve, maxIn, lp.tradeFeeBps());
    }

    function refSellNow(address t, uint256 tokensIn) internal view returns (uint256 net, uint256 fee, uint256 gross) {
        (uint256 x, uint256 y) = _xy(t);
        gross = x * tokensIn / (y + tokensIn);
        fee = gross * lp.tradeFeeBps() / 10_000;
        net = gross - fee;
    }

    /// @dev Uniswap-V2 style output with the fee on the input side.
    function refPool(uint256 amountIn, uint256 rIn, uint256 rOut) internal pure returns (uint256) {
        uint256 withFee = amountIn * (10_000 - POOL_BPS);
        return withFee * rOut / (rIn * 10_000 + withFee);
    }
}
