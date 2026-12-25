// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

interface IMintable {
    function mint(address to, uint256 amount) external;
}

/// @dev Plain 6-decimal ERC-20 with open mint (USDC stand-in).
contract Usdc6 is ERC20 {
    constructor() ERC20("Mock USDC", "mUSDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// @dev Mock CCTP V2 MessageTransmitter. Parses the same fixed offsets as ArcVault and mints
///      (amount - feeExecuted) of `token` to the mint recipient. Each message may be received once.
contract CctpTransmitterMock {
    IMintable public immutable token;
    bool public shouldFail;
    mapping(bytes32 => bool) public used;
    uint256 public received;
    /// @dev Token actually minted; defaults to `token`. Tests may point it at a different token.
    address public mintToken;
    /// @dev When true, receiveMessage succeeds but mints nothing.
    bool public skipMint;
    /// @dev Signed adjustment applied to the minted amount (negative = under-mint, positive = over-mint).
    int256 public mintDelta;

    error MessageAlreadyUsed();
    error BadMessage();
    /// @dev Mirrors CCTP: a non-zero destinationCaller must equal the caller of receiveMessage.
    error InvalidDestinationCaller();

    constructor(address token_) {
        token = IMintable(token_);
        mintToken = token_;
    }

    function setShouldFail(bool v) external {
        shouldFail = v;
    }

    function setMintToken(address t) external {
        mintToken = t;
    }

    function setSkipMint(bool v) external {
        skipMint = v;
    }

    function setMintDelta(int256 d) external {
        mintDelta = d;
    }

    function receiveMessage(bytes calldata message, bytes calldata) external returns (bool) {
        if (shouldFail) return false;
        if (message.length < 376) revert BadMessage();
        bytes32 dc = bytes32(message[108:140]);
        if (dc != bytes32(0) && dc != bytes32(uint256(uint160(msg.sender)))) revert InvalidDestinationCaller();
        bytes32 h = keccak256(message);
        if (used[h]) revert MessageAlreadyUsed();
        used[h] = true;
        address recipient = address(uint160(uint256(bytes32(message[184:216]))));
        uint256 amount = uint256(bytes32(message[216:248]));
        uint256 fee = uint256(bytes32(message[312:344]));
        received++;
        if (skipMint) return true;
        uint256 minted = amount - fee;
        if (mintDelta < 0) minted -= uint256(-mintDelta);
        else minted += uint256(mintDelta);
        IMintable(mintToken).mint(recipient, minted);
        return true;
    }
}

/// @dev Hand-rolled 6-decimal token with ERC-777-style hooks and optional balance draining.
///      - hookEnabled: after `transfer`, calls `to.onTokenHook()`; after `transferFrom`, calls `from.onTokenHook()`.
///      - drainReceiver: after crediting `to`, burns `to`'s whole balance (simulates a hostile token that
///        reduces the receiver's balance).
contract EvilToken {
    string public constant name = "Evil";
    string public constant symbol = "EVIL";
    uint8 public constant decimals = 6;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    bool public hookEnabled;
    bool public drainReceiver;

    function setHook(bool v) external {
        hookEnabled = v;
    }

    function setDrain(bool v) external {
        drainReceiver = v;
    }

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
        totalSupply += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        _move(msg.sender, to, amount);
        if (hookEnabled && to.code.length > 0) {
            // solhint-disable-next-line avoid-low-level-calls
            to.call(abi.encodeWithSignature("onTokenHook()"));
        }
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 a = allowance[from][msg.sender];
        if (a != type(uint256).max) {
            require(a >= amount, "allowance");
            allowance[from][msg.sender] = a - amount;
        }
        _move(from, to, amount);
        if (hookEnabled && from.code.length > 0) {
            from.call(abi.encodeWithSignature("onTokenHook()"));
        }
        return true;
    }

    function _move(address from, address to, uint256 amount) internal {
        require(balanceOf[from] >= amount, "balance");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        if (drainReceiver) {
            totalSupply -= balanceOf[to];
            balanceOf[to] = 0;
        }
    }
}

/// @dev Generic reentrancy attacker. It can be a position owner / wallet owner / nominee / token holder,
///      and it also doubles as a malicious CCTP transmitter. On its first hook (token callback or
///      receiveMessage) it fires the armed payload once at `target` and records the outcome.
contract ReentrancyAttacker {
    address public target;
    bytes public payload;
    bool public attempted;
    bool public success;
    bytes public ret;

    function arm(address target_, bytes calldata payload_) external {
        target = target_;
        payload = payload_;
        attempted = false;
        success = false;
        delete ret;
    }

    function lastSelector() external view returns (bytes4 sel) {
        bytes memory r = ret;
        if (r.length < 4) return bytes4(0);
        assembly {
            sel := mload(add(r, 0x20))
        }
    }

    function _fire() internal {
        if (attempted || target == address(0)) return;
        attempted = true;
        (success, ret) = target.call(payload);
    }

    function onTokenHook() external {
        _fire();
    }

    /// @dev Optional: when set, receiveMessage also mints (amount - fee) of this token to the recipient.
    address public mintToken;

    function setMintToken(address t) external {
        mintToken = t;
    }

    function receiveMessage(bytes calldata message, bytes calldata) external returns (bool) {
        _fire();
        if (mintToken != address(0) && message.length >= 376) {
            address recipient = address(uint160(uint256(bytes32(message[184:216]))));
            uint256 net = uint256(bytes32(message[216:248])) - uint256(bytes32(message[312:344]));
            IMintable(mintToken).mint(recipient, net);
        }
        return true;
    }

    function exec(address to, bytes calldata data) external returns (bytes memory r) {
        bool ok;
        (ok, r) = to.call(data);
        if (!ok) {
            assembly {
                revert(add(r, 0x20), mload(r))
            }
        }
    }

    function approveToken(address token, address spender, uint256 amount) external {
        (bool ok,) = token.call(abi.encodeWithSignature("approve(address,uint256)", spender, amount));
        require(ok);
    }
}
