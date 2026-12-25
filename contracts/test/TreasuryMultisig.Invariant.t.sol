// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {TreasuryMultisig} from "../TreasuryMultisig.sol";
import {MockERC20} from "../test-helpers/MockERC20.sol";
import {TreasuryTestBase} from "./TreasuryMultisig.Base.t.sol";

/// @dev Drives random owner actions against the treasury and tracks ghost accounting.
contract TreasuryHandler is Test {
    TreasuryMultisig public t;
    MockERC20 public token;
    address[] public owners;
    address public recipient;

    uint256 public ghostPaid;
    mapping(uint256 => uint256) public amountOf;
    mapping(uint256 => bool) public everExecuted;
    uint256 public executedCount;

    constructor(TreasuryMultisig t_, MockERC20 token_, address[] memory owners_, address recipient_) {
        t = t_;
        token = token_;
        owners = owners_;
        recipient = recipient_;
    }

    function _owner(uint256 seed) internal view returns (address) {
        return owners[seed % owners.length];
    }

    function _id(uint256 seed) internal view returns (uint256) {
        uint256 n = t.proposalCount();
        return n == 0 ? 0 : seed % n;
    }

    function propose(uint256 ownerSeed, uint256 amount) external {
        amount = bound(amount, 0, 200e6);
        TreasuryMultisig.Call[] memory calls = new TreasuryMultisig.Call[](1);
        calls[0] = TreasuryMultisig.Call(address(token), 0, abi.encodeCall(token.transfer, (recipient, amount)));
        vm.prank(_owner(ownerSeed));
        uint256 id = t.propose(calls, "h");
        amountOf[id] = amount;
    }

    function confirm(uint256 ownerSeed, uint256 idSeed) external {
        vm.prank(_owner(ownerSeed));
        try t.confirm(_id(idSeed)) {} catch {}
    }

    function revoke(uint256 ownerSeed, uint256 idSeed) external {
        vm.prank(_owner(ownerSeed));
        try t.revoke(_id(idSeed)) {} catch {}
    }

    function cancel(uint256 ownerSeed, uint256 idSeed) external {
        vm.prank(_owner(ownerSeed));
        try t.cancel(_id(idSeed)) {} catch {}
    }

    function execute(uint256 ownerSeed, uint256 idSeed) external {
        uint256 id = _id(idSeed);
        vm.prank(_owner(ownerSeed));
        try t.execute(id) {
            ghostPaid += amountOf[id];
            assert(!everExecuted[id]); // an execution can only ever succeed once
            everExecuted[id] = true;
            ++executedCount;
        } catch {}
    }
}

/// forge-config: default.invariant.runs = 32
/// forge-config: default.invariant.depth = 64
contract TreasuryMultisigInvariantTest is TreasuryTestBase {
    TreasuryHandler internal h;

    function setUp() public override {
        super.setUp();
        h = new TreasuryHandler(t, token, _owners3(), recipient);
        targetContract(address(h));
    }

    /// @dev Conservation: tokens paid out == recipient balance, and treasury + recipient == initial funds.
    function invariant_TokenConservation() public view {
        assertEq(token.balanceOf(recipient), h.ghostPaid());
        assertEq(token.balanceOf(address(t)) + token.balanceOf(recipient), TOKEN_FUNDS);
    }

    /// @dev Per-proposal accounting: stored confirmations equals the owners flagged confirmed, never exceeds
    ///      owner count; executed proposals met the threshold; executed and cancelled are exclusive.
    function invariant_ProposalStateConsistent() public view {
        uint256 n = t.proposalCount();
        address[] memory o = t.getOwners();
        for (uint256 id; id < n; ++id) {
            (, bool executed, bool cancelled,, uint32 confs,,) = t.getProposal(id);
            uint256 counted;
            for (uint256 i; i < o.length; ++i) {
                if (t.hasConfirmed(id, o[i])) ++counted;
            }
            assertEq(confs, counted);
            assertLe(confs, o.length);
            assertFalse(executed && cancelled);
            if (executed) {
                assertGe(confs, t.threshold());
                assertTrue(h.everExecuted(id));
            }
        }
    }
}
