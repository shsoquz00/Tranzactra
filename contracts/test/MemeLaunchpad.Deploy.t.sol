// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {LaunchpadTestBase} from "./MemeLaunchpad.Base.t.sol";
import {MemeLaunchpad} from "../MemeLaunchpad.sol";
import {MemeToken} from "../MemeToken.sol";

contract LaunchpadDeployTest is LaunchpadTestBase {
    function _deploy(MemeLaunchpad.Parameters memory p) internal returns (MemeLaunchpad) {
        return new MemeLaunchpad(address(usdc), owner, feeRecipient, p);
    }

    function _expectParam(bytes32 name, uint256 value) internal {
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.InvalidParameter.selector, name, value));
    }

    function test_Constructor_StoresConfiguration() public view {
        assertEq(address(lp.usdc()), address(usdc));
        assertEq(lp.owner(), owner);
        assertEq(lp.pendingOwner(), address(0));
        assertEq(lp.feeRecipient(), feeRecipient);
        assertEq(lp.createFee(), CREATE_FEE);
        assertEq(lp.tradeFeeBps(), TRADE_BPS);
        assertEq(lp.graduationFeeBps(), GRAD_BPS);
        assertEq(lp.poolFeeBps(), POOL_BPS);
        assertEq(lp.virtualUsdc(), V_USDC);
        assertEq(lp.virtualTokens(), V_TOK);
        assertEq(lp.curveTokens(), CURVE);
        assertEq(lp.createCooldown(), COOLDOWN);
        assertEq(lp.earlyWindow(), WINDOW);
        assertEq(lp.earlyCapBps(), CAP_BPS);
        assertFalse(lp.launchesPaused());
        assertEq(lp.accruedFees(), 0);
        assertEq(lp.totalCurveUsdc(), 0);
        assertEq(lp.totalPoolUsdc(), 0);
        assertEq(lp.allTokensLength(), 0);
    }

    function test_Constants() public view {
        assertEq(lp.TOTAL_SUPPLY(), TOTAL);
        assertEq(lp.BPS(), 10_000);
        assertEq(lp.MAX_TRADE_FEE_BPS(), 300);
        assertEq(lp.MAX_GRADUATION_FEE_BPS(), 500);
    }

    function test_Constructor_BoundaryValuesAccepted() public {
        MemeLaunchpad.Parameters memory p = defaultParams();
        p.tradeFeeBps = 300;
        p.graduationFeeBps = 500;
        p.poolFeeBps = 9_999;
        p.earlyCapBps = 10_000;
        p.virtualTokens = p.curveTokens + 1;
        p.createFee = 0;
        MemeLaunchpad m = _deploy(p);
        assertEq(m.tradeFeeBps(), 300);
        assertEq(m.graduationFeeBps(), 500);
        assertEq(m.poolFeeBps(), 9_999);
    }

    function test_Constructor_RevertsZeroUsdc() public {
        MemeLaunchpad.Parameters memory p = defaultParams();
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.InvalidAddress.selector, bytes32("usdc"), address(0)));
        new MemeLaunchpad(address(0), owner, feeRecipient, p);
    }

    function test_Constructor_RevertsUsdcWithoutCode() public {
        MemeLaunchpad.Parameters memory p = defaultParams();
        address eoa = makeAddr("eoa");
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.InvalidAddress.selector, bytes32("usdc"), eoa));
        new MemeLaunchpad(eoa, owner, feeRecipient, p);
    }

    function test_Constructor_RevertsZeroFeeRecipient() public {
        MemeLaunchpad.Parameters memory p = defaultParams();
        vm.expectRevert(
            abi.encodeWithSelector(MemeLaunchpad.InvalidAddress.selector, bytes32("feeRecipient"), address(0))
        );
        new MemeLaunchpad(address(usdc), owner, address(0), p);
    }

    function test_Constructor_RevertsFeeRecipientIsSelf() public {
        MemeLaunchpad.Parameters memory p = defaultParams();
        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)));
        vm.expectRevert(
            abi.encodeWithSelector(MemeLaunchpad.InvalidAddress.selector, bytes32("feeRecipient"), predicted)
        );
        new MemeLaunchpad(address(usdc), owner, predicted, p);
    }

    function test_Constructor_RevertsZeroOwner() public {
        MemeLaunchpad.Parameters memory p = defaultParams();
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableInvalidOwner.selector, address(0)));
        new MemeLaunchpad(address(usdc), address(0), feeRecipient, p);
    }

    function test_Constructor_RevertsWrongDecimals() public {
        // A MemeToken is an 18-decimal ERC-20; this test contract is its permitted "launchpad".
        MemeToken eighteen = new MemeToken("X", "X", "", HASH, address(this));
        MemeLaunchpad.Parameters memory p = defaultParams();
        vm.expectRevert(abi.encodeWithSelector(MemeLaunchpad.WrongQuoteDecimals.selector, uint8(18), uint8(6)));
        new MemeLaunchpad(address(eighteen), owner, feeRecipient, p);
    }

    function test_Constructor_RevertsTradeFeeTooHigh() public {
        MemeLaunchpad.Parameters memory p = defaultParams();
        p.tradeFeeBps = 301;
        _expectParam("tradeFeeBps", 301);
        _deploy(p);
    }

    function test_Constructor_RevertsGraduationFeeTooHigh() public {
        MemeLaunchpad.Parameters memory p = defaultParams();
        p.graduationFeeBps = 501;
        _expectParam("graduationFeeBps", 501);
        _deploy(p);
    }

    function test_Constructor_RevertsPoolFeeAtOrAboveBps() public {
        MemeLaunchpad.Parameters memory p = defaultParams();
        p.poolFeeBps = 10_000;
        _expectParam("poolFeeBps", 10_000);
        _deploy(p);
    }

    function test_Constructor_RevertsZeroVirtualUsdc() public {
        MemeLaunchpad.Parameters memory p = defaultParams();
        p.virtualUsdc = 0;
        _expectParam("virtualUsdc", 0);
        _deploy(p);
    }

    function test_Constructor_RevertsZeroCurveTokens() public {
        MemeLaunchpad.Parameters memory p = defaultParams();
        p.curveTokens = 0;
        _expectParam("curveTokens", 0);
        _deploy(p);
    }

    function test_Constructor_RevertsCurveTokensAtTotalSupply() public {
        MemeLaunchpad.Parameters memory p = defaultParams();
        p.curveTokens = TOTAL;
        _expectParam("curveTokens", TOTAL);
        _deploy(p);
    }

    function test_Constructor_RevertsVirtualTokensNotAboveCurve() public {
        MemeLaunchpad.Parameters memory p = defaultParams();
        p.virtualTokens = p.curveTokens;
        _expectParam("virtualTokens", CURVE);
        _deploy(p);
    }

    function test_Constructor_RevertsZeroEarlyCap() public {
        MemeLaunchpad.Parameters memory p = defaultParams();
        p.earlyCapBps = 0;
        _expectParam("earlyCapBps", 0);
        _deploy(p);
    }

    function test_Constructor_RevertsEarlyCapAboveBps() public {
        MemeLaunchpad.Parameters memory p = defaultParams();
        p.earlyCapBps = 10_001;
        _expectParam("earlyCapBps", 10_001);
        _deploy(p);
    }

    function test_Constructor_RevertsEarlyCapRoundingToZeroTokens() public {
        MemeLaunchpad.Parameters memory p = defaultParams();
        p.curveTokens = 1;
        p.virtualTokens = 2;
        p.earlyCapBps = 1;
        _expectParam("earlyCapBps", 1);
        _deploy(p);
    }
}
