// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @dev Plain 6-decimal ERC-20 with open mint, used as a USDC stand-in.
contract MockERC20 is ERC20 {
    constructor() ERC20("Mock USDC", "mUSDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// @dev 6-decimal token that burns 1% of every transfer (fee-on-transfer), so receiver is under-credited.
contract FeeOnTransferToken is ERC20 {
    constructor() ERC20("Fee Token", "FEE") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 fee = value / 100;
            super._update(from, address(0), fee);
            super._update(from, to, value - fee);
        } else {
            super._update(from, to, value);
        }
    }
}

/// @dev 6-decimal token that, when armed, calls back into `target` with `data` during a transfer.
///      If `propagate` is true a failing callback reverts the transfer (bubbling the revert data);
///      otherwise the failure is swallowed and recorded in `lastReentrySucceeded` / `reentryAttempted`.
contract ReentrantToken is ERC20 {
    address public target;
    bytes public data;
    bool public armed;
    bool public propagate;
    bool public reentryAttempted;
    bool public lastReentrySucceeded;
    bytes public lastReturn;

    constructor() ERC20("Evil", "EVIL") {}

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

    /// @dev Lets the token act as an account (e.g. as escrow contributor).
    function exec(address to, bytes calldata payload) external returns (bool ok, bytes memory ret) {
        (ok, ret) = to.call(payload);
    }

    function disarm() external {
        armed = false;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        // Hook only on real transfers (not mint) so the callback fires once state is moved.
        if (armed && from != address(0) && (from == target || to == target)) {
            armed = false; // single shot, avoids infinite recursion
            reentryAttempted = true;
            (bool ok, bytes memory ret) = target.call(data);
            lastReentrySucceeded = ok;
            lastReturn = ret;
            if (!ok && propagate) {
                assembly {
                    revert(add(ret, 0x20), mload(ret))
                }
            }
        }
    }
}
