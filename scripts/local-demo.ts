import { existsSync } from "node:fs";
import { baseSepolia } from "viem/chains";
import { decodeFunctionData, encodeFunctionData, getAddress, hexToBigInt, isHash, parseAbi, parseEther, parseEventLogs, type Address, type Hash, type Hex, type PublicClient, type TransactionReceipt } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import {
  executorAbi, lasna, poolAbi, reactiveSystem, reactorAbi, tokenAbi, vaultAbi, type BaseDeployment, type LasnaDeployment,
} from "../apps/web/lib/protocol";
import { artifact, client, deploy, readJson, requireAddress, saveJson } from "./clients";
import { confirmed, onDestination, runScenario } from "./scenario";

const baseUrl = process.env.EXITLANE_LOCAL_BASE || "http://127.0.0.1:8545";
const lasnaUrl = process.env.EXITLANE_LOCAL_LASNA || "http://127.0.0.1:8546";
for (const value of [baseUrl, lasnaUrl]) {
  if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(value).hostname)) throw new Error("Local demo RPC must be loopback.");
}
const account = mnemonicToAccount("test test test test test test test test test test test junk");
const base = client(baseSepolia, baseUrl, account);
const reactive = client(lasna, lasnaUrl, account);
const manifest = "deployments/demo-local.json";
const seedWeth = parseEther("100");
const seedUsdc = 320_000_000_000n;

const [baseVersion, reactiveVersion, baseId, reactiveId] = await Promise.all([
  base.rpc.request({ method: "web3_clientVersion" }), reactive.rpc.request({ method: "web3_clientVersion" }),
  base.rpc.getChainId(), reactive.rpc.getChainId(),
]);
if (!baseVersion.toLowerCase().includes("anvil") || !reactiveVersion.toLowerCase().includes("anvil") || baseId !== 84532 || reactiveId !== 5318007) {
  throw new Error("Run two local Anvil instances using chain IDs 84532 and 5318007.");
}

async function rpc(endpoint: string, method: string, params: unknown[]) {
  const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const data = await response.json();
  if (!response.ok || data.error) throw new Error(method + ": " + (data.error?.message || response.status));
  return data.result;
}

async function seed() {
  const weth = await deploy(base, account, "MockWETH");
  const usdc = await deploy(base, account, "MockUSDC");
  const pool = await deploy(base, account, "DemoPool", [weth.address, usdc.address]);
  const vault = await deploy(base, account, "ExitVault", [pool.address]);
  await rpc(lasnaUrl, "anvil_setCode", [reactiveSystem, artifact("OmniFixture", "ExitLane.t").deployed]);
  const reactor = await deploy(reactive, account, "ExitReactor", [pool.address, vault.address]);
  const executor = await deploy(base, account, "ExitExecutor", [vault.address, reactiveSystem, reactor.address]);
  await confirmed(base, await base.wallet.writeContract({ account, address: vault.address, abi: vaultAbi,
    functionName: "setExecutor", args: [executor.address] }));
  await confirmed(reactive, await reactive.wallet.writeContract({ account, address: reactor.address, abi: reactorAbi,
    functionName: "setDestination", args: [executor.address] }));
  for (const [asset, amount] of [[weth.address, seedWeth], [usdc.address, seedUsdc]] as const) {
    await confirmed(base, await base.wallet.writeContract({ account, address: asset, abi: tokenAbi, functionName: "mint", args: [account.address, amount] }));
    await confirmed(base, await base.wallet.writeContract({ account, address: asset, abi: tokenAbi, functionName: "approve", args: [pool.address, amount] }));
  }
  await confirmed(base, await base.wallet.writeContract({ account, address: pool.address, abi: poolAbi,
    functionName: "seed", args: [seedWeth, seedUsdc] }));
  const addresses = { base: { chainId: 84532, weth, usdc, pool, vault, executor }, lasna: { chainId: 5318007, reactor } };
  saveJson(manifest, addresses);
  return addresses;
}

const relayAbi = parseAbi([
  "function react((uint256 chainId,address contractAddress,uint256 topic0,uint256 topic1,uint256 topic2,uint256 topic3,bytes data,uint256 blockNumber,uint256 opCode,uint256 blockHash,uint256 txHash,uint256 logIndex) log)",
  "function payload() view returns (bytes)",
]);
const mode = process.argv[2];
const addresses = mode === "--reuse" || mode === "--relay"
  ? readJson<{ base: BaseDeployment; lasna: LasnaDeployment }>(manifest) : await seed();
const ctx = { addresses: addresses.base, account, base };
const reactor = requireAddress(addresses.lasna.reactor);
const executor = requireAddress(addresses.base.executor);

