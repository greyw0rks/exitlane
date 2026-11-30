"use client";

import { queryOptions, useQueries, useQuery } from "@tanstack/react-query";
import { Activity, ArrowDownRight, ArrowRight, ArrowUpRight, Check, Clock3, FlaskConical, Radio, Timer } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { isHash, parseEventLogs, type Hash } from "viem";
import { TransactionStatus } from "./dashboard";
import { useLane } from "@/hooks/use-lane";
import { baseClient, contracts, isLocal, lasnaClient } from "@/lib/config";
import { atomic, shortHash, token, usd } from "@/lib/numbers";
import { baseExplorer, executorAbi, fundingAbi, lasnaExplorer, poolAbi, reactiveSystem, reactorAbi } from "@/lib/protocol";

async function getTrace(hash: Hash) {
  const { pool, vault, reactor, executor } = contracts!;
  const receipt = await baseClient.getTransactionReceipt({ hash });
  const origin = parseEventLogs({ abi: poolAbi, eventName: "Swap", logs: receipt.logs })
    .find((log) => log.address.toLowerCase() === pool.address.toLowerCase() && log.args.trader.toLowerCase() !== vault.address.toLowerCase());
  if (!origin) throw new Error("The transaction contains no external ExitLane pool swap.");
  const originAt = Number(origin.args.timestamp);
  const baseHead = await baseClient.getBlockNumber();
  const baseEnd = baseHead < receipt.blockNumber + 1_200n ? baseHead : receipt.blockNumber + 1_200n;
  const callbacks = await baseClient.getContractEvents({
    address: executor.address, abi: executorAbi, eventName: "PriceHandled", strict: true,
    args: { originTx: hash, sequence: origin.args.sequence }, fromBlock: receipt.blockNumber, toBlock: baseEnd,
  });
  const callback = callbacks.find((log) => log.args.outcome !== 1) ?? callbacks[0];
  const callbackAt = callback ? Number((await baseClient.getBlock({ blockNumber: callback.blockNumber })).timestamp) : undefined;

  let reaction: { hash: Hash; timestamp: number } | undefined;
  let delivery: { hash: Hash; error: boolean } | undefined;
  let traceWarning = "";
  try {
    const head = await lasnaClient.getBlock({ blockTag: "latest" });
    let low = BigInt(reactor.block);
    let high = head.number;
    while (low < high) {
      const midpoint = (low + high) / 2n;
      const block = await lasnaClient.getBlock({ blockNumber: midpoint, includeTransactions: false });
      if (Number(block.timestamp) < originAt - 15) low = midpoint + 1n;
      else high = midpoint;
    }
    const end = low + 450n < head.number ? low + 450n : head.number;
    const reactions = await lasnaClient.getContractEvents({
      address: reactor.address, abi: reactorAbi, eventName: "ReactionRequested", strict: true,
      args: { originTx: hash, sequence: origin.args.sequence }, fromBlock: low, toBlock: end,
    });
    if (reactions[0]) {
      const log = reactions[0];
      reaction = { hash: log.transactionHash, timestamp: Number((await lasnaClient.getBlock({ blockNumber: log.blockNumber })).timestamp) };
      if (!isLocal) {
        const result = await lasnaClient.readContract({ address: reactiveSystem, abi: fundingAbi, functionName: "getCallbacks", args: [BigInt(log.transactionHash)] });
        const posted = result.find((item) => item[1].toLowerCase() === reactor.address.toLowerCase() && item[3] === 84532n && item[4]);
        if (posted) delivery = { hash: ("0x" + posted[4].toString(16).padStart(64, "0")) as Hash, error: posted[5] !== "0x" };
      }
    }
  } catch {
    traceWarning = "Lasna trace data is temporarily unavailable. Destination receipts can still be inspected.";
  }
  const orderResults = callback ? await baseClient.getContractEvents({
    address: executor.address, abi: executorAbi, eventName: "OrderResult", strict: true,
    args: { originTx: hash }, fromBlock: callback.blockNumber, toBlock: callback.blockNumber,
  }) : [];

  return { origin, originAt, callback, callbackAt, reaction, delivery, traceWarning, orderResults };
}

function traceOptions(hash: Hash) {
  return queryOptions({
    queryKey: ["executions", hash],
    queryFn: () => getTrace(hash),
    refetchInterval: (query) => query.state.data?.callback && query.state.data?.reaction ? false : 5_000,
  });
}

export function ExecutionMonitor() {
  return <Suspense fallback={<p className="notice">Loading execution monitor…</p>}><ExecutionContent /></Suspense>;
}

