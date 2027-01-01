// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {LaunchpadTestBase} from "./MemeLaunchpad.Base.t.sol";
import {MemeLaunchpad} from "../MemeLaunchpad.sol";
import {MemeToken} from "../MemeToken.sol";

contract LaunchpadCreateTest is LaunchpadTestBase {
    function _predictNext() internal view returns (address) {
        return vm.computeCreateAddress(address(lp), vm.getNonce(address(lp)));
    }

    function _expectMeta(uint256 n, uint256 s, uint256 u, bytes32 h) internal {
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.InvalidMetadata.selector, n, s, u, h));
    }

    function _create(string memory n, string memory s, string memory uri, bytes32 h) internal returns (address) {
        vm.prank(creator);
        return lp.createToken(n, s, uri, h, 0);
    }

    // ------------------------------------------------------------- happy path

    function test_CreateToken_RegistersTokenAndCollectsFee() public {
        uint256 before = usdc.balanceOf(creator);
        address t = _newToken(creator, 0);

        assertEq(lp.allTokensLength(), 1);
        assertEq(lp.tokenAt(0), t);
        MemeLaunchpad.Curve memory c = lp.curveOf(t);
        assertEq(c.creator, creator);
        assertEq(c.createdAt, block.timestamp);
        assertEq(c.tokenReserve, CURVE);
        assertEq(c.usdcReserve, 0);
        assertFalse(c.graduated);
        assertEq(lp.lastCreatedAt(creator), block.timestamp);

        assertEq(IERC20(t).balanceOf(address(lp)), TOTAL);
        assertEq(MemeToken(t).name(), "Meme Coin");
        assertEq(MemeToken(t).symbol(), "MEME");
        assertEq(MemeToken(t).metadataURI(), "ipfs://meme");
        assertEq(MemeToken(t).metadataHash(), HASH);

        assertEq(usdc.balanceOf(creator), before - CREATE_FEE);
        assertEq(usdc.balanceOf(address(lp)), CREATE_FEE);
        assertEq(lp.accruedFees(), CREATE_FEE);
        assertEq(lp.totalCurveUsdc(), 0);
    }

    function test_CreateToken_EmitsTokenCreated() public {
        address predicted = _predictNext();
        vm.expectEmit(true, true, false, true, address(lp));
        emit MemeLaunchpad.TokenCreated(predicted, creator, "Meme Coin", "MEME", "ipfs://meme", HASH, block.timestamp);
        address t = _newToken(creator, 0);
        assertEq(t, predicted);
    }

    function test_CreateToken_InitialPriceMatchesVirtualReserves() public {
        address t = _newToken(creator, 0);
        assertEq(lp.priceOf(t), V_USDC * 1e30 / V_TOK);
        assertGt(lp.priceOf(t), 0);
    }

    function test_CreateToken_MultipleTokensAreIndexedInOrder() public {
        address t0 = _newToken(creator, 0);
        address t1 = _newToken(alice, 0);
        address t2 = _newToken(bob, 0);
        assertEq(lp.allTokensLength(), 3);
        assertEq(lp.tokenAt(0), t0);
        assertEq(lp.tokenAt(1), t1);
        assertEq(lp.tokenAt(2), t2);
        assertEq(lp.accruedFees(), 3 * CREATE_FEE);
    }

    function test_TokenAt_RevertsOutOfBounds() public {
        _newToken(creator, 0);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.TokenIndexOutOfBounds.selector, 1, 1));
        lp.tokenAt(1);
    }

    // ------------------------------------------------------------ initial buy

    function test_CreateToken_InitialBuyExecutesAtomically() public {
        uint256 gross = 2e6;
        address predicted = _predictNext();
        // Reference: virtual reserves are untouched at creation.
        (uint256 used, uint256 out, uint256 fee,) = refBuy(V_USDC, V_TOK, CURVE, gross, TRADE_BPS);
        assertEq(used, gross);
        uint256 before = usdc.balanceOf(creator);

        vm.expectEmit(true, true, false, true, address(lp));
        emit MemeLaunchpad.Trade(
            predicted, creator, true, used, out, fee, used - fee, CURVE - out, block.timestamp
        );
        address t = _newToken(creator, gross);

        assertEq(t, predicted);
        assertEq(IERC20(t).balanceOf(creator), out);
        assertEq(IERC20(t).balanceOf(address(lp)), TOTAL - out);
        assertEq(usdc.balanceOf(creator), before - CREATE_FEE - gross);
        assertEq(lp.curveOf(t).usdcReserve, gross - fee);
        assertEq(lp.curveOf(t).tokenReserve, CURVE - out);
        assertEq(lp.accruedFees(), CREATE_FEE + fee);
        assertEq(lp.totalCurveUsdc(), gross - fee);
        assertEq(lp.earlyPurchased(t, creator), out);
        assertEq(usdc.balanceOf(address(lp)), CREATE_FEE + gross);
    }

    function test_CreateToken_InitialBuyCountsAgainstEarlyCap() public {
        // 10 USDC would buy ~59M tokens, far above the 16M early cap.
        (, uint256 out,,) = refBuy(V_USDC, V_TOK, CURVE, 10e6, TRADE_BPS);
        assertGt(out, EARLY_CAP);
        vm.expectRevert(
            abi.encodeWithSelector(
                MemeLaunchpad.EarlyBuyCap.selector, _predictNext(), creator, out, EARLY_CAP
            )
        );
        _newToken(creator, 10e6);
        assertEq(lp.allTokensLength(), 0);
    }

    function test_CreateToken_InitialBuyNeedsAllowanceForFeePlusBuy() public {
        vm.prank(creator);
        usdc.approve(address(lp), CREATE_FEE + 2e6 - 1);
        vm.expectRevert(
            abi.encodeWithSelector(
                IERC20Errors.ERC20InsufficientAllowance.selector, address(lp), 2e6 - 1, 2e6
            )
        );
        _newToken(creator, 2e6);
    }

    // ----------------------------------------------------------- metadata

    function test_CreateToken_RevertsEmptyName() public {
        _expectMeta(0, 4, 11, HASH);
        _create("", "MEME", "ipfs://meme", HASH);
    }

    function test_CreateToken_RevertsLongName() public {
        _expectMeta(33, 4, 0, HASH);
        _create(_str(33), "MEME", "", HASH);
    }

    function test_CreateToken_RevertsEmptySymbol() public {
        _expectMeta(1, 0, 0, HASH);
        _create("A", "", "", HASH);
    }

    function test_CreateToken_RevertsLongSymbol() public {
        _expectMeta(1, 11, 0, HASH);
        _create("A", _str(11), "", HASH);
    }

    function test_CreateToken_RevertsLongUri() public {
        _expectMeta(1, 1, 201, HASH);
        _create("A", "A", _str(201), HASH);
    }

    function test_CreateToken_RevertsZeroHash() public {
        _expectMeta(1, 1, 0, bytes32(0));
        _create("A", "A", "", bytes32(0));
    }

    function test_CreateToken_AcceptsMaximumAndMinimumMetadata() public {
        address a = _create(_str(32), _str(10), _str(200), HASH);
        assertEq(bytes(MemeToken(a).name()).length, 32);
        skip(COOLDOWN);
        address b = _create("A", "A", "", bytes32(uint256(1)));
        assertEq(bytes(MemeToken(b).metadataURI()).length, 0);
        assertEq(lp.allTokensLength(), 2);
    }

    // -------------------------------------------------------------- pause

    function test_CreateToken_RevertsWhenLaunchesPaused() public {
        vm.prank(owner);
        lp.setLaunchesPaused(true);
        vm.expectRevert(MemeLaunchpad.LaunchesPaused.selector);
        _newToken(creator, 0);
    }

    function test_CreateToken_WorksAgainAfterUnpause() public {
        vm.startPrank(owner);
        lp.setLaunchesPaused(true);
        lp.setLaunchesPaused(false);
        vm.stopPrank();
        _newToken(creator, 0);
        assertEq(lp.allTokensLength(), 1);
    }

    // ----------------------------------------------------------- cooldown

    function test_CreateToken_RevertsInsideCooldown() public {
        _newToken(creator, 0);
        skip(COOLDOWN - 1);
        vm.expectRevert(
            abi.encodeWithSelector(MemeLaunchpad.CreationCooldown.selector, creator, T0, COOLDOWN)
        );
        _newToken(creator, 0);
    }

    function test_CreateToken_RevertsInSameBlock() public {
        _newToken(creator, 0);
        vm.expectRevert(
            abi.encodeWithSelector(MemeLaunchpad.CreationCooldown.selector, creator, T0, COOLDOWN)
        );
        _newToken(creator, 0);
    }

    function test_CreateToken_AllowedExactlyAtCooldown() public {
        _newToken(creator, 0);
        skip(COOLDOWN);
        _newToken(creator, 0);
        assertEq(lp.allTokensLength(), 2);
        assertEq(lp.lastCreatedAt(creator), T0 + COOLDOWN);
    }

    function test_CreateToken_CooldownIsPerCreator() public {
        _newToken(creator, 0);
        _newToken(alice, 0);
        assertEq(lp.allTokensLength(), 2);
    }

    function test_CreateToken_FailedCreationDoesNotStartCooldown() public {
        vm.prank(creator);
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.InvalidMetadata.selector, 0, 1, 0, HASH));
        lp.createToken("", "A", "", HASH, 0);
        assertEq(lp.lastCreatedAt(creator), 0);
        _newToken(creator, 0);
    }

    // ---------------------------------------------------------------- fee

    function test_CreateToken_ZeroFeeCollectsNothing() public {
        vm.prank(owner);
        lp.setCreateFee(0);
        uint256 before = usdc.balanceOf(creator);
        _newToken(creator, 0);
        assertEq(usdc.balanceOf(creator), before);
        assertEq(lp.accruedFees(), 0);
        assertEq(usdc.balanceOf(address(lp)), 0);
    }

    function test_CreateToken_UsesUpdatedFee() public {
        vm.prank(owner);
        lp.setCreateFee(5e6);
        uint256 before = usdc.balanceOf(creator);
        _newToken(creator, 0);
        assertEq(usdc.balanceOf(creator), before - 5e6);
        assertEq(lp.accruedFees(), 5e6);
    }

    function test_CreateToken_RevertsWithoutAllowance() public {
        address nobody = makeAddr("nobody");
        vm.prank(nobody);
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientAllowance.selector, address(lp), 0, CREATE_FEE)
        );
        lp.createToken("A", "A", "", HASH, 0);
    }

    function test_CreateToken_RevertsWithoutBalance() public {
        address poor = makeAddr("poor");
        vm.prank(poor);
        usdc.approve(address(lp), MAX);
        vm.prank(poor);
        vm.expectRevert(
            abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, poor, 0, CREATE_FEE)
        );
        lp.createToken("A", "A", "", HASH, 0);
    }
}
