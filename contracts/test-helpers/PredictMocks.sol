// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @dev 6-decimal token that burns 1% of every transfer, so the receiver is under-credited.
contract PredictFeeToken is ERC20 {
    constructor() ERC20("Predict Fee Token", "PFEE") {}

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

/// @dev 6-decimal token that, when armed, calls `target` with `data` after any real transfer
///      that moves tokens from/to `target`. Single shot. If `propagate`, a failing callback
///      reverts the transfer bubbling the callback's revert data; otherwise it is recorded.
///      `exec` lets the token itself act as an account (staker) toward other contracts.
contract PredictReentrantToken is ERC20 {
    address public target;
    bytes public data;
    bool public armed;
    bool public propagate;
    bool public reentryAttempted;
    bool public lastReentrySucceeded;

    constructor() ERC20("Predict Evil", "PEVIL") {}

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
        reentryAttempted = false;
        lastReentrySucceeded = false;
    }

    function exec(address to, bytes calldata payload) external returns (bool ok, bytes memory ret) {
        (ok, ret) = to.call(payload);
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (armed && from != address(0) && (from == target || to == target)) {
            armed = false;
            reentryAttempted = true;
            (bool ok, bytes memory ret) = target.call(data);
            lastReentrySucceeded = ok;
            if (!ok && propagate) {
                assembly {
                    revert(add(ret, 0x20), mload(ret))
                }
            }
        }
    }
}
