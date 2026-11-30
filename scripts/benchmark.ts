import { existsSync } from "node:fs";
import { baseSepolia } from "viem/chains";
import { type Hash, type Hex, zeroHash } from "viem";
import {
  fundingAbi, lasna, reactiveSystem, reactorAbi, vaultAbi, type BaseDeployment, type LasnaDeployment,
} from "../apps/web/lib/protocol";
import { accountFor, baseUrl, client, lasnaUrl, readJson, requireAddress, saveJson, sleep } from "./clients";
import { confirmed, onDestination, runScenario, type Scenario } from "./scenario";

const count = Number(process.argv[2] || "10");
const file = process.argv[3] || "deployments/benchmark-testnet.json";
if (!Number.isSafeInteger(count) || count < 1 || count > 50) throw new Error("Specify 1–50 scenario attempts.");
if (existsSync(file)) throw new Error("Choose a new output file to preserve earlier benchmark evidence.");

const account = accountFor("BASE_PRIVATE_KEY");
const ctx = { account, addresses: readJson<BaseDeployment>("deployments/base-sepolia.json"), base: client(baseSepolia, baseUrl, account) };
const lasnaClient = client(lasna, lasnaUrl).rpc;
const reactor = requireAddress(readJson<LasnaDeployment>("deployments/lasna.json").reactor);
requireAddress(ctx.addresses.executor);
if (await ctx.base.rpc.getChainId() !== 84532 || await lasnaClient.getChainId() !== 5318007) throw new Error("Benchmark requires Base Sepolia and Lasna.");

type Row = {
  attempt: number; scenario: Scenario; status: "pending" | "settled" | "failed"; latencySeconds?: number; error?: string;
} & Record<string, unknown>;
const rows: Row[] = [];

function record() {
  const values = rows.flatMap((row) => row.status === "settled" && row.latencySeconds !== undefined ? [row.latencySeconds] : []).sort((a, b) => a - b);
  const median = values.length ? (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2 : null;
  saveJson(file, {
    mode: "Base Sepolia / Reactive Lasna", timing: "Receipt block timestamps (integer seconds).",
    attempted: rows.length, settled: rows.filter((row) => row.status === "settled").length,
    failed: rows.filter((row) => row.status === "failed").length,
    median, p95: values[Math.ceil(values.length * .95) - 1] ?? null,
    min: values[0] ?? null, max: values.at(-1) ?? null, attempts: rows,
  });
}

for (let attempt = 1; attempt <= count; ++attempt) {
  const scenario = attempt % 2 ? "stop-loss" : "take-profit";
  const row: Row = { attempt, scenario, status: "pending" };
  rows.push(row);
  record();
  try {
    const fromBlock = await lasnaClient.getBlockNumber();
    const { order, origin, log, claimBefore } = await runScenario(ctx, scenario, (stage) => { Object.assign(row, stage); record(); });
    const timeout = Date.now() + 130_000;
    let reactionHash: Hash | undefined;
    while (Date.now() < timeout) {
      if (!reactionHash) {
        try {
          const lasnaHead = await lasnaClient.getBlockNumber();
          const reactions = await lasnaClient.getContractEvents({ address: reactor, abi: reactorAbi, eventName: "ReactionRequested", strict: true,
            args: { originTx: origin.transactionHash, sequence: log.args.sequence }, fromBlock, toBlock: lasnaHead });
          if (reactions[0]) {
            const reaction = await lasnaClient.getTransactionReceipt({ hash: reactions[0].transactionHash });
            reactionHash = reaction.transactionHash;
            row.reactiveTx = reactionHash;
            row.reactiveGas = reaction.gasUsed;
            row.reactiveGasPrice = reaction.effectiveGasPrice;
            row.reactiveTimestamp = (await lasnaClient.getBlock({ blockNumber: reaction.blockNumber })).timestamp;
            row.detectionSeconds = Number(row.reactiveTimestamp as bigint) - Number(log.args.timestamp);
            delete row.reactiveTraceError;
          }
        } catch (error) {
          row.reactiveTraceError = error instanceof Error ? error.message.split("\n")[0] : String(error);
        }
      }
      const destination = await onDestination(ctx, origin.transactionHash, order.args.orderId, origin.blockNumber);
      if (destination) {
        row.callbackTx = destination.receipt.transactionHash;
        row.callbackTimestamp = destination.timestamp;
        row.callbackGas = destination.receipt.gasUsed;
        row.callbackGasPrice = destination.receipt.effectiveGasPrice;
        row.callbackOutcome = destination.entry.args.outcome;
        if (row.reactiveTimestamp) row.callbackSeconds = Number(destination.timestamp) - Number(row.reactiveTimestamp);
        if (!destination.settled) throw new Error("Callback recorded without settling the order" + (destination.signal ? " (" + destination.signal.args.revertSelector + ")" : "."));
        const claim = await ctx.base.rpc.readContract({ address: requireAddress(ctx.addresses.vault), abi: vaultAbi, functionName: "claimableUsdc", args: [account.address] });
        if (claim - claimBefore < destination.settled.args.usdcOut) throw new Error("Expected USDC credit was missing.");
        row.usdcOut = destination.settled.args.usdcOut;
        row.latencySeconds = Number(destination.timestamp - log.args.timestamp);
        if (!reactionHash) row.reactiveTraceError ||= "Lasna receipt missing by callback inclusion.";
        row.status = "settled";
        break;
      }
      if (reactionHash) {
        let failure: { hash: Hash; error: Hex } | undefined;
        try {
          const records = await lasnaClient.readContract({ address: reactiveSystem, abi: fundingAbi,
            functionName: "getCallbacks", args: [BigInt(reactionHash)] });
          const record = records.find((item) => item[1].toLowerCase() === reactor.toLowerCase() && item[3] === 84532n && item[5] !== "0x");
          if (record) failure = { hash: record[4] ? ("0x" + record[4].toString(16).padStart(64, "0")) as Hash : zeroHash, error: record[5] };
        } catch (error) {
          row.deliveryTraceError = error instanceof Error ? error.message.split("\n")[0] : String(error);
        }
        if (failure) {
          row.callbackTx = failure.hash === zeroHash ? null : failure.hash;
          throw new Error("Reactive recorded a delivery failure: " + failure.error);
        }
      }
      record();
      await sleep(1_500);
    }
    if (row.status !== "settled") throw new Error("Timed out waiting for an eligible order to settle.");
  } catch (error) {
    row.status = "failed";
    row.error = error instanceof Error ? error.message.split("\n")[0] : String(error);
    if (typeof row.orderId === "bigint") {
      try {
        const vault = requireAddress(ctx.addresses.vault);
        const order = await ctx.base.rpc.readContract({ address: vault, abi: vaultAbi, functionName: "orders", args: [row.orderId] });
        if (order[7] === 1) row.cleanupTx = (await confirmed(ctx.base, await ctx.base.wallet.writeContract({
          account, address: vault, abi: vaultAbi, functionName: "cancelOrder", args: [row.orderId],
        }))).transactionHash;
      } catch (cleanupError) {
        row.cleanupError = cleanupError instanceof Error ? cleanupError.message.split("\n")[0] : String(cleanupError);
      }
    }
  }
  record();
  console.log("#" + attempt, scenario, row.status, row.latencySeconds ?? row.error ?? "");
}
if (rows.some((row) => row.status !== "settled")) process.exitCode = 1;