function ExecutionContent() {
  const selected = useSearchParams().get("origin") ?? "";
  const [input, setInput] = useState(selected);
  const router = useRouter();
  const recent = useQuery({
    queryKey: ["executions", "recent"],
    enabled: Boolean(contracts),
    refetchInterval: 7_000,
    queryFn: async () => {
      const { executor } = contracts!;
      const head = await baseClient.getBlockNumber();
      const start = BigInt(executor.block);
      const logs = await baseClient.getContractEvents({
        address: executor.address, abi: executorAbi, eventName: "PriceHandled", strict: true,
        fromBlock: head > start + 2_000n ? head - 2_000n : start, toBlock: head,
      });
      return logs.reverse().slice(0, 18);
    },
  });
  const trace = useQuery({ ...traceOptions(selected as Hash), enabled: Boolean(contracts && isHash(selected)) });
  const data = trace.data;
  const callbackTx = data?.callback?.transactionHash ?? data?.delivery?.hash;
  const settled = Number(data?.callback?.args.settled ?? 0n);
  const endToEnd = data?.callbackAt === undefined ? undefined : data.callbackAt - data.originAt;
  const stages = [
    { name: "Origin swap", network: "Base Sepolia", hash: data?.origin.transactionHash, timestamp: data?.originAt, explorer: baseExplorer, icon: Radio },
    { name: "Reactive execution", network: "Lasna", hash: data?.reaction?.hash, timestamp: data?.reaction?.timestamp, explorer: lasnaExplorer, icon: Activity },
    { name: "Callback delivery", network: "Base Sepolia", hash: callbackTx, timestamp: data?.callbackAt, explorer: baseExplorer, icon: Check },
  ];

  return <>
    <div className="view-head"><div><h1>Execution monitor</h1><p>Follow a pool swap through Reactive Omni to the vault.</p></div></div>
    <section className="panel search-panel">
      <form onSubmit={(event) => {
        event.preventDefault();
        const hash = input.trim();
        if (isHash(hash)) router.replace("/activity?origin=" + hash);
      }}>
        <label className="field"><span>Origin transaction hash</span><span className="input-shell"><input className="mono" value={input} onChange={(event) => setInput(event.target.value)} placeholder="0x…" /></span></label>
        <button className="button primary" disabled={!contracts || !isHash(input.trim())}>Inspect transaction <ArrowRight size={16} /></button>
      </form>
      {!contracts && <p className="notice">The execution monitor will populate when a testnet deployment is configured.</p>}
    </section>
    <section className="panel trace-panel">
      <div className="section-head"><div><h2>Event to settlement</h2><p>{data ? usd(Number(data.origin.args.price) / 1e6) + " at the origin swap" : "Inspect an origin transaction to see its trace."}</p></div>
      {!isLocal && endToEnd !== undefined && <span className="mode-label"><Timer size={15} />{endToEnd} s · block time</span>}</div>
      <div className="stages">{stages.map(({ name, network, hash, timestamp, explorer, icon: Icon }) =>
        <div key={name} className="stage"><span className={"stage-icon" + (hash ? " complete" : "")}><Icon size={18} /></span>
          <div><h3>{name}</h3><p>{network}</p>
          {hash && !isLocal ? <a className="hash-link" href={explorer + "/tx/" + hash} target="_blank" rel="noreferrer">{shortHash(hash)} <ArrowUpRight size={13} /></a> :
            <span className="hash-link">{hash ? shortHash(hash) : "Awaiting receipt"}</span>}
          {timestamp !== undefined && <small>{new Date(timestamp * 1000).toISOString().slice(11, 19)} UTC</small>}</div></div>)}</div>
      {trace.isError && <p className="notice error" role="alert">{trace.error.message}</p>}
      {data?.traceWarning && <p className="notice" role="status">{data.traceWarning}</p>}
      {data?.delivery?.error && <p className="notice error" role="alert">Reactive recorded a callback delivery failure.</p>}
      {data?.callback && <div className="trace-result"><strong>{settled ? settled + " order" + (settled === 1 ? "" : "s") + " settled" : ["No order settled", "Duplicate signal ignored", "Signal rejected as stale"][data.callback.args.outcome]}</strong>
        {data.orderResults.filter((log) => log.transactionHash === data.callback?.transactionHash).map(({ args }) => <span key={String(args.orderId)}>
          Order #{String(args.orderId)} · {args.trigger === 1 ? "Stop loss" : "Take profit"} · {args.revertSelector === "0x00000000" ? token(args.usdcOut, 6, 2) + " USDC" : "Reverted (" + args.revertSelector + ")"}
        </span>)}</div>}
    </section>
    <section className="panel positions">
      <div className="section-head"><div><h2>Recent callback deliveries</h2><p>Latest pool events processed by the executor.</p></div></div>
      {!recent.data?.length ? <div className="empty"><Clock3 size={22} /><strong>{recent.isFetching ? "Checking Base Sepolia" : "No callback receipts to show"}</strong><p>{recent.isError ? "The Base Sepolia RPC returned an error." : "A processed pool swap will appear here."}</p></div>
        : <div className="table-scroll"><table><thead><tr><th>Origin</th><th>Pool price</th><th>Orders settled</th><th>Outcome</th></tr></thead>
          <tbody>{recent.data.map((item) => <tr key={item.transactionHash + item.logIndex}>
            <td><Link className="hash-link" href={"/activity?origin=" + item.args.originTx}>{shortHash(item.args.originTx)} <ArrowUpRight size={13} /></Link></td>
            <td className="mono">{usd(Number(item.args.price) / 1e6)}</td><td className="mono">{String(item.args.settled)}</td><td>{["Processed", "Replay skipped", "Stale signal"][item.args.outcome]}</td></tr>)}</tbody>
        </table></div>}
    </section>
  </>;
}

