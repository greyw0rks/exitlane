"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { parseEventLogs, type Hash } from "viem";
import { useAccount, useWalletClient } from "wagmi";
import { baseClient, baseChain, contracts } from "@/lib/config";
import { poolAbi, tokenAbi, vaultAbi } from "@/lib/protocol";

export type Position = {
  id: string; amount: bigint; stop: bigint; take: bigint; status: string; minOut: bigint;
};

export function useLane() {
  const { address, chainId } = useAccount();
  const { data: wallet } = useWalletClient();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState("");
  const [message, setMessage] = useState<{ label: string; error?: boolean; hash?: Hash }>();
  const market = useQuery({
    queryKey: ["market"],
    enabled: Boolean(contracts),
    refetchInterval: 5_000,
    queryFn: async () => {
      const { pool } = contracts!;
      const [price, reserves, head, seedReceipt] = await Promise.all([
        baseClient.readContract({ address: pool.address, abi: poolAbi, functionName: "getSpotPrice" }),
        baseClient.readContract({ address: pool.address, abi: poolAbi, functionName: "getReserves" }),
        baseClient.getBlockNumber(),
        baseClient.getTransactionReceipt({ hash: pool.transaction }),
      ]);
      const floor = BigInt(pool.block);
      const logs = await baseClient.getContractEvents({
        address: pool.address, abi: poolAbi, eventName: "Swap", strict: true,
        fromBlock: head > floor + 2_000n ? head - 2_000n : floor, toBlock: head,
      });
      const points = logs.map((log) => ({ timestamp: Number(log.args.timestamp), price: Number(log.args.price) / 1e6 }));
      if (!points.length && price) {
        const block = await baseClient.getBlock({ blockNumber: seedReceipt.blockNumber });
        points.push({ timestamp: Number(block.timestamp), price: Number(price) / 1e6 });
      }
      return { price, reserves, points };
    },
  });
  const account = useQuery({
    queryKey: ["account", address],
    enabled: Boolean(address && contracts),
    refetchInterval: 5_000,
    queryFn: async () => {
      const { vault, weth } = contracts!;
      const owner = address!;
      const [available, reserved, claimable, walletWeth, created] = await Promise.all([
        baseClient.readContract({ address: vault.address, abi: vaultAbi, functionName: "availableWeth", args: [owner] }),
        baseClient.readContract({ address: vault.address, abi: vaultAbi, functionName: "reservedWeth", args: [owner] }),
        baseClient.readContract({ address: vault.address, abi: vaultAbi, functionName: "claimableUsdc", args: [owner] }),
        baseClient.readContract({ address: weth.address, abi: tokenAbi, functionName: "balanceOf", args: [owner] }),
        baseClient.getContractEvents({ address: vault.address, abi: vaultAbi, eventName: "OrderCreated", strict: true,
          args: { owner }, fromBlock: BigInt(vault.block), toBlock: "latest" }),
      ]);
      const orders: Position[] = await Promise.all(created.slice(-30).reverse().map(async ({ args }) => {
        const [, amount, stop, take, minOut,, deadline, status] = await baseClient.readContract({
          address: vault.address, abi: vaultAbi, functionName: "orders", args: [args.orderId],
        });
        const expired = status === 1 && deadline < BigInt(Math.floor(Date.now() / 1000));
        return { id: args.orderId.toString(), amount, stop, take, minOut, status: expired ? "Expired" : ["", "Armed", "Executed", "Cancelled"][status] };
      }));
      return { available, reserved, claimable, walletWeth, orders };
    },
  });

  async function transact(label: string, task: () => Promise<Hash>) {
    if (pending) return;
    setPending(label);
    setMessage(undefined);
    try {
      const hash = await task();
      setMessage({ label: "Waiting for confirmation", hash });
      const receipt = await baseClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("The transaction reverted.");
      setMessage({ label: label + " confirmed", hash: receipt.transactionHash });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["account"] }),
        queryClient.invalidateQueries({ queryKey: ["market"] }),
        queryClient.invalidateQueries({ queryKey: ["executions"] }),
      ]);
      return receipt;
    } catch (error) {
      const detail = error as { shortMessage?: string; message?: string };
      setMessage({ label: detail.shortMessage || detail.message || "Transaction failed.", error: true });
    } finally {
      setPending("");
    }
  }

  function requireWallet() {
    if (!wallet || !address || chainId !== baseChain.id || !contracts) throw new Error("Connect a wallet on Base Sepolia.");
    return { wallet, address, contracts };
  }

  const mint = () => transact("Mock WETH mint", () => {
    const ctx = requireWallet();
    return ctx.wallet.writeContract({ address: ctx.contracts.weth.address, abi: tokenAbi, functionName: "mint",
      args: [ctx.address, 5n * 10n ** 18n] });
  });
  const deposit = (amount: bigint) => transact("Deposit", async () => {
    const ctx = requireWallet();
    const weth = ctx.contracts.weth.address;
    const vault = ctx.contracts.vault.address;
    const allowance = await baseClient.readContract({ address: weth, abi: tokenAbi, functionName: "allowance", args: [ctx.address, vault] });
    if (allowance < amount) {
      const hash = await ctx.wallet.writeContract({ address: weth, abi: tokenAbi, functionName: "approve", args: [vault, amount] });
      const receipt = await baseClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("Token approval reverted.");
    }
    return ctx.wallet.writeContract({ address: vault, abi: vaultAbi, functionName: "deposit", args: [amount] });
  });
  const create = (amount: bigint, stop: bigint, take: bigint, min: bigint) =>
    transact("Protection order", () => {
      const ctx = requireWallet();
      return ctx.wallet.writeContract({ address: ctx.contracts.vault.address, abi: vaultAbi,
        functionName: "createOrder", args: [amount, stop, take, min] });
    });
  const cancel = (id: bigint) => transact("Cancellation", () => {
    const ctx = requireWallet();
    return ctx.wallet.writeContract({ address: ctx.contracts.vault.address, abi: vaultAbi,
      functionName: "cancelOrder", args: [id] });
  });
  const withdraw = (amount: bigint, usdc: boolean) => transact("Withdrawal", () => {
    const ctx = requireWallet();
    return ctx.wallet.writeContract({ address: ctx.contracts.vault.address, abi: vaultAbi,
      functionName: usdc ? "withdrawUsdc" : "withdraw", args: [amount] });
  });

  async function moveMarket(wethIn: boolean, amount: bigint) {
    const receipt = await transact(wethIn ? "Pool sell" : "Pool buy", async () => {
      const ctx = requireWallet();
      const pool = ctx.contracts.pool.address;
      const asset = wethIn ? ctx.contracts.weth.address : ctx.contracts.usdc.address;
      const balance = await baseClient.readContract({ address: asset, abi: tokenAbi, functionName: "balanceOf", args: [ctx.address] });
      if (balance < amount) {
        const hash = await ctx.wallet.writeContract({ address: asset, abi: tokenAbi, functionName: "mint", args: [ctx.address, amount - balance] });
        if ((await baseClient.waitForTransactionReceipt({ hash })).status !== "success") throw new Error("Mock mint reverted.");
      }
      const allowance = await baseClient.readContract({ address: asset, abi: tokenAbi, functionName: "allowance", args: [ctx.address, pool] });
      if (allowance < amount) {
        const hash = await ctx.wallet.writeContract({ address: asset, abi: tokenAbi, functionName: "approve", args: [pool, amount] });
        if ((await baseClient.waitForTransactionReceipt({ hash })).status !== "success") throw new Error("Token approval reverted.");
      }
      const quote = await baseClient.readContract({ address: pool, abi: poolAbi, functionName: "quoteExactIn", args: [wethIn, amount] });
      if (quote < 2n) throw new Error("The trade amount is too small for this pool.");
      return ctx.wallet.writeContract({ address: pool, abi: poolAbi, functionName: "swapExactIn", args: [wethIn, amount, quote * 9900n / 10000n] });
    });
    if (receipt && parseEventLogs({ abi: poolAbi, logs: receipt.logs, eventName: "Swap" }).length) return receipt.transactionHash;
  }

  return { connected: Boolean(address && chainId === baseChain.id), address, market, account, pending, message,
    mint, deposit, create, cancel, withdraw, moveMarket };
}

export type Lane = ReturnType<typeof useLane>;
