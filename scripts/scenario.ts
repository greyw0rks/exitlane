import { getAddress, isAddressEqual, maxUint256, parseEther, parseEventLogs, type Address, type Hash, type Hex } from "viem";
import type { LocalAccount } from "viem/accounts";
import { poolAbi, tokenAbi, vaultAbi, type BaseDeployment } from "../apps/web/lib/protocol";
import { client, requireAddress } from "./clients";

export type Scenario = "stop-loss" | "take-profit";
export type BaseContext = { addresses: BaseDeployment; account: LocalAccount; base: ReturnType<typeof client> };

export async function runScenario(ctx: BaseContext, scenario: Scenario, onStage: (stage: Record<string, unknown>) => void) {
  const { addresses, account, base } = ctx;
  const pool = requireAddress(addresses.pool);
  const vault = requireAddress(addresses.vault);
  const weth = requireAddress(addresses.weth);
  const usdc = requireAddress(addresses.usdc);
  const wethIn = scenario === "stop-loss";

  const [price, [wethReserve, usdcReserve], claimBefore] = await Promise.all([
    base.rpc.readContract({ address: pool, abi: poolAbi, functionName: "getSpotPrice" }),
    base.rpc.readContract({ address: pool, abi: poolAbi, functionName: "getReserves" }),
    base.rpc.readContract({ address: vault, abi: vaultAbi, functionName: "claimableUsdc", args: [account.address] }),
  ]);
  const amount = parseEther("0.1");
  const tradeAmount = (wethIn ? wethReserve : usdcReserve) / 45n;
  const tradeAsset = wethIn ? weth : usdc;
  const balance = await base.rpc.readContract({ address: weth, abi: tokenAbi, functionName: "balanceOf", args: [account.address] });
  const needed = amount + (wethIn ? tradeAmount : 0n);
  if (balance < needed) await confirmed(base, await base.wallet.writeContract({
    account, address: weth, abi: tokenAbi, functionName: "mint", args: [account.address, needed - balance],
  }));
  if (!wethIn) {
    const funds = await base.rpc.readContract({ address: usdc, abi: tokenAbi, functionName: "balanceOf", args: [account.address] });
    if (funds < tradeAmount) await confirmed(base, await base.wallet.writeContract({
      account, address: usdc, abi: tokenAbi, functionName: "mint", args: [account.address, tradeAmount - funds],
    }));
  }
  for (const [asset, spender, needed] of [[weth, vault, amount], [tradeAsset, pool, tradeAmount]] as const) {
    const allowance = await base.rpc.readContract({ address: asset, abi: tokenAbi, functionName: "allowance", args: [account.address, spender] });
    if (allowance < needed) await confirmed(base, await base.wallet.writeContract({
      account, address: asset, abi: tokenAbi, functionName: "approve", args: [spender, maxUint256],
    }));
  }
  await confirmed(base, await base.wallet.writeContract({ account, address: vault, abi: vaultAbi, functionName: "deposit", args: [amount] }));

  const stop = wethIn ? price * 9700n / 10_000n : 0n;
  const take = wethIn ? 0n : price * 10_300n / 10_000n;
  const entryQuote = await base.rpc.readContract({ address: pool, abi: poolAbi, functionName: "quoteExactIn", args: [true, amount] });
  const minOut = entryQuote * 9400n / 10_000n;
  const creation = await confirmed(base, await base.wallet.writeContract({
    account, address: vault, abi: vaultAbi, functionName: "createOrder", args: [amount, stop, take, minOut],
  }));
  const order = parseEventLogs({ abi: vaultAbi, logs: creation.logs, eventName: "OrderCreated" })
    .find((event) => isAddressEqual(event.address, vault));
  if (!order) throw new Error("Order creation receipt is missing OrderCreated.");
  onStage({ orderId: order.args.orderId, orderTx: creation.transactionHash, stop, take, minOut, beforePrice: price });
  const quote = await base.rpc.readContract({ address: pool, abi: poolAbi, functionName: "quoteExactIn", args: [wethIn, tradeAmount] });
  const originHash = await base.wallet.writeContract({
    account, address: pool, abi: poolAbi, functionName: "swapExactIn", args: [wethIn, tradeAmount, quote * 99n / 100n],
  });
  onStage({ originTx: originHash });
  const origin = await confirmed(base, originHash);
  const log = parseEventLogs({ abi: poolAbi, logs: origin.logs, eventName: "Swap" })
    .find((event) => isAddressEqual(event.address, pool));
  if (!log) throw new Error("Origin receipt is missing the pool Swap event.");
  onStage({ originBlock: origin.blockNumber, originTimestamp: log.args.timestamp, originGas: origin.gasUsed,
    originGasPrice: origin.effectiveGasPrice, originLogIndex: log.logIndex, sequence: log.args.sequence, originPrice: log.args.price });
  if (wethIn ? log.args.price > stop : log.args.price < take) throw new Error("Pool move missed the threshold.");
  return { order, origin, log, claimBefore };
}

export async function confirmed(ctx: ReturnType<typeof client>, hash: Hash) {
  const receipt = await ctx.rpc.waitForTransactionReceipt({ hash, timeout: 90_000 });
  if (receipt.status !== "success") throw new Error("Reverted " + hash);
  return receipt;
}

export async function onDestination(ctx: BaseContext, originTx: Hash, orderId: bigint, block: bigint) {
  const { executorAbi } = await import("../apps/web/lib/protocol");
  const executor = requireAddress(ctx.addresses.executor);
  const vault = requireAddress(ctx.addresses.vault);
  const maxBlock = await ctx.base.rpc.getBlockNumber();
  const callbacks = await ctx.base.rpc.getContractEvents({
    address: executor, abi: executorAbi, eventName: "PriceHandled", strict: true,
    args: { originTx }, fromBlock: block, toBlock: maxBlock,
  });
  const entry = callbacks.find((log) => log.args.outcome !== 1) ?? callbacks[0];
  if (!entry) return;
  const receipt = await ctx.base.rpc.getTransactionReceipt({ hash: entry.transactionHash });
  const settled = parseEventLogs({ abi: vaultAbi, logs: receipt.logs, eventName: "ExitSettled" })
    .find((item) => isAddressEqual(item.address, vault) && item.args.orderId === orderId && isAddressEqual(item.args.owner, ctx.account.address));
  const signal = parseEventLogs({ abi: executorAbi, logs: receipt.logs, eventName: "OrderResult" })
    .find((item) => isAddressEqual(item.address, executor) && item.args.originTx === originTx && item.args.orderId === orderId);
  const timestamp = (await ctx.base.rpc.getBlock({ blockNumber: entry.blockNumber })).timestamp;
  return { entry, receipt, settled, signal, timestamp };
}
