// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {BatchPayment} from "../BatchPayment.sol";
import {BlocklistToken} from "../test-helpers/BatchPaymentMocks.sol";

contract BatchPaymentHandler is Test {
    BatchPayment public batch;
    BlocklistToken public token;
    address[] public pool;
    uint256 public ghostMinted;
    uint256 public ghostPaidOut;
    uint256 public ghostPaidCount;

    constructor(BatchPayment b, BlocklistToken t) {
        batch = b;
        token = t;
        for (uint256 i = 0; i < 8; i++) {
            address p = address(uint160(0xA000 + i));
            pool.push(p);
            if (i < 2) t.setBlocked(p, true);
        }
    }

    function poolLength() external view returns (uint256) {
        return pool.length;
    }

    function send(uint256 n, uint256 seed, uint256 allowance, bool skip) external {
        n = bound(n, 1, 20);
        address[] memory r = new address[](n);
        uint256[] memory a = new uint256[](n);
        uint256 sum;
        for (uint256 i = 0; i < n; i++) {
            uint256 h = uint256(keccak256(abi.encode(seed, i)));
            r[i] = pool[h % pool.length];
            a[i] = bound(h >> 64, 1, 1_000e6);
            sum += a[i];
        }
        token.mint(address(this), sum);
        ghostMinted += sum;
        allowance = bound(allowance, 0, sum);
        token.approve(address(batch), allowance);
        try batch.batchTransfer(token, r, a, skip) returns (uint256 total, uint256 paid) {
            ghostPaidOut += total;
            ghostPaidCount += paid;
        } catch {}
    }
}

contract BatchPaymentInvariantTest is Test {
    BatchPayment internal batch;
    BlocklistToken internal token;
    BatchPaymentHandler internal handler;

    function setUp() public {
        batch = new BatchPayment();
        token = new BlocklistToken();
        handler = new BatchPaymentHandler(batch, token);
        targetContract(address(handler));
    }

    /// @dev Non-custodial: the contract never holds tokens.
    function invariant_ContractHoldsNoTokens() public view {
        assertEq(token.balanceOf(address(batch)), 0);
    }

    /// @dev Conservation: reported totals equal the sum the recipients actually received,
    ///      and payer balance + paid out == everything minted to it.
    function invariant_ReportedTotalsMatchRecipientBalances() public view {
        uint256 sum;
        for (uint256 i = 0; i < handler.poolLength(); i++) {
            sum += token.balanceOf(handler.pool(i));
        }
        assertEq(sum, handler.ghostPaidOut());
        assertEq(token.balanceOf(address(handler)) + handler.ghostPaidOut(), handler.ghostMinted());
        assertEq(token.totalSupply(), handler.ghostMinted());
    }

    /// @dev Blocklisted recipients never receive anything.
    function invariant_BlockedRecipientsReceiveNothing() public view {
        assertEq(token.balanceOf(handler.pool(0)), 0);
        assertEq(token.balanceOf(handler.pool(1)), 0);
    }
}
