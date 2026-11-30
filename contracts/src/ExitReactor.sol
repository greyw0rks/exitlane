// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {AbstractReactive} from "reactive-lib-omni/base/AbstractReactive.sol";
import {ISystemContract} from "reactive-lib-omni/interfaces/ISystemContract.sol";

interface IExitCallback {
    function onPriceEvent(
        address reactiveSender,
        uint256 price,
        uint256 observedAt,
        uint256 sourceBlock,
        bytes32 originTx,
        uint256 originLogIndex,
        uint256 sequence
    ) external;
}

contract ExitReactor is AbstractReactive {
    error Unauthorized();
    error InvalidDestination();

    uint256 public constant BASE_SEPOLIA = 84532;
    uint256 public constant SWAP_TOPIC =
        uint256(keccak256("Swap(address,bool,uint256,uint256,uint256,uint256,uint256)"));
    uint64 public constant CALLBACK_GAS = 1_500_000;

    address public immutable pool;
    address public immutable vault;
    address public immutable deployer;
    address public destination;

    event ReactionRequested(bytes32 indexed originTx, uint256 indexed sequence, uint256 indexed originLogIndex);

    constructor(address pool_, address vault_) payable {
        pool = pool_;
        vault = vault_;
        deployer = msg.sender;
    }

    function setDestination(address executor) external {
        if (msg.sender != deployer) revert Unauthorized();
        if (destination != address(0) || executor == address(0)) revert InvalidDestination();
        destination = executor;
        SYSTEM.subscribe(BASE_SEPOLIA, pool, SWAP_TOPIC, REACTIVE_IGNORE, REACTIVE_IGNORE, REACTIVE_IGNORE);
    }

    function react(LogRecord calldata log) external override onlySystem {
        if (
            log.chainId != BASE_SEPOLIA || log.contractAddress != pool || log.topic0 != SWAP_TOPIC
                || log.topic1 == uint256(uint160(vault)) || destination == address(0)
        ) return;

        (,,, uint256 price, uint256 timestamp, uint256 sequence) =
            abi.decode(log.data, (bool, uint256, uint256, uint256, uint256, uint256));
        bytes32 originTx = bytes32(log.txHash);
        SYSTEM.requestCallbackV_1_0(
            ISystemContract.CallbackConfiguration_V_1_0({
                chainId: BASE_SEPOLIA,
                recipient: destination,
                gasLimit: CALLBACK_GAS,
                payload: abi.encodeCall(
                    IExitCallback.onPriceEvent,
                    (address(0), price, timestamp, log.blockNumber, originTx, log.logIndex, sequence)
                )
            })
        );
        emit ReactionRequested(originTx, sequence, log.logIndex);
    }

    function coverDebt() external {
        _coverDebt();
    }
}
