// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {MilestoneEscrow} from "../MilestoneEscrow.sol";
import {MockERC20} from "../test-helpers/MockERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// Narrow views over MilestoneEscrow.getEscrow: decoding all six returns in one call overflows the
/// legacy-codegen stack in the test, so we decode the (identical-prefix) ABI in two smaller shapes.
interface IEscrowMilestones {
    function getEscrow(uint256 id)
        external
        view
        returns (address, address, address, uint64, MilestoneEscrow.Milestone[] memory);
}

interface IEscrowHead {
    function getEscrow(uint256 id) external view returns (address, address, address, uint64, uint256, address);
}

library EscrowView {
    function milestones(MilestoneEscrow e, uint256 id) internal view returns (MilestoneEscrow.Milestone[] memory ms) {
        (,,,, ms) = IEscrowMilestones(address(e)).getEscrow(id);
    }

    function head(MilestoneEscrow e, uint256 id)
        internal
        view
        returns (address payer, address contributor, address token, uint64 dl, address arbiter)
    {
        (payer, contributor, token, dl,, arbiter) = IEscrowHead(address(e)).getEscrow(id);
    }
}

abstract contract MilestoneEscrowTestBase is Test {
    MilestoneEscrow internal escrow;
    MockERC20 internal usdc;

    address internal payer = makeAddr("payer");
    address internal contributor = makeAddr("contributor");
    address internal arbiter = makeAddr("arbiter");
    address internal stranger = makeAddr("stranger");

    uint256 internal constant T0 = 1_700_000_000;
    uint64 internal deadline;
    uint256 internal REVIEW;
    uint256 internal CLAIM;
    uint256 internal MINRES;

    uint128 internal constant A0 = 100e6;
    uint128 internal constant A1 = 250e6;
    uint128 internal constant A2 = 1;

    event EscrowCreated(
        uint256 indexed id,
        address indexed payer,
        address indexed contributor,
        address token,
        uint256 total,
        uint64 deadline,
        address arbiter
    );
    event ProofSubmitted(uint256 indexed id, uint256 indexed index, string proof);
    event Released(uint256 indexed id, uint256 indexed index, uint256 amount, bool byTimeout);
    event Rejected(uint256 indexed id, uint256 indexed index, string reason);
    event Refunded(uint256 indexed id, uint256 indexed index, uint256 amount);

    function setUp() public virtual {
        vm.warp(T0);
        escrow = new MilestoneEscrow();
        usdc = new MockERC20();
        REVIEW = escrow.REVIEW_PERIOD();
        CLAIM = escrow.CLAIM_WINDOW();
        MINRES = escrow.MIN_RESUBMIT_WINDOW();
        deadline = uint64(T0 + 30 days);
        usdc.mint(payer, 1_000_000_000e6);
        vm.prank(payer);
        usdc.approve(address(escrow), type(uint256).max);
    }

    function _amounts3() internal pure returns (uint128[] memory a) {
        a = new uint128[](3);
        a[0] = A0;
        a[1] = A1;
        a[2] = A2;
    }

    function _titles(uint256 n) internal pure returns (string[] memory t) {
        t = new string[](n);
        for (uint256 i; i < n; ++i) t[i] = string.concat("milestone-", vm.toString(i));
    }

    function _create(address arb) internal returns (uint256 id) {
        return _createWith(IERC20(address(usdc)), arb, _amounts3());
    }

    function _createWith(IERC20 token, address arb, uint128[] memory amounts) internal returns (uint256 id) {
        vm.prank(payer);
        id = escrow.createEscrow(token, contributor, deadline, amounts, _titles(amounts.length), arb);
    }

    function _submit(uint256 id, uint256 idx) internal {
        vm.prank(contributor);
        escrow.submitProof(id, idx, "ipfs://proof");
    }

    function _status(uint256 id, uint256 idx) internal view returns (MilestoneEscrow.Status) {
        return EscrowView.milestones(escrow, id)[idx].status;
    }

    function _ms(uint256 id, uint256 idx) internal view returns (MilestoneEscrow.Milestone memory) {
        return EscrowView.milestones(escrow, id)[idx];
    }
}
