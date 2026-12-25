// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {ArcVault} from "../ArcVault.sol";
import {Usdc6, CctpTransmitterMock} from "../test-helpers/ArcMocks.sol";

/// @dev Drives bounded vault actions and tracks ghost accounting.
contract ArcVaultHandler is Test {
    ArcVault public vault;
    Usdc6 public usdc;
    address[3] public users;

    uint256 public ghostPrincipal; // Σ principal of non-withdrawn positions
    uint256 public ghostFunded;
    uint256 public ghostPenalties;
    uint256 public ghostRewardsPaid;
    bool public overpaid; // a withdrawal paid more than principal + promised reward
    bool public principalShort; // a mature withdrawal paid less than full principal
    uint256[] public ids;

    address public tokenMessenger;
    uint256 public nonce;

    constructor(ArcVault v, Usdc6 t, address tokenMessenger_) {
        vault = v;
        usdc = t;
        tokenMessenger = tokenMessenger_;
        users[0] = address(0xA11CE);
        users[1] = address(0xB0B);
        users[2] = address(0xCA201);
        for (uint256 i; i < 3; ++i) {
            vm.prank(users[i]);
            usdc.approve(address(v), type(uint256).max);
        }
    }

    function idsLength() external view returns (uint256) {
        return ids.length;
    }

    function deposit(uint256 u, uint256 amount, uint256 tier) external {
        address user = users[u % 3];
        amount = bound(amount, 1e6, 1_000_000e6);
        uint32 d = tier % 3 == 0 ? 7 : (tier % 3 == 1 ? 30 : 90);
        usdc.mint(user, amount);
        vm.prank(user);
        ids.push(vault.deposit(amount, d));
        ghostPrincipal += amount;
    }

    /// @dev CCTP claimAndDeposit: valid header, destinationCaller = vault. Net is minted to the user then pulled.
    function claimDeposit(uint256 u, uint256 amount, uint256 fee, uint256 tier) external {
        address user = users[u % 3];
        amount = bound(amount, 1e6, 1_000_000e6);
        fee = bound(fee, 0, amount - 1e6);
        uint32 d = tier % 3 == 0 ? 7 : (tier % 3 == 1 ? 30 : 90);
        // unique message per call: the mock rejects replays, so vary the (ignored) nonce field
        bytes memory m = abi.encodePacked(
            new bytes(76),
            bytes32(uint256(uint160(tokenMessenger))),
            bytes32(uint256(uint160(address(vault)))),
            bytes32(++nonce),
            new bytes(12),
            bytes32(uint256(uint160(user))),
            bytes32(amount),
            new bytes(64),
            bytes32(fee),
            new bytes(32)
        );
        vm.prank(user);
        ids.push(vault.claimAndDeposit(m, "", d));
        ghostPrincipal += amount - fee;
    }

    function fund(uint256 amount) external {
        amount = bound(amount, 0, 50_000e6);
        usdc.mint(address(this), amount);
        usdc.approve(address(vault), amount);
        vault.fundRewards(amount);
        ghostFunded += amount;
    }

    function requestEarly(uint256 idx) external {
        if (ids.length == 0) return;
        uint256 id = ids[idx % ids.length];
        (address o,,,,,,,,) = vault.positions(id);
        vm.prank(o);
        try vault.requestEarlyUnlock(id) {} catch {}
    }

    function warp(uint256 secs) external {
        skip(bound(secs, 0, 40 days));
    }

    function withdraw(uint256 idx) external {
        if (ids.length == 0) return;
        uint256 id = ids[idx % ids.length];
        (address o, uint128 p, uint128 r,, uint64 unlock,,,, bool w) = vault.positions(id);
        if (w) return;
        uint256 b = usdc.balanceOf(o);
        vm.prank(o);
        try vault.withdraw(id) {} catch {
            return;
        }
        uint256 paid = usdc.balanceOf(o) - b;
        ghostPrincipal -= p;
        if (paid > uint256(p) + r) overpaid = true;
        if (block.timestamp >= unlock) {
            if (paid < p) principalShort = true;
            ghostRewardsPaid += paid - p;
        } else {
            ghostPenalties += uint256(p) - paid;
            if (paid != p - (uint256(p) * 500 / 10_000)) principalShort = true;
        }
    }
}

contract ArcVaultInvariantTest is Test {
    Usdc6 internal usdc;
    ArcVault internal vault;
    ArcVaultHandler internal handler;

    function setUp() public {
        vm.warp(1_700_000_000);
        usdc = new Usdc6();
        CctpTransmitterMock tx_ = new CctpTransmitterMock(address(usdc));
        vault = new ArcVault(address(usdc), address(tx_), address(0x70CE));
        handler = new ArcVaultHandler(vault, usdc, address(0x70CE));
        targetContract(address(handler));
    }

    /// totalPrincipal is exactly the sum of live positions' principal.
    function invariant_TotalPrincipalMatchesGhost() public view {
        assertEq(vault.totalPrincipal(), handler.ghostPrincipal());
    }

    /// The vault always holds at least all outstanding principal (rewards can never eat principal).
    function invariant_VaultBalanceCoversPrincipal() public view {
        assertGe(usdc.balanceOf(address(vault)), vault.totalPrincipal());
    }

    /// Token conservation: balance = principal outstanding + funded + penalties - rewards paid.
    function invariant_BalanceConservation() public view {
        assertEq(
            usdc.balanceOf(address(vault)),
            handler.ghostPrincipal() + handler.ghostFunded() + handler.ghostPenalties() - handler.ghostRewardsPaid()
        );
    }

    function invariant_NeverOverpaysOrShortsPrincipal() public view {
        assertFalse(handler.overpaid());
        assertFalse(handler.principalShort());
    }
}
