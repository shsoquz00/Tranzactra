// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {MilestoneEscrow} from "../MilestoneEscrow.sol";
import {EscrowView} from "./MilestoneEscrow.Base.t.sol";
import {MockERC20} from "../test-helpers/MockERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// Drives every state transition with bounded inputs. Reverting calls are skipped via try/catch
/// so the fuzzer keeps exploring real state.
contract EscrowHandler is Test {
    MilestoneEscrow public escrow;
    MockERC20 public token;
    address public payer = address(0xA11CE);
    address public contributor = address(0xB0B);
    address public arbiter = address(0xA4B);

    uint256 public totalFunded;
    uint256 public constant START = 1_700_000_000;

    constructor(MilestoneEscrow e, MockERC20 t) {
        escrow = e;
        token = t;
        t.mint(payer, type(uint128).max);
        vm.prank(payer);
        t.approve(address(e), type(uint256).max);
    }

    function _pick(uint256 idSeed, uint256 idxSeed) internal view returns (bool ok, uint256 id, uint256 idx) {
        uint256 count = escrow.escrowCount();
        if (count == 0) return (false, 0, 0);
        id = bound(idSeed, 0, count - 1);
        MilestoneEscrow.Milestone[] memory ms = EscrowView.milestones(escrow, id);
        idx = bound(idxSeed, 0, ms.length - 1);
        ok = true;
    }

    function create(uint256 n, uint256 seed, bool useArbiter, uint256 dlOffset) external {
        n = bound(n, 1, 10);
        dlOffset = bound(dlOffset, 1, 60 days);
        uint128[] memory a = new uint128[](n);
        string[] memory t = new string[](n);
        uint256 sum;
        for (uint256 i; i < n; ++i) {
            a[i] = uint128(bound(uint256(keccak256(abi.encode(seed, i))), 1, 1e12 * 1e6));
            t[i] = "t";
            sum += a[i];
        }
        vm.prank(payer);
        try escrow.createEscrow(
            IERC20(address(token)), contributor, uint64(block.timestamp + dlOffset), a, t, useArbiter ? arbiter : address(0)
        ) {
            totalFunded += sum;
        } catch {}
    }

    function submit(uint256 idSeed, uint256 idxSeed) external {
        (bool ok, uint256 id, uint256 idx) = _pick(idSeed, idxSeed);
        if (!ok) return;
        vm.prank(contributor);
        try escrow.submitProof(id, idx, "proof") {} catch {}
    }

    function approve(uint256 idSeed, uint256 idxSeed) external {
        (bool ok, uint256 id, uint256 idx) = _pick(idSeed, idxSeed);
        if (!ok) return;
        vm.prank(payer);
        try escrow.approve(id, idx) {} catch {}
    }

    function reject(uint256 idSeed, uint256 idxSeed) external {
        (bool ok, uint256 id, uint256 idx) = _pick(idSeed, idxSeed);
        if (!ok) return;
        vm.prank(payer);
        try escrow.reject(id, idx, "no") {} catch {}
    }

    function claim(uint256 idSeed, uint256 idxSeed) external {
        (bool ok, uint256 id, uint256 idx) = _pick(idSeed, idxSeed);
        if (!ok) return;
        vm.prank(contributor);
        try escrow.claimAfterTimeout(id, idx) {} catch {}
    }

    function resolve(uint256 idSeed, uint256 idxSeed, bool release) external {
        (bool ok, uint256 id, uint256 idx) = _pick(idSeed, idxSeed);
        if (!ok) return;
        vm.prank(arbiter);
        try escrow.resolve(id, idx, release) {} catch {}
    }

    function expire(uint256 idSeed, uint256 idxSeed) external {
        (bool ok, uint256 id, uint256 idx) = _pick(idSeed, idxSeed);
        if (!ok) return;
        vm.prank(payer);
        try escrow.expire(id, idx) {} catch {}
    }

    function reclaim(uint256 idSeed, uint256 idxSeed) external {
        (bool ok, uint256 id, uint256 idx) = _pick(idSeed, idxSeed);
        if (!ok) return;
        vm.prank(payer);
        try escrow.reclaim(id, idx) {} catch {}
    }

    function waive(uint256 idSeed, uint256 idxSeed) external {
        (bool ok, uint256 id, uint256 idx) = _pick(idSeed, idxSeed);
        if (!ok) return;
        vm.prank(contributor);
        try escrow.waive(id, idx) {} catch {}
    }

    function warp(uint256 dt) external {
        dt = bound(dt, 0, 40 days);
        vm.warp(block.timestamp + dt);
    }
}

contract MilestoneEscrowInvariantTest is Test {
    MilestoneEscrow internal escrow;
    MockERC20 internal usdc;
    EscrowHandler internal handler;

    function setUp() public {
        vm.warp(1_700_000_000);
        escrow = new MilestoneEscrow();
        usdc = new MockERC20();
        handler = new EscrowHandler(escrow, usdc);
        targetContract(address(handler));
    }

    function _sums() internal view returns (uint256 unsettled, uint256 released, uint256 refunded) {
        uint256 count = escrow.escrowCount();
        for (uint256 id; id < count; ++id) {
            MilestoneEscrow.Milestone[] memory ms = EscrowView.milestones(escrow, id);
            for (uint256 i; i < ms.length; ++i) {
                MilestoneEscrow.Status s = ms[i].status;
                if (s == MilestoneEscrow.Status.Pending || s == MilestoneEscrow.Status.Submitted) {
                    unsettled += ms[i].amount;
                } else if (s == MilestoneEscrow.Status.Released) {
                    released += ms[i].amount;
                } else {
                    refunded += ms[i].amount;
                }
            }
        }
    }

    /// Contract token balance == sum of unsettled (Pending + Submitted) milestone amounts.
    function invariant_BalanceEqualsUnsettled() public view {
        (uint256 unsettled,,) = _sums();
        assertEq(usdc.balanceOf(address(escrow)), unsettled);
    }

    /// Every funded token is accounted for: unsettled + released + refunded == funded.
    function invariant_FundedEqualsUnsettledPlusSettled() public view {
        (uint256 unsettled, uint256 released, uint256 refunded) = _sums();
        assertEq(unsettled + released + refunded, handler.totalFunded());
    }

    /// Recipients hold exactly what the terminal states say they should.
    function invariant_RecipientsMatchTerminalStates() public view {
        (, uint256 released, uint256 refunded) = _sums();
        assertEq(usdc.balanceOf(handler.contributor()), released);
        assertEq(usdc.balanceOf(handler.payer()), uint256(type(uint128).max) - handler.totalFunded() + refunded);
    }
}
