// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @dev 6-decimal ERC-20 whose transferFrom reverts (custom error) for blocklisted recipients.
contract BlocklistToken is ERC20 {
    error Blocked(address recipient);

    mapping(address => bool) public blocked;

    constructor() ERC20("Blocklist USDC", "bUSDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setBlocked(address who, bool isBlocked) external {
        blocked[who] = isBlocked;
    }

    function transferFrom(address from, address to, uint256 value) public override returns (bool) {
        if (blocked[to]) revert Blocked(to);
        return super.transferFrom(from, to, value);
    }
}

/// @dev 6-decimal token that, when armed, calls `target` with `data` during transferFrom (reentrancy attempt).
///      If `propagate` is true a failed reentry reverts the transfer with the callee's revert data.
contract BatchReentrantToken is ERC20 {
    address public target;
    bytes public data;
    bool public armed;
    bool public propagate;
    uint256 public reentryAttempts;
    bool public lastReentrySucceeded;
    bytes public lastReturn;

    constructor() ERC20("Evil USDC", "eUSDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function arm(address target_, bytes calldata data_, bool propagate_) external {
        target = target_;
        data = data_;
        propagate = propagate_;
        armed = true;
    }

    function transferFrom(address from, address to, uint256 value) public override returns (bool) {
        if (armed) {
            armed = false; // only attempt once per arming
            reentryAttempts++;
            (bool ok, bytes memory ret) = target.call(data);
            lastReentrySucceeded = ok;
            lastReturn = ret;
            if (!ok && propagate) {
                assembly {
                    revert(add(ret, 0x20), mload(ret))
                }
            }
        }
        return super.transferFrom(from, to, value);
    }
}
