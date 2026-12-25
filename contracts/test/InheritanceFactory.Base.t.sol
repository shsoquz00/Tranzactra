// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ArcVaultTestBase} from "./ArcVault.Base.t.sol";
import {InheritanceFactory, InheritanceWallet} from "../InheritanceFactory.sol";

/// @dev Adds alice's InheritanceWallet and helpers on top of the ArcVault fixture. No tests here.
abstract contract InheritanceTestBase is ArcVaultTestBase {
    InheritanceWallet internal wallet;
    address internal heir = makeAddr("heir");
    address internal heir2 = makeAddr("heir2");
    uint256 internal constant GRACE = 60 days;

    function setUp() public virtual override {
        super.setUp();
        vm.prank(alice);
        wallet = InheritanceWallet(factory.createWallet());
        vm.prank(alice);
        usdc.approve(address(wallet), type(uint256).max);
    }

    function _wDeposit(uint256 amount, uint32 lockDays, address nominee) internal returns (uint256 id) {
        vm.prank(alice);
        id = wallet.deposit(amount, lockDays, nominee);
    }
}
