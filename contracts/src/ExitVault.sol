// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {DemoPool} from "./DemoPool.sol";

contract ExitVault is ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum Status {
        None,
        Armed,
        Executed,
        Cancelled
    }
    enum Trigger {
        None,
        StopLoss,
        TakeProfit
    }

    struct Order {
        address owner;
        uint256 amount;
        uint256 stopPrice;
        uint256 takeProfitPrice;
        uint256 minOut;
        uint256 startSequence;
        uint64 deadline;
        Status status;
    }

    error Unauthorized();
    error InvalidAmount();
    error InvalidOrder();
    error CapacityReached();
    error InvalidExecution();
    error AlreadyConfigured();

    uint256 public constant MAX_ACTIVE_ORDERS = 10;
    DemoPool public immutable pool;
    IERC20 public immutable weth;
    IERC20 public immutable usdc;
    address public immutable deployer;
    address public executor;
    uint256 public orderCount;

    mapping(address => uint256) public availableWeth;
    mapping(address => uint256) public reservedWeth;
    mapping(address => uint256) public claimableUsdc;
    mapping(uint256 => Order) public orders;

    uint256[] private activeIds;
    mapping(uint256 => uint256) private activeIndex;

    event Deposited(address indexed owner, uint256 amount);
    event Withdrawn(address indexed owner, address indexed token, uint256 amount);
    event OrderCreated(uint256 indexed orderId, address indexed owner, uint256 amount);
    event OrderCancelled(uint256 indexed orderId, address indexed owner);
    event ExitSettled(
        uint256 indexed orderId, address indexed owner, uint256 wethIn, uint256 usdcOut, uint256 executionPrice
    );

    constructor(DemoPool pool_) {
        pool = pool_;
        weth = pool_.weth();
        usdc = pool_.usdc();
        deployer = msg.sender;
    }

    function setExecutor(address executor_) external {
        if (msg.sender != deployer) revert Unauthorized();
        if (executor != address(0)) revert AlreadyConfigured();
        if (executor_.code.length == 0) revert InvalidExecution();
        executor = executor_;
    }

    function deposit(uint256 amount) external nonReentrant {
        if (amount == 0) revert InvalidAmount();
        weth.safeTransferFrom(msg.sender, address(this), amount);
        availableWeth[msg.sender] += amount;
        emit Deposited(msg.sender, amount);
    }

    function withdraw(uint256 amount) external nonReentrant {
        if (amount == 0 || amount > availableWeth[msg.sender]) revert InvalidAmount();
        availableWeth[msg.sender] -= amount;
        weth.safeTransfer(msg.sender, amount);
        emit Withdrawn(msg.sender, address(weth), amount);
    }

    function withdrawUsdc(uint256 amount) external nonReentrant {
        if (amount == 0 || amount > claimableUsdc[msg.sender]) revert InvalidAmount();
        claimableUsdc[msg.sender] -= amount;
        usdc.safeTransfer(msg.sender, amount);
        emit Withdrawn(msg.sender, address(usdc), amount);
    }

    function createOrder(uint256 amount, uint256 stopPrice, uint256 takeProfitPrice, uint256 minOut)
        external
        returns (uint256)
    {
        return _createOrder(amount, stopPrice, takeProfitPrice, minOut, uint64(block.timestamp + 7 days));
    }

    function createOrderWithDeadline(
        uint256 amount,
        uint256 stopPrice,
        uint256 takeProfitPrice,
        uint256 minOut,
        uint64 deadline
    ) external returns (uint256) {
        return _createOrder(amount, stopPrice, takeProfitPrice, minOut, deadline);
    }

    function cancelOrder(uint256 orderId) external {
        Order storage order = orders[orderId];
        if (msg.sender != order.owner) revert Unauthorized();
        _cancel(orderId, order);
    }

    function releaseExpiredOrder(uint256 orderId) external {
        Order storage order = orders[orderId];
        if (block.timestamp <= order.deadline) revert InvalidOrder();
        _cancel(orderId, order);
    }

    function getActiveOrders() external view returns (uint256[] memory) {
        return activeIds;
    }

    function checkOrder(uint256 orderId, uint256 observedPrice, uint256 sequence) external view returns (Trigger) {
        Order storage order = orders[orderId];
        if (sequence <= order.startSequence) return Trigger.None;
        Trigger observed = _trigger(order, observedPrice);
        return observed == _trigger(order, pool.getSpotPrice()) ? observed : Trigger.None;
    }

    function executeExit(uint256 orderId, uint256 minOut) external nonReentrant returns (uint256 usdcOut) {
        if (msg.sender != executor) revert Unauthorized();
        Order storage order = orders[orderId];
        uint256 livePrice = pool.getSpotPrice();
        if (_trigger(order, livePrice) == Trigger.None || minOut < order.minOut) revert InvalidExecution();

        order.status = Status.Executed;
        _removeActive(orderId);
        reservedWeth[order.owner] -= order.amount;
        weth.forceApprove(address(pool), order.amount);
        usdcOut = pool.swapExactIn(true, order.amount, minOut);
        claimableUsdc[order.owner] += usdcOut;
        emit ExitSettled(orderId, order.owner, order.amount, usdcOut, livePrice);
    }

    function _createOrder(uint256 amount, uint256 stopPrice, uint256 takeProfitPrice, uint256 minOut, uint64 deadline)
        private
        returns (uint256 orderId)
    {
        uint256 price = pool.getSpotPrice();
        if (executor == address(0) || price == 0 || deadline <= block.timestamp || minOut == 0) revert InvalidOrder();
        if (amount == 0 || amount > availableWeth[msg.sender]) revert InvalidAmount();
        if ((stopPrice == 0 && takeProfitPrice == 0) || stopPrice >= price) revert InvalidOrder();
        if (takeProfitPrice != 0 && takeProfitPrice <= price) revert InvalidOrder();
        if (activeIds.length >= MAX_ACTIVE_ORDERS) revert CapacityReached();
        availableWeth[msg.sender] -= amount;
        reservedWeth[msg.sender] += amount;
        orderId = ++orderCount;
        orders[orderId] = Order({
            owner: msg.sender,
            amount: amount,
            stopPrice: stopPrice,
            takeProfitPrice: takeProfitPrice,
            minOut: minOut,
            startSequence: pool.swapSequence(),
            deadline: deadline,
            status: Status.Armed
        });
        activeIndex[orderId] = activeIds.length;
        activeIds.push(orderId);
        emit OrderCreated(orderId, msg.sender, amount);
    }

    function _trigger(Order storage order, uint256 price) private view returns (Trigger) {
        if (order.status != Status.Armed || block.timestamp > order.deadline) return Trigger.None;
        if (price <= order.stopPrice && order.stopPrice != 0) return Trigger.StopLoss;
        if (price >= order.takeProfitPrice && order.takeProfitPrice != 0) return Trigger.TakeProfit;
        return Trigger.None;
    }

    function _cancel(uint256 orderId, Order storage order) private {
        if (order.status != Status.Armed) revert InvalidOrder();
        order.status = Status.Cancelled;
        _removeActive(orderId);
        reservedWeth[order.owner] -= order.amount;
        availableWeth[order.owner] += order.amount;
        emit OrderCancelled(orderId, order.owner);
    }

    function _removeActive(uint256 orderId) private {
        uint256 index = activeIndex[orderId];
        uint256 lastId = activeIds[activeIds.length - 1];
        activeIds[index] = lastId;
        activeIndex[lastId] = index;
        activeIds.pop();
        delete activeIndex[orderId];
    }
}
