// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IReactive} from "reactive-lib-omni/interfaces/IReactive.sol";
import {IPayable} from "reactive-lib-omni/interfaces/IPayable.sol";
import {ISystemContract} from "reactive-lib-omni/interfaces/ISystemContract.sol";
import {AbstractPayer} from "reactive-lib-omni/base/AbstractPayer.sol";
import {AbstractCallback} from "reactive-lib-omni/base/AbstractCallback.sol";
import {MockWETH} from "../src/tokens/MockWETH.sol";
import {MockUSDC} from "../src/tokens/MockUSDC.sol";
import {DemoPool} from "../src/DemoPool.sol";
import {ExitVault} from "../src/ExitVault.sol";
import {ExitReactor, IExitCallback} from "../src/ExitReactor.sol";
import {ExitExecutor} from "../src/ExitExecutor.sol";

contract OmniFixture {
    bool public subscribed;
    uint256 public destinationChain;
    address public target;
    uint64 public callbackGas;
    bytes public payload;

    receive() external payable {}

    function subscribe(uint256 chainId, address pool, uint256 topic, uint256, uint256, uint256) external {
        require(chainId == 84532 && pool != address(0) && topic != 0);
        subscribed = true;
    }

    function requestCallbackV_1_0(ISystemContract.CallbackConfiguration_V_1_0 calldata config) external {
        destinationChain = config.chainId;
        target = config.recipient;
        callbackGas = config.gasLimit;
        payload = config.payload;
    }

    function deliver(address sender, uint256 gasLimit) external returns (bool ok) {
        bytes memory callData = payload;
        assembly ("memory-safe") {
            mstore(add(callData, 36), sender)
        }
        (ok,) = target.call{gas: gasLimit}(callData);
    }

    function charge(address payer, uint256 amount) external returns (bool ok) {
        (ok,) = payer.call(abi.encodeWithSignature("pay(uint256)", amount));
    }
}