export function LatencyLab() {
  const lane = useLane();
  const [scenario, setScenario] = useState<"drop" | "rally">("drop");
  const [amount, setAmount] = useState("4");
  const [origin, setOrigin] = useState<Hash>();
  const [attempts, setAttempts] = useState<{ hash: Hash; scenario: "drop" | "rally" }[]>([]);
  const parsed = atomic(amount, scenario === "drop" ? 18 : 6);
  const traces = useQueries({ queries: attempts.map(({ hash }) => traceOptions(hash)) });
  const result = traces[0];
  const data = result?.data;
  const detection = data?.reaction ? data.reaction.timestamp - data.originAt : undefined;
  const callback = data?.callbackAt !== undefined && data.reaction ? data.callbackAt - data.reaction.timestamp : undefined;
  const loop = data?.callbackAt === undefined ? undefined : data.callbackAt - data.originAt;
  const canRun = Boolean(contracts && lane.connected && parsed && !lane.pending);
  return <>
    <div className="view-head"><div><h1>Latency lab</h1><p>Move the demo pool and measure the event-to-callback loop.</p></div></div>
    <div className="dashboard-grid protection-grid">
      <section className="panel vault-panel">
        <div className="panel-title"><div className="title-icon"><FlaskConical size={18} /></div><div><h2>Price scenario</h2><p>Arm a protection order before running a price move.</p></div></div>
        <div className="scenario-buttons">
          <button className="button secondary" aria-pressed={scenario === "drop"} onClick={() => { setScenario("drop"); setAmount("4"); }}><ArrowDownRight size={17} /> Price drop</button>
          <button className="button secondary" aria-pressed={scenario === "rally"} onClick={() => { setScenario("rally"); setAmount("20000"); }}><ArrowUpRight size={17} /> Price rally</button>
        </div>
        <form onSubmit={async (event) => {
          event.preventDefault();
          if (!canRun) return;
          const hash = await lane.moveMarket(scenario === "drop", parsed);
          if (!hash) return;
          setOrigin(hash);
          setAttempts((items) => [{ hash, scenario }, ...items]);
        }}>
          <label className="field"><span>Swap amount</span><span className="input-shell"><input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} /><span>{scenario === "drop" ? "WETH" : "USDC"}</span></span></label>
          <button className="button primary wide" disabled={!canRun}>{lane.pending || "Run price scenario"} <ArrowRight size={16} /></button>
        </form>
        {!contracts ? <p className="notice">Configure a testnet deployment to run a price scenario.</p> : !lane.connected && <p className="notice">Connect a Base Sepolia wallet to trade mock assets.</p>}
        <TransactionStatus lane={lane} />
      </section>
      <section className="panel vault-panel">
        <div className="panel-title"><div className="title-icon"><Timer size={18} /></div><div><h2>Loop timing</h2><p>{isLocal ? "Timing is disabled in the local simulation." : "Measured from whole-second chain timestamps."}</p></div></div>
        <dl className="vault-balances">
          {[["Origin to Lasna", detection], ["Lasna to callback", callback], ["End to end", loop]].map(([label, value]) =>
            <div key={String(label)}><dt>{label}</dt><dd>{!isLocal && typeof value === "number" ? value + " s" : "—"}</dd></div>)}
        </dl>
        {origin && <Link className="button secondary" href={"/activity?origin=" + origin}>Open execution trace <ArrowRight size={16} /></Link>}
        {data?.callback && <p className="notice">{String(data.callback.args.settled)} orders settled.</p>}
        {result?.isError && <p className="notice error" role="alert">{result.error.message}</p>}
      </section>
    </div>
    <section className="panel positions">
      <div className="section-head"><div><h2>Scenarios in this session</h2><p>Review each swap and its destination result.</p></div></div>
      {attempts.length ? <div className="table-scroll"><table><thead><tr><th>Scenario</th><th>Origin transaction</th><th>Settlement</th><th>End to end</th></tr></thead><tbody>{attempts.map(({ hash, scenario }, index) => {
        const trace = traces[index];
        const result = trace?.data;
        const outcome = result?.callback?.args;
        const elapsed = result?.callbackAt === undefined ? undefined : result.callbackAt - result.originAt;
        const status = outcome ? outcome.outcome === 2 ? "Stale signal" : String(outcome.settled) + " settled" : result?.delivery?.error ? "Delivery failed" : trace?.isError ? "Trace unavailable" : "Awaiting callback";
        return <tr key={hash}><td>{scenario === "drop" ? "Price drop" : "Price rally"}</td>
          <td><Link className="hash-link" href={"/activity?origin=" + hash}>{shortHash(hash)} <ArrowUpRight size={13} /></Link></td>
          <td>{status}</td><td className="mono">{!isLocal && elapsed !== undefined ? elapsed + " s" : "—"}</td></tr>;
      })}</tbody></table></div>
        : <div className="empty"><Timer size={22} /><strong>No scenarios run yet</strong><p>Run a price drop or rally to start a trace.</p></div>}
    </section>
  </>;
}
