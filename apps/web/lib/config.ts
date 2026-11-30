import { createPublicClient, http } from "viem";
import { baseSepolia } from "viem/chains";
import baseDeployment from "../../../deployments/base-sepolia.json";
import lasnaDeployment from "../../../deployments/lasna.json";
import { lasna, type BaseDeployment, type LasnaDeployment } from "./protocol";

export const isLocal = process.env.NEXT_PUBLIC_EXITLANE_LOCAL === "1";
const config = process.env.NEXT_PUBLIC_EXITLANE_LOCAL_CONFIG;
const local = isLocal && config ? JSON.parse(config) as { base: BaseDeployment; lasna: LasnaDeployment } : undefined;
const base: BaseDeployment = local?.base ?? baseDeployment;
const reactive: LasnaDeployment = local?.lasna ?? lasnaDeployment;

export const baseRpc = process.env.NEXT_PUBLIC_BASE_RPC_URL || "https://sepolia.base.org";
export const lasnaRpc = process.env.NEXT_PUBLIC_LASNA_RPC_URL || lasna.rpcUrls.default.http[0];
export const baseChain = isLocal
  ? { ...baseSepolia, name: "Local Base Sepolia", rpcUrls: { default: { http: [baseRpc] } } }
  : baseSepolia;
export const baseClient = createPublicClient({ chain: baseChain, transport: http(baseRpc, { timeout: 12_000 }) });
export const lasnaClient = createPublicClient({ chain: lasna, transport: http(lasnaRpc, { timeout: 12_000 }) });
export const contracts = base.weth && base.usdc && base.pool && base.vault && base.executor && reactive.reactor
  ? { weth: base.weth, usdc: base.usdc, pool: base.pool, vault: base.vault, executor: base.executor, reactor: reactive.reactor }
  : undefined;

export const networkLabel = isLocal ? "Local simulation" : "Base Sepolia";
