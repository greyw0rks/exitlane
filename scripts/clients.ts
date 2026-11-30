import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { createPublicClient, createWalletClient, http, isHex, type Abi, type Address, type Chain, type Hex } from "viem";
import { privateKeyToAccount, type LocalAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { lasna, type DeploymentContract } from "../apps/web/lib/protocol";

try { process.loadEnvFile(".env"); }
catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }

export const baseUrl = process.env.BASE_RPC_URL || "https://sepolia.base.org";
export const lasnaUrl = process.env.LASNA_RPC_URL || "https://lasna-rpc.rnk.dev/";

export function client(chain: Chain, url: string, account?: LocalAccount) {
  const transport = http(url, { timeout: 15_000, retryCount: 0 });
  return {
    rpc: createPublicClient({ chain, transport, cacheTime: 0 }),
    wallet: createWalletClient({ chain, account, transport }),
  };
}

export function accountFor(keyName: "BASE_PRIVATE_KEY" | "LASNA_PRIVATE_KEY") {
  const key = process.env[keyName];
  if (!key || !isHex(key) || key.length !== 66) throw new Error("Configure " + keyName + " for your funded testnet wallet in .env.");
  return privateKeyToAccount(key);
}

export const baseRead = () => client(baseSepolia, baseUrl).rpc;
export const lasnaRead = () => client(lasna, lasnaUrl).rpc;

export function artifact(name: string, moduleName = name) {
  const data = JSON.parse(readFileSync("contracts/out/" + moduleName + ".sol/" + name + ".json", "utf8"));
  return { abi: data.abi as Abi, bytecode: data.bytecode.object as Hex, deployed: data.deployedBytecode.object as Hex };
}

export function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

export function saveJson(path: string, data: unknown) {
  writeFileSync(path + ".tmp", JSON.stringify(data, (_key, value) => typeof value === "bigint" ? value.toString() : value, 2) + "\n");
  renameSync(path + ".tmp", path);
}

export async function deploy(
  ctx: ReturnType<typeof client>, account: LocalAccount, name: string, args: readonly unknown[] = [],
  value?: bigint,
): Promise<DeploymentContract> {
  const { abi, bytecode } = artifact(name);
  const hash = await ctx.wallet.deployContract({ account, abi, bytecode, args, value });
  console.log(name, hash);
  const receipt = await ctx.rpc.waitForTransactionReceipt({ hash, confirmations: 1 });
  if (receipt.status !== "success" || !receipt.contractAddress) throw new Error(name + " deployment reverted.");
  if (await ctx.rpc.getCode({ address: receipt.contractAddress }) === undefined) throw new Error(name + " has no deployed bytecode.");
  return { address: receipt.contractAddress, transaction: hash, block: receipt.blockNumber.toString() };
}

export function unitPrice(price: bigint) { return (Number(price) / 1e6).toFixed(2); }
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export function requireAddress<T extends { address: Address }>(contract?: T) {
  if (!contract) throw new Error("Run the ExitLane deployment first.");
  return contract.address;
}
