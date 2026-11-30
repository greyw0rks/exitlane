import { baseSepolia } from "viem/chains";
import { isAddressEqual, parseEther, zeroAddress } from "viem";
import {
  callbackProxy, fundingAbi, lasna, poolAbi, reactiveSystem, reactorAbi, tokenAbi, vaultAbi,
  type BaseDeployment, type LasnaDeployment,
} from "../apps/web/lib/protocol";
import { accountFor, baseUrl, client, deploy, lasnaUrl, readJson, saveJson } from "./clients";

const basePath = "deployments/base-sepolia.json";
const lasnaPath = "deployments/lasna.json";
const baseAccount = accountFor("BASE_PRIVATE_KEY");
const lasnaAccount = accountFor("LASNA_PRIVATE_KEY");
const base = client(baseSepolia, baseUrl, baseAccount);
const reactive = client(lasna, lasnaUrl, lasnaAccount);

const [baseId, lasnaId, proxyCode, systemCode, baseBalance, lasnaBalance] = await Promise.all([
  base.rpc.getChainId(), reactive.rpc.getChainId(), base.rpc.getCode({ address: callbackProxy }),
  reactive.rpc.getCode({ address: reactiveSystem }), base.rpc.getBalance({ address: baseAccount.address }),
  reactive.rpc.getBalance({ address: lasnaAccount.address }),
]);
if (baseId !== 84532 || lasnaId !== 5318007 || !proxyCode || proxyCode === "0x" || !systemCode || systemCode === "0x") {
  throw new Error("Unexpected network or missing Reactive infrastructure. Check RPC configuration.");
}
const baseCredit = parseEther(process.env.EXITLANE_BASE_RESERVES || "0.002");
const lasnaCredit = parseEther(process.env.EXITLANE_LASNA_RESERVES || "1");
if (baseBalance <= baseCredit || lasnaBalance <= lasnaCredit) {
  throw new Error("Fund both deployers above the configured reserves so the wallets can also pay deployment gas.");
}
const addresses = readJson<BaseDeployment>(basePath);
const lasnaAddresses = readJson<LasnaDeployment>(lasnaPath);
if (addresses.chainId !== baseId || lasnaAddresses.chainId !== lasnaId) throw new Error("Deployment manifests have incorrect chain IDs.");
for (const contract of [addresses.weth, addresses.usdc, addresses.pool, addresses.vault, addresses.executor]) {
  if (contract && !await base.rpc.getCode({ address: contract.address })) throw new Error("Base manifest references missing code.");
}
if (lasnaAddresses.reactor && !await reactive.rpc.getCode({ address: lasnaAddresses.reactor.address })) throw new Error("Lasna manifest references missing code.");

for (const [key, name] of [["weth", "MockWETH"], ["usdc", "MockUSDC"], ["pool", "DemoPool"], ["vault", "ExitVault"]] as const) {
  if (addresses[key]) continue;
  const args = key === "pool" ? [addresses.weth!.address, addresses.usdc!.address] : key === "vault" ? [addresses.pool!.address] : [];
  addresses[key] = await deploy(base, baseAccount, name, args);
  saveJson(basePath, addresses);
}

const { weth, usdc, pool, vault } = addresses as Required<BaseDeployment>;
if (!lasnaAddresses.reactor) {
  lasnaAddresses.reactor = await deploy(reactive, lasnaAccount, "ExitReactor", [pool.address, vault.address]);
  saveJson(lasnaPath, lasnaAddresses);
}
const reactor = lasnaAddresses.reactor.address;
if (!addresses.executor) {
  addresses.executor = await deploy(base, baseAccount, "ExitExecutor", [vault.address, callbackProxy, reactor]);
  saveJson(basePath, addresses);
}
const executor = addresses.executor.address;

async function confirm(ctx: typeof base, hash: `0x${string}`) {
  const receipt = await ctx.rpc.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error("Transaction reverted: " + hash);
  console.log("Confirmed", hash);
}

const existingExecutor = await base.rpc.readContract({ address: vault.address, abi: vaultAbi, functionName: "executor" });
if (existingExecutor === zeroAddress) await confirm(base, await base.wallet.writeContract({
  account: baseAccount, address: vault.address, abi: vaultAbi, functionName: "setExecutor", args: [executor],
}));
else if (!isAddressEqual(existingExecutor, executor)) throw new Error("Vault is bound to a different executor.");

if (await base.rpc.readContract({ address: pool.address, abi: poolAbi, functionName: "getSpotPrice" }) === 0n) {
  for (const [address, amount] of [[weth.address, parseEther("100")], [usdc.address, 320_000_000_000n]] as const) {
    const balance = await base.rpc.readContract({ address, abi: tokenAbi, functionName: "balanceOf", args: [baseAccount.address] });
    if (balance < amount) await confirm(base, await base.wallet.writeContract({
      account: baseAccount, address, abi: tokenAbi, functionName: "mint", args: [baseAccount.address, amount - balance],
    }));
    await confirm(base, await base.wallet.writeContract({ account: baseAccount, address, abi: tokenAbi, functionName: "approve", args: [pool.address, amount] }));
  }
  await confirm(base, await base.wallet.writeContract({
    account: baseAccount, address: pool.address, abi: poolAbi, functionName: "seed", args: [parseEther("100"), 320_000_000_000n],
  }));
}

for (const item of [
  { ctx: base, account: baseAccount, provider: callbackProxy, target: executor, credit: baseCredit },
  { ctx: reactive, account: lasnaAccount, provider: reactiveSystem, target: reactor, credit: lasnaCredit },
]) {
  const { ctx, account, provider, target, credit } = item;
  const [reserved, debt] = await Promise.all(["reserves", "debt"].map((functionName) => ctx.rpc.readContract({
    address: provider, abi: fundingAbi, functionName: functionName as "reserves" | "debt", args: [target],
  })));
  if (reserved < credit || debt) await confirm(ctx, await ctx.wallet.writeContract({
    account, address: provider, abi: fundingAbi, functionName: "depositTo", args: [target], value: debt + credit - reserved,
  }));
}

const existingDestination = await reactive.rpc.readContract({ address: reactor, abi: reactorAbi, functionName: "destination" });
if (existingDestination === zeroAddress) await confirm(reactive, await reactive.wallet.writeContract({
  account: lasnaAccount, address: reactor, abi: reactorAbi, functionName: "setDestination", args: [executor],
}));
else if (!isAddressEqual(existingDestination, executor)) throw new Error("The reactor is bound to a different destination.");
console.log("Ready", { pool: pool.address, vault: vault.address, executor, reactor });
