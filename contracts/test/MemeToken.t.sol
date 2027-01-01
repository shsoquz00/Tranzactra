// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MemeToken} from "../MemeToken.sol";

contract MemeTokenTest is Test {
    bytes32 internal constant HASH = keccak256("meta");
    MemeToken internal token;

    function setUp() public {
        // This test contract plays the launchpad.
        token = new MemeToken("Meme Coin", "MEME", "ipfs://meme", HASH, address(this));
    }

    function test_Constructor_MintsWholeSupplyToLaunchpad() public view {
        assertEq(token.TOTAL_SUPPLY(), 1_000_000_000e18);
        assertEq(token.totalSupply(), 1_000_000_000e18);
        assertEq(token.balanceOf(address(this)), 1_000_000_000e18);
        assertEq(token.decimals(), 18);
    }

    function test_Constructor_StoresMetadata() public view {
        assertEq(token.name(), "Meme Coin");
        assertEq(token.symbol(), "MEME");
        assertEq(token.metadataURI(), "ipfs://meme");
        assertEq(token.metadataHash(), HASH);
    }

    function test_Constructor_EmitsMintTransfer() public {
        address predicted = vm.computeCreateAddress(address(this), vm.getNonce(address(this)));
        vm.expectEmit(true, true, false, true, predicted);
        emit IERC20.Transfer(address(0), address(this), 1_000_000_000e18);
        new MemeToken("A", "A", "", HASH, address(this));
    }

    function test_Constructor_RevertsWhenCallerIsNotLaunchpad() public {
        address other = makeAddr("other");
        vm.expectRevert(abi.encodeWithSelector(MemeToken.InvalidLaunchpad.selector, other, address(this)));
        new MemeToken("A", "A", "", HASH, other);
    }

    function test_Constructor_RevertsZeroLaunchpad() public {
        vm.expectRevert(abi.encodeWithSelector(MemeToken.InvalidLaunchpad.selector, address(0), address(this)));
        new MemeToken("A", "A", "", HASH, address(0));
    }

    function test_Constructor_RevertsEmptyName() public {
        vm.expectRevert(abi.encodeWithSelector(MemeToken.InvalidMetadata.selector, 0, 1, 0, HASH));
        new MemeToken("", "A", "", HASH, address(this));
    }

    function test_Constructor_RevertsLongName() public {
        vm.expectRevert(abi.encodeWithSelector(MemeToken.InvalidMetadata.selector, 33, 1, 0, HASH));
        new MemeToken(_str(33), "A", "", HASH, address(this));
    }

    function test_Constructor_RevertsEmptySymbol() public {
        vm.expectRevert(abi.encodeWithSelector(MemeToken.InvalidMetadata.selector, 1, 0, 0, HASH));
        new MemeToken("A", "", "", HASH, address(this));
    }

    function test_Constructor_RevertsLongSymbol() public {
        vm.expectRevert(abi.encodeWithSelector(MemeToken.InvalidMetadata.selector, 1, 11, 0, HASH));
        new MemeToken("A", _str(11), "", HASH, address(this));
    }

    function test_Constructor_RevertsLongUri() public {
        vm.expectRevert(abi.encodeWithSelector(MemeToken.InvalidMetadata.selector, 1, 1, 201, HASH));
        new MemeToken("A", "A", _str(201), HASH, address(this));
    }

    function test_Constructor_RevertsZeroHash() public {
        vm.expectRevert(abi.encodeWithSelector(MemeToken.InvalidMetadata.selector, 1, 1, 0, bytes32(0)));
        new MemeToken("A", "A", "", bytes32(0), address(this));
    }

    function test_Constructor_AcceptsMaximumMetadata() public {
        MemeToken t = new MemeToken(_str(32), _str(10), _str(200), HASH, address(this));
        assertEq(bytes(t.name()).length, 32);
        assertEq(bytes(t.symbol()).length, 10);
        assertEq(bytes(t.metadataURI()).length, 200);
    }

    function test_Transfer_MovesBalancesWithoutFee() public {
        address alice = makeAddr("alice");
        token.transfer(alice, 123e18);
        assertEq(token.balanceOf(alice), 123e18);
        assertEq(token.totalSupply(), 1_000_000_000e18);
    }

    function _str(uint256 n) internal pure returns (string memory) {
        bytes memory b = new bytes(n);
        for (uint256 i = 0; i < n; i++) b[i] = "a";
        return string(b);
    }
}