async function impersonate(endpoint: string, rpcClient: PublicClient, to: Address, data: Hex) {
  await rpc(endpoint, "anvil_setBalance", [reactiveSystem, "0x8ac7230489e80000"]);
  await rpc(endpoint, "anvil_impersonateAccount", [reactiveSystem]);
  try {
    const hash = await rpc(endpoint, "eth_sendTransaction", [{ from: reactiveSystem, to, data, gas: "0x16e360" }]) as Hash;
    const receipt = await rpcClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error("Local relay reverted: " + hash);
    return receipt;
  } finally {
    await rpc(endpoint, "anvil_stopImpersonatingAccount", [reactiveSystem]);
  }
}

async function relay(origin: TransactionReceipt) {
  const pool = requireAddress(addresses.base.pool);
  const swap = parseEventLogs({ abi: poolAbi, logs: origin.logs, eventName: "Swap" }).find((event) => getAddress(event.address) === getAddress(pool));
  if (!swap) throw new Error("No registered demo pool swap in " + origin.transactionHash);
  const raw = origin.logs.find((log) => log.logIndex === swap.logIndex)!;
  const reaction = await impersonate(lasnaUrl, reactive.rpc, reactor, encodeFunctionData({
    abi: relayAbi, functionName: "react", args: [{
      chainId: 84532n, contractAddress: pool, topic0: hexToBigInt(raw.topics[0]!),
      topic1: hexToBigInt(raw.topics[1]!), topic2: 0n, topic3: 0n, data: raw.data,
      blockNumber: origin.blockNumber, opCode: 0n, blockHash: hexToBigInt(origin.blockHash),
      txHash: hexToBigInt(origin.transactionHash), logIndex: BigInt(raw.logIndex),
    }],
  }));
  const requested = parseEventLogs({ abi: reactorAbi, logs: reaction.logs, eventName: "ReactionRequested" })
    .find((event) => event.args.originTx === origin.transactionHash);
  if (!requested) throw new Error("Local reactor did not request a callback.");
  const payload = await reactive.rpc.readContract({ address: reactiveSystem, abi: relayAbi, functionName: "payload" });
  const decoded = decodeFunctionData({ abi: executorAbi, data: payload });
  const [, ...args] = decoded.args;
  const callback = await impersonate(baseUrl, base.rpc, executor, encodeFunctionData({ abi: executorAbi, functionName: "onPriceEvent", args: [reactor, ...args] }));
  return { reaction, callback };
}

if (mode === "--relay") {
  const hash = process.argv[3];
  if (!hash || !isHash(hash)) throw new Error("Provide a local origin hash.");
  const pair = await relay(await base.rpc.getTransactionReceipt({ hash }));
  console.log("Local only", { origin: hash, reactive: pair.reaction.transactionHash, callback: pair.callback.transactionHash });
} else if (mode !== "--seed-only") {
  const output = process.argv[3] || "deployments/demo-local-runs.json";
  if (existsSync(output)) throw new Error("Choose a new local evidence output file.");
  const rows = [];
  for (let i = 1; i <= 10; ++i) {
    const scenario = i % 2 ? "stop-loss" : "take-profit";
    const row: Record<string, unknown> = { attempt: i, scenario };
    rows.push(row);
    try {
      const { order, origin, claimBefore } = await runScenario(ctx, scenario, (stage) => Object.assign(row, stage));
      const { reaction, callback } = await relay(origin);
      const destination = await onDestination(ctx, origin.transactionHash, order.args.orderId, origin.blockNumber);
      if (!destination?.settled || destination.receipt.transactionHash !== callback.transactionHash) throw new Error("Sandbox callback did not settle.");
      const claim = await base.rpc.readContract({ address: requireAddress(addresses.base.vault), abi: vaultAbi, functionName: "claimableUsdc", args: [account.address] });
      if (claim - claimBefore !== destination.settled.args.usdcOut) throw new Error("Sandbox did not credit USDC.");
      Object.assign(row, { status: "settled", reactiveTx: reaction.transactionHash, callbackTx: callback.transactionHash,
        callbackGas: callback.gasUsed, usdcOut: destination.settled.args.usdcOut });
    } catch (error) {
      row.status = "failed";
      row.error = error instanceof Error ? error.message.split("\n")[0] : String(error);
      process.exitCode = 1;
    }
    saveJson(output, { mode: "Anvil simulation with a local relay fixture", timing: "No network latency measured.", attempts: rows });
    console.log(i, scenario, row.status, row.callbackTx ?? row.error);
  }
}
