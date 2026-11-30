// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

contract DemoPool is ReentrancyGuard {
    using SafeERC20 for IERC20;

    error Unauthorized();
    error InvalidLiquidity();
    error InvalidSwap();

    IERC20 public immutable weth;
    IERC20 public immutable usdc;
    address public immutable deployer;
    uint256 public swapSequence;
    uint256 private wethReserve;
    uint256 private usdcReserve;

    event Seeded(uint256 wethAmount, uint256 usdcAmount, uint256 price, uint256 timestamp);
    event Swap(
        address indexed trader,
        bool wethIn,
        uint256 amountIn,
        uint256 amountOut,
        uint256 price,
        uint256 timestamp,
        uint256 sequence
    );

    constructor(IERC20 weth_, IERC20 usdc_) {
        weth = weth_;
        usdc = usdc_;
        deployer = msg.sender;
    }

    function seed(uint256 wethAmount, uint256 usdcAmount) external nonReentrant {
        if (msg.sender != deployer) revert Unauthorized();
        if (wethReserve != 0 || wethAmount == 0 || usdcAmount == 0) revert InvalidLiquidity();
        weth.safeTransferFrom(msg.sender, address(this), wethAmount);
        usdc.safeTransferFrom(msg.sender, address(this), usdcAmount);
        wethReserve = wethAmount;
        usdcReserve = usdcAmount;
        emit Seeded(wethAmount, usdcAmount, getSpotPrice(), block.timestamp);
    }

    function getReserves() external view returns (uint256, uint256) {
        return (wethReserve, usdcReserve);
    }

    /// @notice Price expressed in 6-decimal USDC per whole WETH.
    function getSpotPrice() public view returns (uint256) {
        return wethReserve == 0 ? 0 : Math.mulDiv(usdcReserve, 1 ether, wethReserve);
    }

    function quoteExactIn(bool wethIn, uint256 amountIn) public view returns (uint256) {
        (uint256 reserveIn, uint256 reserveOut) = wethIn ? (wethReserve, usdcReserve) : (usdcReserve, wethReserve);
        if (reserveIn == 0 || amountIn == 0) return 0;
        uint256 amountAfterFee = Math.mulDiv(amountIn, 997, 1_000);
        return Math.mulDiv(amountAfterFee, reserveOut, reserveIn + amountAfterFee);
    }

    function swapExactIn(bool wethIn, uint256 amountIn, uint256 minOut)
        external
        nonReentrant
        returns (uint256 amountOut)
    {
        amountOut = quoteExactIn(wethIn, amountIn);
        if (minOut == 0 || amountOut < minOut) revert InvalidSwap();

        if (wethIn) {
            wethReserve += amountIn;
            usdcReserve -= amountOut;
            weth.safeTransferFrom(msg.sender, address(this), amountIn);
            usdc.safeTransfer(msg.sender, amountOut);
        } else {
            usdcReserve += amountIn;
            wethReserve -= amountOut;
            usdc.safeTransferFrom(msg.sender, address(this), amountIn);
            weth.safeTransfer(msg.sender, amountOut);
        }

        emit Swap(msg.sender, wethIn, amountIn, amountOut, getSpotPrice(), block.timestamp, ++swapSequence);
    }
}
