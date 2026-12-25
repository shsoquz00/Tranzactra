// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {TreasuryMultisig} from "../TreasuryMultisig.sol";
import {MockERC20} from "../test-helpers/MockERC20.sol";

/// @dev Target that pulls tokens from the caller via transferFrom (needs prior approve).
contract TokenPuller {
    function pull(MockERC20 token, address from, address to, uint256 amount) external {
        require(token.transferFrom(from, to, amount), "pull failed");
    }
}

/// @dev Target that always reverts with a string.
contract Reverter {
    function boom() external pure {
        revert("nope");
    }
}

/// @dev Target that records calls and the native value received.
contract Sink {
    uint256 public hits;
    uint256 public lastValue;
    uint256[] public order;

    function ping(uint256 tag) external payable {
        ++hits;
        lastValue = msg.value;
        order.push(tag);
    }

    function orderLength() external view returns (uint256) {
        return order.length;
    }
}

abstract contract TreasuryTestBase is Test {
    TreasuryMultisig internal t;
    MockERC20 internal token;

    address internal a = makeAddr("ownerA");
    address internal b = makeAddr("ownerB");
    address internal c = makeAddr("ownerC");
    address internal outsider = makeAddr("outsider");
    address internal recipient = makeAddr("recipient");

    uint256 internal constant TOKEN_FUNDS = 1_000e6;
    uint256 internal constant NATIVE_FUNDS = 10 ether;

    function setUp() public virtual {
        t = new TreasuryMultisig(_owners3(), 2);
        token = new MockERC20();
        token.mint(address(t), TOKEN_FUNDS);
        vm.deal(address(t), NATIVE_FUNDS);
    }

    function _owners3() internal view returns (address[] memory o) {
        o = new address[](3);
        o[0] = a;
        o[1] = b;
        o[2] = c;
    }

    /// @dev Deterministic, nonzero, distinct addresses.
    function _makeOwners(uint256 n, uint256 seed) internal pure returns (address[] memory o) {
        o = new address[](n);
        for (uint256 i = 0; i < n; ++i) {
            o[i] = address(uint160(uint256(keccak256(abi.encode(seed, i))) | 1 << 100));
        }
    }

    function _call(address target, uint256 value, bytes memory data) internal pure returns (TreasuryMultisig.Call memory) {
        return TreasuryMultisig.Call({target: target, value: value, data: data});
    }

    function _single(TreasuryMultisig.Call memory x) internal pure returns (TreasuryMultisig.Call[] memory arr) {
        arr = new TreasuryMultisig.Call[](1);
        arr[0] = x;
    }

    function _transferCall(address to, uint256 amount) internal view returns (TreasuryMultisig.Call memory) {
        return _call(address(token), 0, abi.encodeCall(token.transfer, (to, amount)));
    }

    function _proposeAs(address who, TreasuryMultisig.Call[] memory calls) internal returns (uint256 id) {
        vm.prank(who);
        id = t.propose(calls, "test proposal");
    }

    function _proposeTransfer(address who, uint256 amount) internal returns (uint256 id) {
        id = _proposeAs(who, _single(_transferCall(recipient, amount)));
    }

    function _confirmAs(address who, uint256 id) internal {
        vm.prank(who);
        t.confirm(id);
    }

    function _executeAs(address who, uint256 id) internal {
        vm.prank(who);
        t.execute(id);
    }

    function _confs(uint256 id) internal view returns (uint32 n) {
        (,,,, n,,) = t.getProposal(id);
    }

    function _executed(uint256 id) internal view returns (bool e) {
        (, e,,,,,) = t.getProposal(id);
    }

    function _cancelled(uint256 id) internal view returns (bool x) {
        (,, x,,,,) = t.getProposal(id);
    }
}
