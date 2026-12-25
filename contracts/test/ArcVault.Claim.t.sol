// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ArcVaultTestBase} from "./ArcVault.Base.t.sol";
import {ArcVault} from "../ArcVault.sol";
import {CctpTransmitterMock} from "../test-helpers/ArcMocks.sol";

contract ArcVaultClaimTest is ArcVaultTestBase {
    bytes internal constant ATT = hex"aabbcc";

    // ---------------------------------------------------------------- claimToWallet
    function test_ClaimToWallet_MintsNetToCallerAndEmits() public {
        bytes memory m = _message(alice, 1000e6, 12e6);
        uint256 b = usdc.balanceOf(alice);
        vm.expectEmit(true, false, false, true, address(vault));
        emit ArcVault.ClaimedToWallet(alice, 988e6);
        vm.prank(alice);
        uint256 net = vault.claimToWallet(m, ATT);
        assertEq(net, 988e6);
        assertEq(usdc.balanceOf(alice) - b, 988e6);
        assertEq(usdc.balanceOf(address(vault)), 0, "vault never custodies");
        assertEq(vault.nextPositionId(), 0);
        assertEq(vault.totalPrincipal(), 0);
    }

    function test_ClaimToWallet_ZeroFee() public {
        vm.prank(alice);
        assertEq(vault.claimToWallet(_message(alice, 5e6, 0), ATT), 5e6);
    }

    function test_ClaimToWallet_FeeEqualsAmountYieldsZeroNet() public {
        vm.prank(alice);
        assertEq(vault.claimToWallet(_message(alice, 5e6, 5e6), ATT), 0);
    }

    function test_ClaimToWallet_RevertsOnWrongRecipient() public {
        bytes memory m = _message(alice, 10e6, 0);
        vm.prank(bob); // front-runner tries to use alice's message
        vm.expectRevert(ArcVault.NotMintRecipient.selector);
        vault.claimToWallet(m, ATT);
        assertEq(usdc.balanceOf(alice), BALANCE);
    }

    function test_ClaimToWallet_RevertsOnNonCanonicalRecipient() public {
        bytes32 dirty = bytes32((uint256(1) << 160) | uint256(uint160(alice)));
        vm.prank(alice);
        vm.expectRevert(ArcVault.NotMintRecipient.selector);
        vault.claimToWallet(_messageRaw(dirty, 10e6, 0), ATT);
        bytes32 high = bytes32(uint256(uint160(alice)) | (uint256(type(uint96).max) << 160));
        vm.prank(alice);
        vm.expectRevert(ArcVault.NotMintRecipient.selector);
        vault.claimToWallet(_messageRaw(high, 10e6, 0), ATT);
    }

    function test_ClaimToWallet_RevertsOnZeroRecipientCaller() public {
        // an all-zero recipient never matches a real caller
        vm.prank(alice);
        vm.expectRevert(ArcVault.NotMintRecipient.selector);
        vault.claimToWallet(_messageRaw(bytes32(0), 10e6, 0), ATT);
    }

    function test_ClaimToWallet_RevertsOnMalformedLength() public {
        bytes memory ok = _message(alice, 10e6, 0);
        assertEq(ok.length, 376);
        bytes memory shortMsg = new bytes(375);
        for (uint256 i; i < 375; ++i) {
            shortMsg[i] = ok[i];
        }
        vm.prank(alice);
        vm.expectRevert(ArcVault.MalformedMessage.selector);
        vault.claimToWallet(shortMsg, ATT);
        vm.prank(alice);
        vm.expectRevert(ArcVault.MalformedMessage.selector);
        vault.claimToWallet("", ATT);
        // exactly 376 passes; longer (hookData) also passes
        vm.prank(alice);
        vault.claimToWallet(ok, ATT);
        bytes memory longer = bytes.concat(_message(alice, 11e6, 0), hex"deadbeef");
        vm.prank(alice);
        assertEq(vault.claimToWallet(longer, ATT), 11e6);
    }

    function test_ClaimToWallet_RevertsOnFeeAboveAmount() public {
        vm.prank(alice);
        vm.expectRevert(ArcVault.InvalidBridgeFee.selector);
        vault.claimToWallet(_message(alice, 10e6, 10e6 + 1), ATT);
    }

    function test_ClaimToWallet_RevertsWhenTransmitterReturnsFalse() public {
        transmitter.setShouldFail(true);
        vm.prank(alice);
        vm.expectRevert(ArcVault.ReceiveFailed.selector);
        vault.claimToWallet(_message(alice, 10e6, 0), ATT);
    }

    function test_ClaimToWallet_ReplayRevertsAtTransmitter() public {
        bytes memory m = _message(alice, 10e6, 0);
        vm.startPrank(alice);
        vault.claimToWallet(m, ATT);
        vm.expectRevert(CctpTransmitterMock.MessageAlreadyUsed.selector);
        vault.claimToWallet(m, ATT);
        vm.stopPrank();
    }

    // ---------------------------------------------------------------- claimAndDeposit
    function test_ClaimAndDeposit_CreatesBridgePosition() public {
        bytes memory m = _message(alice, 1000e6, 10e6); // net 990e6
        vm.expectEmit(true, true, false, true, address(vault));
        emit ArcVault.Deposited(0, alice, 990e6, 30, 600, true, uint64(START + 30 days));
        vm.prank(alice);
        uint256 id = vault.claimAndDeposit(m, ATT, 30);
        (address o, uint128 p, uint128 r,,,, uint32 ld, bool vb,) = _pos(id);
        assertEq(o, alice);
        assertEq(p, 990e6);
        assertEq(r, _model(990e6, 600, 30)); // 5% base + 1% bridge bonus
        assertEq(ld, 30);
        assertTrue(vb);
        assertEq(vault.totalPrincipal(), 990e6);
        assertEq(usdc.balanceOf(address(vault)), 990e6);
        assertEq(usdc.balanceOf(alice), BALANCE, "minted net was pulled into the vault");
        assertEq(vault.getPositionIds(alice)[0], id);
    }

    function test_ClaimAndDeposit_BonusAppliesToEveryTier() public {
        vm.startPrank(alice);
        uint256 a = vault.claimAndDeposit(_message(alice, 1000e6, 0), ATT, 7);
        uint256 b = vault.claimAndDeposit(_message(alice, 1001e6, 0), ATT, 30);
        uint256 c = vault.claimAndDeposit(_message(alice, 1002e6, 0), ATT, 90);
        vm.stopPrank();
        assertEq(_rewardOf(a), _model(1000e6, 300, 7));
        assertEq(_rewardOf(b), _model(1001e6, 600, 30));
        assertEq(_rewardOf(c), _model(1002e6, 900, 90));
    }

    function test_ClaimAndDeposit_BridgeRewardExceedsPlainReward() public {
        uint256 plain = _deposit(alice, 1000e6, 90);
        vm.prank(alice);
        uint256 bridged = vault.claimAndDeposit(_message(alice, 1000e6, 0), ATT, 90);
        assertGt(_rewardOf(bridged), _rewardOf(plain));
    }

    function test_ClaimAndDeposit_RevertsWithoutVaultAllowanceAndRollsBack() public {
        vm.prank(alice);
        usdc.approve(address(vault), 0);
        bytes memory m = _message(alice, 10e6, 0);
        vm.prank(alice);
        vm.expectRevert();
        vault.claimAndDeposit(m, ATT, 7);
        // whole claim rolled back: message not consumed, nothing minted
        assertEq(transmitter.received(), 0);
        assertFalse(transmitter.used(keccak256(m)));
        assertEq(usdc.balanceOf(alice), BALANCE);
        // after approving, the very same message can be claimed
        vm.prank(alice);
        usdc.approve(address(vault), type(uint256).max);
        vm.prank(alice);
        vault.claimAndDeposit(m, ATT, 7);
    }

    function test_ClaimAndDeposit_RevertsOnInvalidLockBeforeAnythingElse() public {
        vm.prank(alice);
        vm.expectRevert(ArcVault.InvalidLockDuration.selector);
        vault.claimAndDeposit(_message(alice, 10e6, 0), ATT, 15);
        assertEq(transmitter.received(), 0);
    }

    function test_ClaimAndDeposit_RevertsOnWrongRecipientMalformedFeeAndFailure() public {
        vm.prank(bob);
        vm.expectRevert(ArcVault.NotMintRecipient.selector);
        vault.claimAndDeposit(_message(alice, 10e6, 0), ATT, 7);
        vm.prank(alice);
        vm.expectRevert(ArcVault.MalformedMessage.selector);
        vault.claimAndDeposit(new bytes(100), ATT, 7);
        vm.prank(alice);
        vm.expectRevert(ArcVault.InvalidBridgeFee.selector);
        vault.claimAndDeposit(_message(alice, 10e6, 11e6), ATT, 7);
        transmitter.setShouldFail(true);
        vm.prank(alice);
        vm.expectRevert(ArcVault.ReceiveFailed.selector);
        vault.claimAndDeposit(_message(alice, 10e6, 0), ATT, 7);
    }

    function test_ClaimAndDeposit_RevertsWhenNetBelowMinimum() public {
        vm.prank(alice);
        vm.expectRevert(ArcVault.DepositTooSmall.selector);
        vault.claimAndDeposit(_message(alice, 2e6, 1e6 + 1), ATT, 7); // net 999_999
        vm.prank(alice);
        vm.expectRevert(ArcVault.DepositTooSmall.selector);
        vault.claimAndDeposit(_message(alice, 5e6, 5e6), ATT, 7); // net 0
        // exactly one USDC net is OK
        vm.prank(alice);
        vault.claimAndDeposit(_message(alice, 2e6, 1e6), ATT, 7);
    }

    function test_ClaimAndDeposit_PositionWithdrawsLikeAnyOther() public {
        _fund(10e6);
        vm.prank(alice);
        uint256 id = vault.claimAndDeposit(_message(alice, 1000e6, 0), ATT, 7);
        skip(7 days);
        vm.prank(alice);
        vault.withdraw(id);
        // +1000e6 minted by the claim, pulled into the vault, then returned with reward
        assertEq(usdc.balanceOf(alice), BALANCE + 1000e6 + _model(1000e6, 300, 7));
    }

    function test_ClaimAndDeposit_PullsFromCallerExistingBalanceOnly() public {
        // Caller with zero pre-balance: transmitter mints net, vault pulls it.
        address dave = makeAddr("dave");
        vm.prank(dave);
        usdc.approve(address(vault), type(uint256).max);
        vm.prank(dave);
        uint256 id = vault.claimAndDeposit(_message(dave, 100e6, 0), ATT, 7);
        assertEq(usdc.balanceOf(dave), 0);
        assertEq(_principalOf(id), 100e6);
    }
}
