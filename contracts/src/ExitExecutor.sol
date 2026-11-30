// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {AbstractCallback} from "reactive-lib-omni/base/AbstractCallback.sol";
import {IPayable} from "reactive-lib-omni/interfaces/IPayable.sol";
import {ExitVault} from "./ExitVault.sol";

contract ExitExecutor is AbstractCallback {
    enum Outcome {
        Processed,
        Replay,
        Stale
    }

    uint256 public constant MAX_SIGNAL_AGE = 120;
    ExitVault public immutable vault;
    mapping(bytes32 => bool) public processed;

    event PriceHandled(
        bytes32 indexed originTx,
        uint256 indexed sequence,
        uint256 originLogIndex,
        uint256 observedAt,
        uint256 price,
        uint256 sourceBlock,
        Outcome outcome,
        uint256 settled
    );
    event OrderResult(
        bytes32 indexed originTx, uint256 indexed orderId, ExitVault.Trigger trigger, uint256 usdcOut, bytes4 error
    );

    constructor(ExitVault vault_, IPayable proxy_, address reactor_) AbstractCallback(proxy_, reactor_) {
        vault = vault_;
    }

    function onPriceEvent(
        address reactiveSender,
        uint256 price,
        uint256 observedAt,
        uint256 sourceBlock,
        bytes32 originTx,
        uint256 originLogIndex,
        uint256 sequence
    ) external onlyServiceProvider onlyCallbackSender(reactiveSender) {
        bytes32 signalId = keccak256(abi.encode(originTx, originLogIndex));
        if (processed[signalId]) {
            emit PriceHandled(originTx, sequence, originLogIndex, observedAt, price, sourceBlock, Outcome.Replay, 0);
            return;
        }
        if (observedAt > block.timestamp || block.timestamp - observedAt > MAX_SIGNAL_AGE) {
            emit PriceHandled(originTx, sequence, originLogIndex, observedAt, price, sourceBlock, Outcome.Stale, 0);
            return;
        }
        processed[signalId] = true;
        uint256 settled = _settleOrders(price, originTx, sequence);
        emit PriceHandled(
            originTx, sequence, originLogIndex, observedAt, price, sourceBlock, Outcome.Processed, settled
        );
    }

    function coverDebt() external {
        _coverDebt();
    }

    function _settleOrders(uint256 price, bytes32 originTx, uint256 sequence) private returns (uint256 settled) {
        uint256[] memory ids = vault.getActiveOrders();
        for (uint256 i; i < ids.length; ++i) {
            uint256 id = ids[i];
            ExitVault.Trigger trigger = vault.checkOrder(id, price, sequence);
            if (trigger == ExitVault.Trigger.None) continue;
            (,,,, uint256 minOut,,,) = vault.orders(id);
            try vault.executeExit(id, minOut) returns (uint256 usdcOut) {
                ++settled;
                emit OrderResult(originTx, id, trigger, usdcOut, bytes4(0));
            } catch (bytes memory reason) {
                emit OrderResult(originTx, id, trigger, 0, bytes4(reason));
            }
        }
    }
}
