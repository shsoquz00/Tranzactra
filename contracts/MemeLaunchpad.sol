// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {MemeToken} from "./MemeToken.sol";

/// @title MemeLaunchpad
/// @notice USDC-only memecoin factory, virtual-reserve curve, and permanently locked built-in pools.
/// @dev Uses OpenZeppelin Contracts 5.6.1 and the project's Solidity 0.8.28 compiler.
/// All quote amounts are 6-decimal ERC-20 units; token amounts are 18-decimal units.
/// Native currency is never used. Donations do not change pricing or give withdrawal rights.
/// No liquidity removal, rescue, arbitrary call, trading pause, or token-admin privilege exists.
/// @custom:trust-risk The USDC issuer can blocklist this launchpad. If it does, trades and
/// withdrawals freeze. This issuer-trust risk is accepted; there is no bypass or rescue path.
/// @custom:configuration Fee recipient, creation fee, trade fee, and graduation fee are mutable
/// only through the specified owner controls; all other economic parameters are immutable.
contract MemeLaunchpad is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant TOTAL_SUPPLY = 1_000_000_000e18;
    uint256 public constant BPS = 10_000;
    uint256 public constant MAX_TRADE_FEE_BPS = 300;
    uint256 public constant MAX_GRADUATION_FEE_BPS = 500;

    /// @notice Constructor configuration; all amounts are raw ERC-20 units, not native value.
    /// @dev Suggested defaults: createFee 1e6; tradeFeeBps 100; graduationFeeBps 200;
    /// poolFeeBps 30; virtualUsdc 170e6; virtualTokens 1_073_000_000e18;
    /// curveTokens 800_000_000e18; createCooldown 30; earlyWindow 60; earlyCapBps 200.
    struct Parameters {
        uint256 createFee;
        uint256 tradeFeeBps;
        uint256 graduationFeeBps;
        uint256 poolFeeBps;
        uint256 virtualUsdc;
        uint256 virtualTokens;
        uint256 curveTokens;
        uint256 createCooldown;
        uint256 earlyWindow;
        uint256 earlyCapBps;
    }

    /// @notice Real curve balances; virtual balances are derived, never transferred.
    struct Curve {
        uint256 usdcReserve;
        uint256 tokenReserve;
        bool graduated;
        address creator;
        uint256 createdAt;
    }

    /// @notice Real locked-pool balances. No LP shares or removal function exist.
    struct Pool {
        uint256 usdcReserve;
        uint256 tokenReserve;
    }

    IERC20 public immutable usdc;
    uint256 public immutable poolFeeBps;
    uint256 public immutable virtualUsdc;
    uint256 public immutable virtualTokens;
    uint256 public immutable curveTokens;
    uint256 public immutable createCooldown;
    uint256 public immutable earlyWindow;
    uint256 public immutable earlyCapBps;

    address public feeRecipient;
    uint256 public createFee;
    uint256 public tradeFeeBps;
    uint256 public graduationFeeBps;
    bool public launchesPaused;
    uint256 public accruedFees;
    /// @notice Aggregated liabilities, maintained without iterating through all launches.
    uint256 public totalCurveUsdc;
    uint256 public totalPoolUsdc;

    mapping(address token => Curve) private _curves;
    mapping(address token => Pool) private _pools;
    mapping(address creator => uint256) public lastCreatedAt;
    mapping(address creator => bool) private _hasCreated;
    /// @notice Cumulative early-window purchases; sells and transfers never restore this allowance.
    mapping(address token => mapping(address buyer => uint256)) public earlyPurchased;
    address[] private _allTokens;

    error InvalidAddress(bytes32 parameter, address value);
    error InvalidParameter(bytes32 parameter, uint256 value);
    error WrongQuoteDecimals(uint8 actual, uint8 expected);
    error InvalidMetadata(uint256 nameLength, uint256 symbolLength, uint256 uriLength, bytes32 hash);
    error LaunchesPaused();
    error CreationCooldown(address creator, uint256 lastCreated, uint256 cooldown);
    error UnknownToken(address token);
    error CurveGraduated(address token);
    error PoolNotReady(address token);
    error DeadlineExpired(uint256 deadline, uint256 timestamp);
    error ZeroAmount(bytes32 parameter);
    error ZeroOutput(address token, uint256 input);
    error Slippage(uint256 actual, uint256 minimum);
    error MaximumInputExceeded(uint256 required, uint256 maximum);
    error EarlyBuyCap(address token, address buyer, uint256 cumulative, uint256 cap);
    error InsufficientCurveUsdc(address token, uint256 requested, uint256 available);
    error ExcessCurveTokens(address token, uint256 supplied, uint256 sold);
    error UnexpectedUsdcTransfer(uint256 expected, uint256 beforeBalance, uint256 afterBalance);
    error Insolvent(uint256 balance, uint256 liabilities);
    error TokenIndexOutOfBounds(uint256 index, uint256 length);

    event TokenCreated(
        address indexed token, address indexed creator, string name, string symbol,
        string metadataURI, bytes32 metadataHash, uint256 createdAt
    );
    event Trade(
        address indexed token, address indexed trader, bool isBuy, uint256 usdcAmount,
        uint256 tokenAmount, uint256 fee, uint256 usdcReserve, uint256 tokenReserve, uint256 timestamp
    );
    event Graduated(address indexed token, uint256 poolUsdc, uint256 poolTokens, uint256 graduationFee);
    event PoolSwap(
        address indexed token, address indexed trader, bool isBuy, uint256 usdcAmount,
        uint256 tokenAmount, uint256 poolUsdc, uint256 poolTokens, uint256 timestamp
    );
    event FeeRecipientUpdated(address indexed previousRecipient, address indexed newRecipient);
    event LaunchesPausedUpdated(bool paused);
    event CreateFeeUpdated(uint256 previousFee, uint256 newFee);
    event TradeFeeBpsUpdated(uint256 previousBps, uint256 newBps);
    event GraduationFeeBpsUpdated(uint256 previousBps, uint256 newBps);
    event FeesWithdrawn(address indexed recipient, uint256 amount);

    /// @notice Sets the USDC ERC-20 view, initial two-step owner, recipient and economic parameters.
    /// @dev Requires a deployed, six-decimal quote token. This checks interface compatibility,
    /// not issuer identity: deployers must supply the actual Arc Testnet USDC ERC-20 view.
    /// @param usdc_ USDC ERC-20 view address, never a native-currency sentinel.
    /// @param initialOwner Initial admin; subsequent transfers require acceptance.
    /// @param feeRecipient_ Destination for accrued protocol fees; not this contract.
    /// @param p Validated economic parameters (see Parameters for defaults).
    constructor(address usdc_, address initialOwner, address feeRecipient_, Parameters memory p)
        Ownable(initialOwner)
    {
        if (usdc_ == address(0) || usdc_.code.length == 0) revert InvalidAddress("usdc", usdc_);
        if (feeRecipient_ == address(0) || feeRecipient_ == address(this)) {
            revert InvalidAddress("feeRecipient", feeRecipient_);
        }
        uint8 decimals_ = IERC20Metadata(usdc_).decimals();
        if (decimals_ != 6) revert WrongQuoteDecimals(decimals_, 6);
        _validateTradeFee(p.tradeFeeBps);
        _validateGraduationFee(p.graduationFeeBps);
        if (p.poolFeeBps >= BPS) revert InvalidParameter("poolFeeBps", p.poolFeeBps);
        if (p.virtualUsdc == 0) revert InvalidParameter("virtualUsdc", p.virtualUsdc);
        if (p.curveTokens == 0 || p.curveTokens >= TOTAL_SUPPLY) {
            revert InvalidParameter("curveTokens", p.curveTokens);
        }
        if (p.virtualTokens <= p.curveTokens) revert InvalidParameter("virtualTokens", p.virtualTokens);
        if (p.earlyCapBps == 0 || p.earlyCapBps > BPS) revert InvalidParameter("earlyCapBps", p.earlyCapBps);
        if (Math.mulDiv(p.curveTokens, p.earlyCapBps, BPS) == 0) {
            revert InvalidParameter("earlyCapBps", p.earlyCapBps);
        }
        usdc = IERC20(usdc_);
        feeRecipient = feeRecipient_;
        createFee = p.createFee;
        tradeFeeBps = p.tradeFeeBps;
        graduationFeeBps = p.graduationFeeBps;
        poolFeeBps = p.poolFeeBps;
        virtualUsdc = p.virtualUsdc;
        virtualTokens = p.virtualTokens;
        curveTokens = p.curveTokens;
        createCooldown = p.createCooldown;
        earlyWindow = p.earlyWindow;
        earlyCapBps = p.earlyCapBps;
    }

    /// @notice Launches a fixed-supply token and optionally executes a capped creator curve buy.
    /// @dev Creator must approve createFee plus the optional buy's actual USDC input.
    /// The initial buy has an implicit zero minimum output and executes atomically at creation.
    /// @return token Address of the newly deployed, registered MemeToken.
    function createToken(
        string calldata name, string calldata symbol, string calldata metadataURI,
        bytes32 metadataHash, uint256 initialBuyUsdc
    ) external nonReentrant returns (address token) {
        if (launchesPaused) revert LaunchesPaused();
        uint256 n = bytes(name).length;
        uint256 s = bytes(symbol).length;
        uint256 u = bytes(metadataURI).length;
        if (n == 0 || n > 32 || s == 0 || s > 10 || u > 200 || metadataHash == bytes32(0)) {
            revert InvalidMetadata(n, s, u, metadataHash);
        }
        if (_hasCreated[msg.sender] && block.timestamp - lastCreatedAt[msg.sender] < createCooldown) {
            revert CreationCooldown(msg.sender, lastCreatedAt[msg.sender], createCooldown);
        }
        _hasCreated[msg.sender] = true;
        lastCreatedAt[msg.sender] = block.timestamp;
        uint256 creationFee = createFee;
        accruedFees += creationFee;
        token = address(new MemeToken(name, symbol, metadataURI, metadataHash, address(this)));
        _curves[token] = Curve(0, curveTokens, false, msg.sender, block.timestamp);
        _allTokens.push(token);
        emit TokenCreated(token, msg.sender, name, symbol, metadataURI, metadataHash, block.timestamp);
        _pullUsdc(msg.sender, creationFee);
        if (initialBuyUsdc != 0) _buy(token, initialBuyUsdc, 0, msg.sender);
        _checkSolvency();
    }

    /// @notice Buys from a curve, spending at most maxUsdcIn; the final purchase graduates it.
    /// @return usdcUsed Actual gross input (possibly capped at graduation).
    /// @return tokensOut Exact curve tokens delivered.
    function buy(address token, uint256 maxUsdcIn, uint256 minTokensOut, uint256 deadline)
        external nonReentrant returns (uint256 usdcUsed, uint256 tokensOut)
    {
        _checkDeadline(deadline);
        return _buy(token, maxUsdcIn, minTokensOut, msg.sender);
    }

    /// @notice Sells curve tokens for USDC net of the protocol fee; never subject to launch pauses.
    /// @return usdcOut Net USDC paid to the seller.
    function sell(address token, uint256 tokensIn, uint256 minUsdcOut, uint256 deadline)
        external nonReentrant returns (uint256 usdcOut)
    {
        _checkDeadline(deadline);
        if (tokensIn == 0) revert ZeroAmount("tokensIn");
        Curve storage c = _activeCurve(token);
        uint256 fee;
        (usdcOut, fee) = _quoteSell(token, c, tokensIn);
        if (usdcOut == 0) revert ZeroOutput(token, tokensIn);
        if (usdcOut < minUsdcOut) revert Slippage(usdcOut, minUsdcOut);
        uint256 gross = usdcOut + fee;
        c.usdcReserve -= gross;
        c.tokenReserve += tokensIn;
        totalCurveUsdc -= gross;
        accruedFees += fee;
        emit Trade(token, msg.sender, false, gross, tokensIn, fee, c.usdcReserve, c.tokenReserve, block.timestamp);
        IERC20(token).safeTransferFrom(msg.sender, address(this), tokensIn);
        _pushUsdc(msg.sender, usdcOut);
        _checkSolvency();
    }

    /// @notice Buys from a graduated locked pool; the full input stays in pool accounting.
    /// @return tokensOut Tokens delivered, rounded down using the V2 input-fee formula.
    function poolBuy(address token, uint256 usdcIn, uint256 minTokensOut, uint256 deadline)
        external nonReentrant returns (uint256 tokensOut)
    {
        _checkDeadline(deadline);
        if (usdcIn == 0) revert ZeroAmount("usdcIn");
        Pool storage p = _readyPool(token);
        tokensOut = _poolOutput(usdcIn, p.usdcReserve, p.tokenReserve);
        if (tokensOut == 0) revert ZeroOutput(token, usdcIn);
        if (tokensOut < minTokensOut) revert Slippage(tokensOut, minTokensOut);
        p.usdcReserve += usdcIn;
        p.tokenReserve -= tokensOut;
        totalPoolUsdc += usdcIn;
        emit PoolSwap(token, msg.sender, true, usdcIn, tokensOut, p.usdcReserve, p.tokenReserve, block.timestamp);
        _pullUsdc(msg.sender, usdcIn);
        IERC20(token).safeTransfer(msg.sender, tokensOut);
        _checkSolvency();
    }

    /// @notice Sells into a graduated locked pool; its input fee remains in token reserves.
    /// @return usdcOut USDC delivered, rounded down using the V2 input-fee formula.
    function poolSell(address token, uint256 tokensIn, uint256 minUsdcOut, uint256 deadline)
        external nonReentrant returns (uint256 usdcOut)
    {
        _checkDeadline(deadline);
        if (tokensIn == 0) revert ZeroAmount("tokensIn");
        Pool storage p = _readyPool(token);
        usdcOut = _poolOutput(tokensIn, p.tokenReserve, p.usdcReserve);
        if (usdcOut == 0) revert ZeroOutput(token, tokensIn);
        if (usdcOut < minUsdcOut) revert Slippage(usdcOut, minUsdcOut);
        p.tokenReserve += tokensIn;
        p.usdcReserve -= usdcOut;
        totalPoolUsdc -= usdcOut;
        emit PoolSwap(token, msg.sender, false, usdcOut, tokensIn, p.usdcReserve, p.tokenReserve, block.timestamp);
        IERC20(token).safeTransferFrom(msg.sender, address(this), tokensIn);
        _pushUsdc(msg.sender, usdcOut);
        _checkSolvency();
    }

    /// @notice Anyone can pay all accrued protocol fees to the configured recipient, never themselves.
    function withdrawFees() external nonReentrant {
        uint256 amount = accruedFees;
        address recipient = feeRecipient;
        accruedFees = 0;
        emit FeesWithdrawn(recipient, amount);
        _pushUsdc(recipient, amount);
        _checkSolvency();
    }

    /// @notice Changes only the destination of accrued and future fees, not reserve ownership.
    function setFeeRecipient(address recipient) external nonReentrant onlyOwner {
        if (recipient == address(0) || recipient == address(this)) revert InvalidAddress("feeRecipient", recipient);
        emit FeeRecipientUpdated(feeRecipient, recipient);
        feeRecipient = recipient;
    }

    /// @notice Pauses or resumes new launches only; all trading remains available.
    function setLaunchesPaused(bool paused) external nonReentrant onlyOwner {
        launchesPaused = paused;
        emit LaunchesPausedUpdated(paused);
    }

    /// @notice Sets the USDC fee for future launches; zero is permitted.
    function setCreateFee(uint256 newFee) external nonReentrant onlyOwner {
        emit CreateFeeUpdated(createFee, newFee);
        createFee = newFee;
    }

    /// @notice Sets future curve trade fees, at most 300 bps.
    function setTradeFeeBps(uint256 newBps) external nonReentrant onlyOwner {
        _validateTradeFee(newBps);
        emit TradeFeeBpsUpdated(tradeFeeBps, newBps);
        tradeFeeBps = newBps;
    }

    /// @notice Sets the fee on future graduations, at most 500 bps.
    function setGraduationFeeBps(uint256 newBps) external nonReentrant onlyOwner {
        _validateGraduationFee(newBps);
        emit GraduationFeeBpsUpdated(graduationFeeBps, newBps);
        graduationFeeBps = newBps;
    }

    /// @notice Starts or cancels an ownership handover, retaining OpenZeppelin two-step semantics.
    function transferOwnership(address newOwner) public override nonReentrant onlyOwner {
        super.transferOwnership(newOwner);
    }

    /// @notice Lets the pending owner complete a handover; guarded like all launchpad mutations.
    function acceptOwnership() public override nonReentrant {
        super.acceptOwnership();
    }

    /// @notice Permanently relinquishes the bounded administration rights.
    function renounceOwnership() public override nonReentrant onlyOwner {
        super.renounceOwnership();
    }

    /// @notice Returns real curve state. Graduated curves have zero USDC and zero curve tokens.
    function curveOf(address token) external view returns (Curve memory) {
        return _knownCurve(token);
    }

    /// @notice Returns pool state; a known token not yet graduated has zero pool balances.
    function poolOf(address token) external view returns (Pool memory) {
        _knownCurve(token);
        return _pools[token];
    }

    /// @notice Quotes a curve buy with the exact execution rounding and capped final input.
    /// @dev Does not check the caller's early cap, balance, approval, deadline, or minimum output.
    /// Zero input quotes as zero output. Graduated and unknown tokens revert.
    /// @return usdcUsed Gross USDC actually required, never greater than usdcIn.
    /// @return tokensOut Exact curve tokens returned.
    /// @return fee Floor-rounded protocol USDC fee on usdcUsed.
    /// @return graduates Whether this quote empties the curve.
    function quoteBuy(address token, uint256 usdcIn)
        external view returns (uint256 usdcUsed, uint256 tokensOut, uint256 fee, bool graduates)
    {
        return _quoteBuy(_activeCurve(token), usdcIn);
    }

    /// @notice Quotes a curve sell with real-reserve and sold-supply checks.
    /// @return usdcOut Net USDC output after the floor-rounded protocol fee.
    /// @return fee Protocol USDC fee.
    function quoteSell(address token, uint256 tokensIn) external view returns (uint256 usdcOut, uint256 fee) {
        return _quoteSell(token, _activeCurve(token), tokensIn);
    }

    /// @notice Quotes a graduated pool buy; the fee stays in pool USDC reserves.
    function poolQuoteBuy(address token, uint256 usdcIn) external view returns (uint256 tokensOut) {
        Pool storage p = _readyPool(token);
        return _poolOutput(usdcIn, p.usdcReserve, p.tokenReserve);
    }

    /// @notice Quotes a graduated pool sell; the fee stays in pool token reserves.
    function poolQuoteSell(address token, uint256 tokensIn) external view returns (uint256 usdcOut) {
        Pool storage p = _readyPool(token);
        return _poolOutput(tokensIn, p.tokenReserve, p.usdcReserve);
    }

    /// @notice Returns the marginal pre-fee USDC price per whole token, as an 18-decimal value.
    /// @dev Converts six-decimal USDC and 18-decimal tokens using reserveRatio * 1e30.
    /// Uses virtual curve reserves before graduation, real pool reserves afterwards.
    function priceOf(address token) external view returns (uint256) {
        Curve storage c = _knownCurve(token);
        if (c.graduated) {
            Pool storage p = _pools[token];
            return Math.mulDiv(p.usdcReserve, 1e30, p.tokenReserve);
        }
        (uint256 x, uint256 y) = _virtualReserves(c);
        return Math.mulDiv(x, 1e30, y);
    }

    /// @notice Number of tokens created by this factory.
    function allTokensLength() external view returns (uint256) {
        return _allTokens.length;
    }

    /// @notice Registered token at a zero-based index.
    function tokenAt(uint256 i) external view returns (address) {
        if (i >= _allTokens.length) revert TokenIndexOutOfBounds(i, _allTokens.length);
        return _allTokens[i];
    }

    function _buy(address token, uint256 maxUsdcIn, uint256 minTokensOut, address buyer)
        private returns (uint256 usdcUsed, uint256 tokensOut)
    {
        if (maxUsdcIn == 0) revert ZeroAmount("maxUsdcIn");
        Curve storage c = _activeCurve(token);
        uint256 fee;
        bool graduates;
        (usdcUsed, tokensOut, fee, graduates) = _quoteBuy(c, maxUsdcIn);
        if (tokensOut == 0) revert ZeroOutput(token, maxUsdcIn);
        if (tokensOut < minTokensOut) revert Slippage(tokensOut, minTokensOut);
        if (block.timestamp - c.createdAt < earlyWindow) {
            uint256 cumulative = earlyPurchased[token][buyer] + tokensOut;
            uint256 cap = Math.mulDiv(curveTokens, earlyCapBps, BPS);
            if (cumulative > cap) revert EarlyBuyCap(token, buyer, cumulative, cap);
            earlyPurchased[token][buyer] = cumulative;
        }
        uint256 net = usdcUsed - fee;
        c.usdcReserve += net;
        c.tokenReserve -= tokensOut;
        totalCurveUsdc += net;
        accruedFees += fee;
        // The trade event records post-trade curve reserves, before graduation migrates them.
        emit Trade(token, buyer, true, usdcUsed, tokensOut, fee, c.usdcReserve, c.tokenReserve, block.timestamp);
        if (graduates) _graduate(token, c);
        _pullUsdc(buyer, usdcUsed);
        IERC20(token).safeTransfer(buyer, tokensOut);
        _checkSolvency();
    }

    function _graduate(address token, Curve storage c) private {
        uint256 reserve = c.usdcReserve;
        uint256 fee = Math.mulDiv(reserve, graduationFeeBps, BPS);
        uint256 poolUsdc = reserve - fee;
        uint256 poolTokens = TOTAL_SUPPLY - curveTokens;
        c.graduated = true;
        c.usdcReserve = 0;
        totalCurveUsdc -= reserve;
        totalPoolUsdc += poolUsdc;
        accruedFees += fee;
        _pools[token] = Pool(poolUsdc, poolTokens);
        // Both assets are already held here: graduation only reassigns accounting liabilities.
        emit Graduated(token, poolUsdc, poolTokens, fee);
    }

    function _quoteBuy(Curve storage c, uint256 maximum)
        private view returns (uint256 gross, uint256 out, uint256 fee, bool graduates)
    {
        (uint256 x, uint256 y) = _virtualReserves(c);
        gross = maximum;
        fee = Math.mulDiv(gross, tradeFeeBps, BPS);
        uint256 net = gross - fee;
        out = Math.mulDiv(y, net, x + net);
        if (out >= c.tokenReserve) {
            out = c.tokenReserve;
            uint256 netNeeded = Math.mulDiv(x, out, y - out, Math.Rounding.Ceil);
            gross = Math.mulDiv(netNeeded, BPS, BPS - tradeFeeBps, Math.Rounding.Ceil);
            // Keep the specified ceil gross-up even at its one-unit floor-fee boundary.
            if (gross > maximum) revert MaximumInputExceeded(gross, maximum);
            fee = Math.mulDiv(gross, tradeFeeBps, BPS);
            graduates = true;
        }
    }

    function _quoteSell(address token, Curve storage c, uint256 tokensIn)
        private view returns (uint256 net, uint256 fee)
    {
        uint256 sold = curveTokens - c.tokenReserve;
        if (tokensIn > sold) revert ExcessCurveTokens(token, tokensIn, sold);
        (uint256 x, uint256 y) = _virtualReserves(c);
        uint256 gross = Math.mulDiv(x, tokensIn, y + tokensIn);
        if (gross > c.usdcReserve) revert InsufficientCurveUsdc(token, gross, c.usdcReserve);
        fee = Math.mulDiv(gross, tradeFeeBps, BPS);
        net = gross - fee;
    }

    function _virtualReserves(Curve storage c) private view returns (uint256 x, uint256 y) {
        x = virtualUsdc + c.usdcReserve;
        y = virtualTokens - (curveTokens - c.tokenReserve);
    }

    function _poolOutput(uint256 amount, uint256 reserveIn, uint256 reserveOut) private view returns (uint256) {
        // Do not floor the fee separately: this is exactly the Uniswap-V2 input-fee formula.
        uint256 adjusted = amount * (BPS - poolFeeBps);
        return Math.mulDiv(adjusted, reserveOut, reserveIn * BPS + adjusted);
    }

    function _knownCurve(address token) private view returns (Curve storage c) {
        c = _curves[token];
        if (c.creator == address(0)) revert UnknownToken(token);
    }

    function _activeCurve(address token) private view returns (Curve storage c) {
        c = _knownCurve(token);
        if (c.graduated) revert CurveGraduated(token);
    }

    function _readyPool(address token) private view returns (Pool storage p) {
        if (!_knownCurve(token).graduated) revert PoolNotReady(token);
        p = _pools[token];
    }

    function _pullUsdc(address from, uint256 amount) private {
        if (amount == 0) return;
        uint256 beforeBalance = usdc.balanceOf(address(this));
        usdc.safeTransferFrom(from, address(this), amount);
        uint256 afterBalance = usdc.balanceOf(address(this));
        if (afterBalance < beforeBalance || afterBalance - beforeBalance != amount) {
            revert UnexpectedUsdcTransfer(amount, beforeBalance, afterBalance);
        }
    }

    function _pushUsdc(address to, uint256 amount) private {
        if (amount == 0) return;
        uint256 beforeBalance = usdc.balanceOf(address(this));
        usdc.safeTransfer(to, amount);
        uint256 afterBalance = usdc.balanceOf(address(this));
        if (afterBalance > beforeBalance || beforeBalance - afterBalance != amount) {
            revert UnexpectedUsdcTransfer(amount, beforeBalance, afterBalance);
        }
    }

    function _checkSolvency() private view {
        uint256 balance = usdc.balanceOf(address(this));
        uint256 liabilities = totalCurveUsdc + totalPoolUsdc + accruedFees;
        if (balance < liabilities) revert Insolvent(balance, liabilities);
    }

    function _checkDeadline(uint256 deadline) private view {
        if (block.timestamp > deadline) revert DeadlineExpired(deadline, block.timestamp);
    }

    function _validateTradeFee(uint256 bps) private pure {
        if (bps > MAX_TRADE_FEE_BPS) revert InvalidParameter("tradeFeeBps", bps);
    }

    function _validateGraduationFee(uint256 bps) private pure {
        if (bps > MAX_GRADUATION_FEE_BPS) revert InvalidParameter("graduationFeeBps", bps);
    }
}