contract ExitLaneTest is Test {
    address private constant SYSTEM = 0x8888888888888888888888888888888888888888;
    address private alice = makeAddr("alice");
    address private bob = makeAddr("bob");

    MockWETH private weth;
    MockUSDC private usdc;
    DemoPool private pool;
    ExitVault private vault;
    ExitReactor private reactor;
    ExitExecutor private executor;
    OmniFixture private system;

    function setUp() public {
        vm.warp(1_800_000_000);
        vm.etch(SYSTEM, address(new OmniFixture()).code);
        system = OmniFixture(payable(SYSTEM));
        weth = new MockWETH();
        usdc = new MockUSDC();
        pool = new DemoPool(IERC20(address(weth)), IERC20(address(usdc)));
        vault = new ExitVault(pool);
        reactor = new ExitReactor(address(pool), address(vault));
        executor = new ExitExecutor(vault, IPayable(payable(SYSTEM)), address(reactor));
        vault.setExecutor(address(executor));
        reactor.setDestination(address(executor));
        weth.mint(address(this), 500 ether);
        usdc.mint(address(this), 1_500_000e6);
        weth.approve(address(pool), type(uint256).max);
        usdc.approve(address(pool), type(uint256).max);
        pool.seed(100 ether, 320_000e6);
        weth.mint(alice, 20 ether);
        vm.startPrank(alice);
        weth.approve(address(vault), 20 ether);
        vault.deposit(20 ether);
        vm.stopPrank();
    }

    function testStopLossFromPoolEventThroughOmniAndCallback() public {
        uint256 id = _create(3_040e6, 3_520e6, 1_300e6);
        uint256 price = _movePrice(true, 4 ether);
        assertLt(price, 3_040e6);
        _request(price, block.timestamp, pool.swapSequence(), address(this));
        assertTrue(system.subscribed());
        assertEq(system.destinationChain(), 84532);
        assertEq(system.target(), address(executor));
        assertTrue(system.deliver(address(reactor), system.callbackGas()));
        assertEq(uint256(_status(id)), uint256(ExitVault.Status.Executed));
        assertEq(vault.reservedWeth(alice), 0);
        uint256 proceeds = vault.claimableUsdc(alice);
        assertGe(proceeds, 1_300e6);
        assertTrue(system.deliver(address(reactor), system.callbackGas()));
        assertEq(vault.claimableUsdc(alice), proceeds);
        vm.prank(alice);
        vault.withdrawUsdc(proceeds);
        assertEq(usdc.balanceOf(alice), proceeds);
    }

    function testTakeProfit() public {
        uint256 id = _create(3_040e6, 3_520e6, 1_600e6);
        uint256 price = _movePrice(false, 20_000e6);
        assertGt(price, 3_520e6);
        _request(price, block.timestamp, pool.swapSequence(), address(this));
        assertTrue(system.deliver(address(reactor), system.callbackGas()));
        assertEq(uint256(_status(id)), uint256(ExitVault.Status.Executed));
    }

    function testSwapReserveAccounting() public {
        _movePrice(true, 4 ether);
        (uint256 reserveWeth, uint256 reserveUsdc) = pool.getReserves();
        assertEq(weth.balanceOf(address(pool)), reserveWeth);
        assertEq(usdc.balanceOf(address(pool)), reserveUsdc);
        assertGt(reserveWeth * reserveUsdc, 100 ether * 320_000e6);
    }

    function testUnauthorizedWalletAndWrongReactor() public {
        uint256 id = _create(3_040e6, 0, 1_000e6);
        uint256 price = _movePrice(true, 4 ether);
        vm.expectRevert(ExitVault.Unauthorized.selector);
        vault.executeExit(id, 1_000e6);
        vm.expectPartialRevert(AbstractPayer.NotAuthorized.selector);
        executor.onPriceEvent(address(reactor), price, block.timestamp, block.number, bytes32(uint256(1)), 0, 1);
        vm.prank(SYSTEM);
        vm.expectPartialRevert(AbstractCallback.CallbackNotAuthorized.selector);
        executor.onPriceEvent(bob, price, block.timestamp, block.number, bytes32(uint256(1)), 0, 1);
    }

    function testCancellationAndWalletIsolation() public {
        uint256 id = _create(3_040e6, 0, 1_000e6);
        vm.prank(bob);
        vm.expectRevert(ExitVault.Unauthorized.selector);
        vault.cancelOrder(id);
        vm.prank(bob);
        vm.expectRevert(ExitVault.InvalidAmount.selector);
        vault.withdraw(1);
        vm.prank(alice);
        vault.cancelOrder(id);
        vm.prank(alice);
        vault.withdraw(20 ether);
        _request(_movePrice(true, 4 ether), block.timestamp, pool.swapSequence(), address(this));
        assertTrue(system.deliver(address(reactor), system.callbackGas()));
        assertEq(uint256(_status(id)), uint256(ExitVault.Status.Cancelled));
        assertEq(vault.claimableUsdc(alice), 0);
        assertEq(weth.balanceOf(alice), 20 ether);
    }

    function testStaleSignalAndExpiredOrder() public {
        vm.prank(alice);
        uint256 id = vault.createOrderWithDeadline(0.5 ether, 3_040e6, 0, 1_000e6, uint64(block.timestamp + 500));
        uint256 price = _movePrice(true, 4 ether);
        _request(price, block.timestamp - 121, pool.swapSequence(), address(this));
        assertTrue(system.deliver(address(reactor), system.callbackGas()));
        assertEq(vault.claimableUsdc(alice), 0);
        vm.warp(block.timestamp + 501);
        _request(price, block.timestamp, pool.swapSequence(), address(this));
        assertTrue(system.deliver(address(reactor), system.callbackGas()));
        assertEq(vault.claimableUsdc(alice), 0);
        vault.releaseExpiredOrder(id);
        assertEq(vault.availableWeth(alice), 20 ether);
    }

    function testRecoveredPriceAndEventsBeforeOrderCannotTrigger() public {
        uint256 oldPrice = _movePrice(true, 4 ether);
        uint256 oldSequence = pool.swapSequence();
        _movePrice(false, 14_000e6);
        uint256 id = _create(3_040e6, 0, 1_000e6);
        uint256 currentPrice = _movePrice(true, 5 ether);
        _request(oldPrice, block.timestamp, oldSequence, address(this));
        assertTrue(system.deliver(address(reactor), system.callbackGas()));
        assertEq(uint256(_status(id)), uint256(ExitVault.Status.Armed));
        uint256 currentSequence = pool.swapSequence();
        _movePrice(false, 20_000e6);
        _request(currentPrice, block.timestamp, currentSequence, address(this));
        assertTrue(system.deliver(address(reactor), system.callbackGas()));
        assertEq(uint256(_status(id)), uint256(ExitVault.Status.Armed));
    }

    function testMinOutFailureDoesNotBlockOtherOrders() public {
        uint256 blocked = _create(3_040e6, 0, 1_650e6);
        uint256 ready = _create(3_040e6, 0, 1_300e6);
        _request(_movePrice(true, 4 ether), block.timestamp, pool.swapSequence(), address(this));
        assertTrue(system.deliver(address(reactor), system.callbackGas()));
        assertEq(uint256(_status(blocked)), uint256(ExitVault.Status.Armed));
        assertEq(uint256(_status(ready)), uint256(ExitVault.Status.Executed));
        assertEq(vault.reservedWeth(alice), 0.5 ether);
    }

    function testGasAndFundingFailureRecovery() public {
        uint256 id = _create(3_040e6, 0, 1_300e6);
        _request(_movePrice(true, 4 ether), block.timestamp, pool.swapSequence(), address(this));
        assertFalse(system.charge(address(executor), 0.01 ether));
        vm.deal(address(executor), 0.01 ether);
        assertTrue(system.charge(address(executor), 0.01 ether));
        assertFalse(system.deliver(address(reactor), 15_000));
        assertEq(uint256(_status(id)), uint256(ExitVault.Status.Armed));
        assertTrue(system.deliver(address(reactor), system.callbackGas()));
        assertEq(uint256(_status(id)), uint256(ExitVault.Status.Executed));
    }

    function testMaximumOrderBatchFitsCallbackBudget() public {
        for (uint256 i; i < 10; ++i) {
            _create(3_040e6, 0, 1_000e6);
        }
        vm.prank(alice);
        vm.expectRevert(ExitVault.CapacityReached.selector);
        vault.createOrder(0.5 ether, 3_040e6, 0, 1_000e6);
        _request(_movePrice(true, 4 ether), block.timestamp, pool.swapSequence(), address(this));
        assertTrue(system.deliver(address(reactor), 1_350_000));
        assertEq(vault.getActiveOrders().length, 0);
    }

    function testReactorIgnoresVaultSwapsAndRejectsWalletCalls() public {
        IReactive.LogRecord memory log;
        vm.expectPartialRevert(AbstractPayer.NotAuthorized.selector);
        reactor.react(log);
        _request(3_000e6, block.timestamp, 1, address(vault));
        assertEq(system.target(), address(0));
    }

    function _create(uint256 stop, uint256 take, uint256 minOut) private returns (uint256) {
        vm.prank(alice);
        return vault.createOrder(0.5 ether, stop, take, minOut);
    }

    function _movePrice(bool wethIn, uint256 amount) private returns (uint256) {
        pool.swapExactIn(wethIn, amount, 1);
        return pool.getSpotPrice();
    }

    function _status(uint256 id) private view returns (ExitVault.Status status) {
        (,,,,,,, status) = vault.orders(id);
    }

    function _request(uint256 price, uint256 timestamp, uint256 sequence, address trader) private {
        IReactive.LogRecord memory log = IReactive.LogRecord({
            chainId: 84532,
            contractAddress: address(pool),
            topic0: reactor.SWAP_TOPIC(),
            topic1: uint256(uint160(trader)),
            topic2: 0,
            topic3: 0,
            data: abi.encode(true, 4 ether, 1, price, timestamp, sequence),
            blockNumber: block.number,
            opCode: 0,
            blockHash: 0,
            txHash: sequence,
            logIndex: 0
        });
        vm.prank(SYSTEM);
        reactor.react(log);
    }
}
