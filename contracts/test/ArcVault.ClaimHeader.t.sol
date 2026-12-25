// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ArcVaultTestBase} from "./ArcVault.Base.t.sol";
import {ArcVault} from "../ArcVault.sol";
import {Usdc6, CctpTransmitterMock} from "../test-helpers/ArcMocks.sol";

/// @dev Header validation (recipient / destinationCaller) and minted-amount check for both claim paths.
contract ArcVaultClaimHeaderTest is ArcVaultTestBase {
    bytes internal constant ATT = hex"aabbcc";

    function _vaultB32() internal view returns (bytes32) {
        return _b32(address(vault));
    }

    // ================================================================ header recipient: claimToWallet
    function test_ClaimToWallet_RevertsOnWrongHeaderRecipient() public {
        bytes32 wrong = _b32(bob);
        bytes memory m = _messageFull(wrong, _vaultB32(), _b32(alice), 10e6, 0);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArcVault.NotTokenMessenger.selector, wrong));
        vault.claimToWallet(m, ATT);
        assertEq(transmitter.received(), 0);
    }

    function test_ClaimToWallet_RevertsOnZeroHeaderRecipient() public {
        bytes memory m = _messageFull(bytes32(0), _vaultB32(), _b32(alice), 10e6, 0);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArcVault.NotTokenMessenger.selector, bytes32(0)));
        vault.claimToWallet(m, ATT);
    }

    function test_ClaimToWallet_RevertsOnDirtyHeaderRecipient() public {
        bytes32 dirty = bytes32(uint256(uint160(tokenMessenger)) | (uint256(1) << 200));
        bytes memory m = _messageFull(dirty, _vaultB32(), _b32(alice), 10e6, 0);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArcVault.NotTokenMessenger.selector, dirty));
        vault.claimToWallet(m, ATT);
    }

    function test_ClaimToWallet_HeaderRecipientCheckedBeforeMintRecipient() public {
        // both header recipient and mint recipient are wrong -> header error wins
        bytes32 wrong = _b32(bob);
        bytes memory m = _messageFull(wrong, _vaultB32(), _b32(carol), 10e6, 0);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArcVault.NotTokenMessenger.selector, wrong));
        vault.claimToWallet(m, ATT);
    }

    function test_ClaimToWallet_MalformedLengthCheckedBeforeHeaderRecipient() public {
        vm.prank(alice);
        vm.expectRevert(ArcVault.MalformedMessage.selector);
        vault.claimToWallet(new bytes(375), ATT);
    }

    // ================================================================ header recipient: claimAndDeposit
    function test_ClaimAndDeposit_RevertsOnWrongHeaderRecipient() public {
        bytes32 wrong = _b32(bob);
        bytes memory m = _messageFull(wrong, _vaultB32(), _b32(alice), 10e6, 0);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArcVault.NotTokenMessenger.selector, wrong));
        vault.claimAndDeposit(m, ATT, 7);
        assertEq(transmitter.received(), 0);
        assertEq(vault.nextPositionId(), 0);
    }

    function test_ClaimAndDeposit_HeaderRecipientCheckedBeforeDestinationCaller() public {
        bytes32 wrong = _b32(bob);
        bytes memory m = _messageFull(wrong, _b32(carol), _b32(alice), 10e6, 0);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArcVault.NotTokenMessenger.selector, wrong));
        vault.claimAndDeposit(m, ATT, 7);
    }

    // ================================================================ destinationCaller: claimAndDeposit
    function test_ClaimAndDeposit_RevertsOnWrongDestinationCaller() public {
        bytes32 dc = _b32(bob);
        bytes memory m = _messageFull(_b32(tokenMessenger), dc, _b32(alice), 10e6, 0);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArcVault.WrongDestinationCaller.selector, dc));
        vault.claimAndDeposit(m, ATT, 7);
        assertEq(transmitter.received(), 0, "transmitter never reached");
        assertEq(usdc.balanceOf(alice), BALANCE);
    }

    function test_ClaimAndDeposit_RevertsOnCallerAsDestinationCaller() public {
        // the claimant itself being the destinationCaller is not enough; it must be the vault
        bytes32 dc = _b32(alice);
        bytes memory m = _messageFull(_b32(tokenMessenger), dc, _b32(alice), 10e6, 0);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArcVault.WrongDestinationCaller.selector, dc));
        vault.claimAndDeposit(m, ATT, 7);
    }

    function test_ClaimAndDeposit_RevertsOnOpenDestinationCaller() public {
        bytes memory m = _messageOpen(alice, 10e6, 0);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArcVault.WrongDestinationCaller.selector, bytes32(0)));
        vault.claimAndDeposit(m, ATT, 7);
        assertEq(transmitter.received(), 0);
        assertEq(vault.nextPositionId(), 0);
    }

    function test_ClaimAndDeposit_RevertsOnDirtyDestinationCaller() public {
        bytes32 dc = bytes32(uint256(uint160(address(vault))) | (uint256(1) << 160));
        bytes memory m = _messageFull(_b32(tokenMessenger), dc, _b32(alice), 10e6, 0);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArcVault.WrongDestinationCaller.selector, dc));
        vault.claimAndDeposit(m, ATT, 7);
    }

    function test_ClaimAndDeposit_MintRecipientCheckedBeforeDestinationCaller() public {
        bytes memory m = _messageFull(_b32(tokenMessenger), _b32(bob), _b32(carol), 10e6, 0);
        vm.prank(alice);
        vm.expectRevert(ArcVault.NotMintRecipient.selector);
        vault.claimAndDeposit(m, ATT, 7);
    }

    // ================================================================ destinationCaller: claimToWallet
    function test_ClaimToWallet_AcceptsOpenDestinationCaller() public {
        bytes memory m = _messageOpen(alice, 100e6, 4e6);
        uint256 b = usdc.balanceOf(alice);
        vm.expectEmit(true, false, false, true, address(vault));
        emit ArcVault.ClaimedToWallet(alice, 96e6);
        vm.prank(alice);
        uint256 net = vault.claimToWallet(m, ATT);
        assertEq(net, 96e6);
        assertEq(usdc.balanceOf(alice) - b, 96e6);
        assertEq(usdc.balanceOf(address(vault)), 0);
        assertEq(vault.nextPositionId(), 0);
    }

    function test_ClaimToWallet_AcceptsVaultDestinationCaller() public {
        vm.prank(alice);
        assertEq(vault.claimToWallet(_message(alice, 7e6, 0), ATT), 7e6);
    }

    function test_ClaimToWallet_VaultDoesNotCheckForeignDestinationCaller_TransmitterDoes() public {
        // The vault imposes no destinationCaller rule on claimToWallet; the real transmitter
        // enforces it (mirrored in the mock) so a message locked to bob cannot be claimed by the vault.
        bytes memory m = _messageFull(_b32(tokenMessenger), _b32(bob), _b32(alice), 10e6, 0);
        vm.prank(alice);
        vm.expectRevert(CctpTransmitterMock.InvalidDestinationCaller.selector);
        vault.claimToWallet(m, ATT);
    }

    // ================================================================ minted amount: claimAndDeposit
    function test_ClaimAndDeposit_HappyPath_ValidHeaderAndMint() public {
        bytes memory m = _message(alice, 500e6, 5e6);
        vm.expectEmit(true, true, false, true, address(vault));
        emit ArcVault.Deposited(0, alice, 495e6, 90, 900, true, uint64(START + 90 days));
        vm.prank(alice);
        uint256 id = vault.claimAndDeposit(m, ATT, 90);
        assertEq(id, 0);
        assertEq(_principalOf(id), 495e6);
        assertEq(vault.totalPrincipal(), 495e6);
        assertEq(usdc.balanceOf(address(vault)), 495e6);
        assertEq(usdc.balanceOf(alice), BALANCE, "net minted then pulled");
        assertEq(transmitter.received(), 1);
    }

    function test_ClaimAndDeposit_RevertsWhenDifferentTokenMinted() public {
        Usdc6 other = new Usdc6();
        transmitter.setMintToken(address(other));
        bytes memory m = _message(alice, 100e6, 0);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArcVault.MintedAmountMismatch.selector, BALANCE, BALANCE, 100e6));
        vault.claimAndDeposit(m, ATT, 7);
        // whole claim rolled back
        assertEq(transmitter.received(), 0);
        assertEq(other.balanceOf(alice), 0);
        assertEq(vault.nextPositionId(), 0);
        assertEq(usdc.balanceOf(address(vault)), 0);
    }

    function test_ClaimAndDeposit_RevertsWhenNothingMinted() public {
        transmitter.setSkipMint(true);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArcVault.MintedAmountMismatch.selector, BALANCE, BALANCE, 50e6));
        vault.claimAndDeposit(_message(alice, 50e6, 0), ATT, 7);
        assertEq(usdc.balanceOf(address(vault)), 0);
    }

    function test_ClaimAndDeposit_NothingMintedCannotBeCoveredByExistingBalance() public {
        // alice already holds far more than the net; a no-op claim must still not become a deposit
        usdc.mint(alice, 10_000e6);
        transmitter.setSkipMint(true);
        uint256 b = usdc.balanceOf(alice);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArcVault.MintedAmountMismatch.selector, b, b, 20e6));
        vault.claimAndDeposit(_message(alice, 20e6, 0), ATT, 30);
    }

    function test_ClaimAndDeposit_RevertsWhenMintedOneUnitShort() public {
        transmitter.setMintDelta(-1);
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(ArcVault.MintedAmountMismatch.selector, BALANCE, BALANCE + 100e6 - 1, 100e6)
        );
        vault.claimAndDeposit(_message(alice, 100e6, 0), ATT, 7);
    }

    function test_ClaimAndDeposit_RevertsWhenNetAccountsForFeeButMintIgnoresIt() public {
        // mint amount equals the gross amount minus fee, but a transmitter minting less than net is rejected
        transmitter.setMintDelta(-int256(3e6));
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(ArcVault.MintedAmountMismatch.selector, BALANCE, BALANCE + 87e6, 90e6)
        );
        vault.claimAndDeposit(_message(alice, 100e6, 10e6), ATT, 7);
    }

    function test_ClaimAndDeposit_OverMintAccepted_CreditsOnlyNet() public {
        transmitter.setMintDelta(5);
        vm.prank(alice);
        uint256 id = vault.claimAndDeposit(_message(alice, 100e6, 0), ATT, 7);
        assertEq(_principalOf(id), 100e6, "principal is the parsed net, not the surplus");
        assertEq(usdc.balanceOf(alice), BALANCE + 5);
    }

    function test_ClaimAndDeposit_NoMintCheckOnClaimToWallet() public {
        // claimToWallet has no balance check (wallet claims are not custodied by the vault)
        transmitter.setSkipMint(true);
        vm.prank(alice);
        assertEq(vault.claimToWallet(_message(alice, 10e6, 0), ATT), 10e6);
        assertEq(usdc.balanceOf(alice), BALANCE);
    }

    // ================================================================ fuzz
    function testFuzz_ClaimToWallet_RejectsAnyForeignHeaderRecipient(bytes32 raw, uint256 amount) public {
        vm.assume(raw != _b32(tokenMessenger));
        amount = bound(amount, 0, 1e18);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArcVault.NotTokenMessenger.selector, raw));
        vault.claimToWallet(_messageFull(raw, _vaultB32(), _b32(alice), amount, 0), ATT);
    }

    function testFuzz_ClaimAndDeposit_RejectsAnyForeignHeaderRecipient(bytes32 raw, uint256 amount) public {
        vm.assume(raw != _b32(tokenMessenger));
        amount = bound(amount, 0, 1e18);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArcVault.NotTokenMessenger.selector, raw));
        vault.claimAndDeposit(_messageFull(raw, _vaultB32(), _b32(alice), amount, 0), ATT, 7);
    }

    function testFuzz_ClaimAndDeposit_RejectsAnyDestinationCallerButVault(bytes32 dc, uint256 amount) public {
        vm.assume(dc != _vaultB32());
        amount = bound(amount, 1e6, 1e18);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArcVault.WrongDestinationCaller.selector, dc));
        vault.claimAndDeposit(_messageFull(_b32(tokenMessenger), dc, _b32(alice), amount, 0), ATT, 30);
    }

    function testFuzz_ClaimToWallet_OpenDestinationCallerPaysNet(uint256 amount, uint256 fee) public {
        amount = bound(amount, 0, type(uint128).max);
        fee = bound(fee, 0, amount);
        uint256 b = usdc.balanceOf(alice);
        vm.prank(alice);
        uint256 net = vault.claimToWallet(_messageOpen(alice, amount, fee), ATT);
        assertEq(net, amount - fee);
        assertEq(usdc.balanceOf(alice) - b, amount - fee);
    }

    function testFuzz_ClaimAndDeposit_MintShortfallAlwaysReverts(uint256 amount, uint256 short) public {
        amount = bound(amount, 1e6, 1e15);
        short = bound(short, 1, amount);
        transmitter.setMintDelta(-int256(short));
        vm.prank(alice);
        vm.expectRevert(
            abi.encodeWithSelector(ArcVault.MintedAmountMismatch.selector, BALANCE, BALANCE + amount - short, amount)
        );
        vault.claimAndDeposit(_message(alice, amount, 0), ATT, 7);
    }

    function testFuzz_ClaimAndDeposit_ValidMessageCreditsExactNet(uint256 amount, uint256 fee, uint256 surplus) public {
        amount = bound(amount, 1e6, 1e15);
        fee = bound(fee, 0, amount - 1e6);
        surplus = bound(surplus, 0, 1e12);
        transmitter.setMintDelta(int256(surplus));
        vm.prank(alice);
        uint256 id = vault.claimAndDeposit(_message(alice, amount, fee), ATT, 30);
        assertEq(_principalOf(id), amount - fee);
        assertEq(usdc.balanceOf(alice), BALANCE + surplus);
        assertEq(usdc.balanceOf(address(vault)), amount - fee);
    }
}
