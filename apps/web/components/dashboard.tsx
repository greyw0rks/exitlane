"use client";

import { ArrowDownToLine, ArrowRight, ArrowUpRight, CircleHelp, LockKeyhole, Plus, Shield, ShieldCheck, Target, Wallet } from "lucide-react";
import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import { formatUnits } from "viem";
import { useLane, type Lane, type Position } from "@/hooks/use-lane";
import { contracts, isLocal } from "@/lib/config";
import { atomic, shortHash, token, usd } from "@/lib/numbers";
import { baseExplorer } from "@/lib/protocol";
import { MarketChart } from "./chart";

const previewPositions: Position[] = [
  { id: "003", amount: 500000000000000000n, stop: 3040000000n, take: 3520000000n, minOut: 1460000000n, status: "Armed" },
  { id: "002", amount: 250000000000000000n, stop: 2980000000n, take: 3450000000n, minOut: 720000000n, status: "Armed" },
  { id: "001", amount: 250000000000000000n, stop: 2940000000n, take: 3280000000n, minOut: 705000000n, status: "Executed" },
];

export function TransactionStatus({ lane }: { lane: Lane }) {
  if (!lane.pending && !lane.message) return null;
  return <p className={lane.message?.error ? "notice error" : "notice"} role={lane.message?.error ? "alert" : "status"}>
    {lane.message?.label || lane.pending + " · confirm in your wallet"}
    {lane.message?.hash && !isLocal && <a href={baseExplorer + "/tx/" + lane.message.hash} target="_blank" rel="noreferrer">{shortHash(lane.message.hash)} <ArrowUpRight size={13} /></a>}
  </p>;
}

export function OrderTicket({ lane, onThresholds }: { lane: Lane; onThresholds?: (stop: number, take: number) => void }) {
  const preview = !contracts;
  const price = preview ? 3200 : lane.market.data ? Number(lane.market.data.price) / 1e6 : 0;
  const [amount, setAmount] = useState("0.5");
  const [stop, setStop] = useState("3040");
  const [take, setTake] = useState("3520");
  const [slippage, setSlippage] = useState(100n);
  const quantity = atomic(amount, 18);
  const stopPrice = atomic(stop, 6);
  const takePrice = atomic(take, 6);
  const priceRaw = preview ? 3200000000n : lane.market.data?.price ?? 0n;
  const trigger = stopPrice || takePrice;
  const reserves = lane.market.data?.reserves ?? [100n * 10n ** 18n, 320_000n * 10n ** 6n];
  const afterFee = quantity * 997n / 1000n;
  const expected = reserves[0] && priceRaw ? (afterFee * reserves[1] / (reserves[0] + afterFee)) * trigger / priceRaw : 0n;
  const minimum = expected * (10_000n - slippage) / 10_000n;
  const valid = Boolean(quantity && trigger && minimum && price && (!stop || stopPrice) && (!take || takePrice)
    && stopPrice < priceRaw && (!takePrice || takePrice > priceRaw));
  const enough = (lane.account.data?.available ?? 0n) >= quantity;
  const [reviewed, setReviewed] = useState(false);
  const reduceMotion = useReducedMotion();

  function updateTrigger(type: "stop" | "take", value: string) {
    if (type === "stop") setStop(value);
    else setTake(value);
    onThresholds?.(Number(type === "stop" ? value : stop) || 0, Number(type === "take" ? value : take) || 0);
    setReviewed(false);
  }

  return <section className="panel ticket" aria-labelledby="protect-title">
    <div className="panel-title"><div className="title-icon"><Shield size={18} /></div><div><h2 id="protect-title">Protect position</h2><p>Set an automatic exit for WETH.</p></div></div>
    <form onSubmit={(event) => {
      event.preventDefault();
      if (!valid) return;
      if (preview) setReviewed(true);
      else if (lane.connected && enough) void lane.create(quantity, stopPrice, takePrice, minimum);
    }}>
      <label className="field"><span>Position size <small>{preview ? "Mock assets" : lane.account.data ? token(lane.account.data.available, 18) + " available" : ""}</small></span>
        <span className="input-shell"><input value={amount} onChange={(e) => { setAmount(e.target.value); setReviewed(false); }} inputMode="decimal" required /><span>WETH</span></span>
      </label>
      <div className="fields-two">
        <label className="field"><span><i className="legend-stop" />Stop loss</span><span className="input-shell"><span>$</span><input value={stop} onChange={(e) => updateTrigger("stop", e.target.value)} inputMode="decimal" placeholder="Optional" /></span></label>
        <label className="field"><span><i className="legend-take" />Take profit</span><span className="input-shell"><span>$</span><input value={take} onChange={(e) => updateTrigger("take", e.target.value)} inputMode="decimal" placeholder="Optional" /></span></label>
      </div>
      <div className="slippage"><span>Slippage buffer <span className="hint" title="Applied after estimating AMM fees and price impact at the lower configured trigger."><CircleHelp size={14} /></span></span>
        <div className="segmented" aria-label="Slippage buffer">{[50n, 100n, 200n].map((bps) =>
          <button type="button" key={String(bps)} aria-pressed={slippage === bps} onClick={() => { setSlippage(bps); setReviewed(false); }}>{Number(bps) / 100}%</button>)}</div>
      </div>
      <div className="ticket-summary"><span>Minimum received</span><strong>{minimum ? token(minimum, 6, 2) + " USDC" : "—"}</strong></div>
      {!valid && <p className="inline-warning">{price ? "Enter a quantity and place each trigger on the correct side of the pool price." : "Waiting for the pool price."}</p>}
      {!preview && lane.connected && valid && !enough && <p className="inline-warning">Deposit enough WETH into the vault to arm this order.</p>}
      <motion.button whileTap={reduceMotion ? undefined : { scale: 0.985 }} type="submit" className="button primary wide"
        disabled={!valid || Boolean(lane.pending) || (!preview && (!lane.connected || !enough))}>
        <ShieldCheck size={17} />{preview ? "Preview protection" : lane.pending || "Arm protection"}<ArrowRight className="button-end" size={17} />
      </motion.button>
      {preview && reviewed && <p className="notice" role="status">This rule would lock {token(quantity, 18)} WETH with a {token(minimum, 6, 2)} USDC minimum.</p>}
      {!preview && !lane.connected && <p className="ticket-foot"><LockKeyhole size={13} /> Connect a Base Sepolia wallet to arm protection.</p>}
      {preview && <p className="ticket-foot"><LockKeyhole size={13} /> Preview mode. No on-chain order is submitted.</p>}
    </form>
  </section>;
}

export function Positions({ lane }: { lane: Lane }) {
  const positions = contracts ? lane.account.data?.orders ?? [] : previewPositions;
  return <section className="panel positions">
    <div className="section-head"><div><h2>Protected positions</h2><p>{contracts ? "Orders associated with your connected wallet." : "Example orders in the demo vault."}</p></div>
      <Link className="button secondary" href="/orders"><Plus size={16} /> New order</Link></div>
    {!positions.length ? <div className="empty"><Shield size={23} /><strong>{lane.account.isFetching ? "Loading orders" : "No orders yet"}</strong><p>{lane.connected ? "Fund the vault and arm your first protection order." : "Connect your wallet to see your orders."}</p></div>
    : <div className="table-scroll"><table><thead><tr><th>Position</th><th>Size</th><th>Stop loss</th><th>Take profit</th><th>Status</th><th aria-label="Action" /></tr></thead>
      <tbody>{positions.map((order) => <tr key={order.id}>
        <td><div className="position-name"><span className="mini-asset">Ξ</span><div><strong>WETH → USDC</strong><small>Order #{order.id}</small></div></div></td>
        <td className="mono">{token(order.amount, 18)} WETH</td><td className="mono stop-text">{order.stop ? usd(Number(order.stop) / 1e6) : "—"}</td>
        <td className="mono take-text">{order.take ? usd(Number(order.take) / 1e6) : "—"}</td><td><span className={"state " + order.status.toLowerCase()}><i />{order.status}</span></td>
        <td>{contracts && ["Armed", "Expired"].includes(order.status) &&
          <button className="text-button" type="button" disabled={Boolean(lane.pending)} onClick={() => void lane.cancel(BigInt(order.id))}>Cancel</button>}</td>
      </tr>)}</tbody></table></div>}
  </section>;
}

export function Dashboard() {
  const lane = useLane();
  const [lines, setLines] = useState({ stop: 3040, take: 3520 });
  const preview = !contracts;
  const price = lane.market.data ? Number(lane.market.data.price) / 1e6 : undefined;
  const orders = lane.account.data?.orders ?? [];
  const reserved = lane.account.data?.reserved;
  const metrics = [
    { label: "Protected value", value: preview ? "$2,400.00" : reserved !== undefined && price !== undefined ? usd(Number(formatUnits(reserved, 18)) * price) : "—", note: "WETH in active orders", icon: ShieldCheck },
    { label: "Active orders", value: preview ? "2" : lane.account.data ? String(orders.filter((order) => order.status === "Armed").length) : "—", note: "Stop-loss and take-profit", icon: Target },
    { label: "Exits executed", value: preview ? "1" : lane.account.data ? String(orders.filter((order) => order.status === "Executed").length) : "—", note: "Settled into mock USDC", icon: ArrowDownToLine },
  ];
  return <>
    <div className="view-head"><div><h1>Position overview</h1><p>Monitor the market and manage your automatic exits.</p></div>
      <span className="mode-label"><i />{preview ? "Demo preview" : isLocal ? "Local simulation" : "Testnet workspace"}</span></div>
    <div className="metrics">{metrics.map(({ label, value, note, icon: Icon }) =>
      <section className="metric" key={label}><div><span>{label}</span><Icon size={17} /></div><strong>{value}</strong><small>{note}</small></section>)}</div>
    {lane.market.isError && <p className="notice error" role="alert">The pool RPC is unavailable. Retry when the network responds.</p>}
    {lane.account.isError && <p className="notice error" role="alert">Wallet data could not be loaded from Base Sepolia.</p>}
    <div className="dashboard-grid">
      <MarketChart preview={preview} price={price} points={lane.market.data?.points} stop={lines.stop} take={lines.take} />
      <OrderTicket lane={lane} onThresholds={(stop, take) => setLines({ stop, take })} />
    </div>
    <TransactionStatus lane={lane} />
    <Positions lane={lane} />
  </>;
}

export function Protection() {
  const lane = useLane();
  const [depositValue, setDeposit] = useState("0.5");
  const amount = atomic(depositValue, 18);
  const balances = lane.account.data;
  const disabled = !lane.connected || !contracts || Boolean(lane.pending);
  return <>
    <div className="view-head"><div><h1>Position protection</h1><p>Fund your vault and define when WETH converts to USDC.</p></div></div>
    <div className="dashboard-grid protection-grid">
      <section className="panel vault-panel">
        <div className="panel-title"><div className="title-icon"><Wallet size={18} /></div><div><h2>Vault balances</h2><p>Only unreserved balances can be withdrawn.</p></div></div>
        <dl className="vault-balances">
          {[["Wallet", balances?.walletWeth, "WETH"], ["Available", balances?.available, "WETH"], ["Reserved for orders", balances?.reserved, "WETH"], ["Claimable proceeds", balances?.claimable, "USDC"]].map(([label, value, asset]) =>
            <div key={String(label)}><dt>{label}</dt><dd>{typeof value === "bigint" ? token(value, asset === "USDC" ? 6 : 18) : "—"} {asset}</dd></div>)}
        </dl>
        <form className="deposit-form" onSubmit={(event) => { event.preventDefault(); if (amount) void lane.deposit(amount); }}>
          <label className="field"><span>Deposit amount</span><span className="input-shell"><input value={depositValue} inputMode="decimal" onChange={(event) => setDeposit(event.target.value)} /><span>WETH</span></span></label>
          <button type="submit" className="button primary" disabled={disabled || !amount || amount > (balances?.walletWeth ?? 0n)}>Deposit</button>
        </form>
        <div className="button-row"><button className="button secondary" disabled={disabled} onClick={() => void lane.mint()}>Mint mock WETH</button>
          <button className="button secondary" disabled={disabled || !balances?.available} onClick={() => void lane.withdraw(balances!.available, false)}>Withdraw WETH</button>
          <button className="button secondary" disabled={disabled || !balances?.claimable} onClick={() => void lane.withdraw(balances!.claimable, true)}>Claim USDC</button></div>
        {!contracts && <p className="notice">Vault actions are available after the testnet contracts are configured.</p>}
        {lane.account.isError && <p className="notice error" role="alert">Unable to read vault balances.</p>}
      </section>
      <OrderTicket lane={lane} />
    </div>
    <TransactionStatus lane={lane} />
    <Positions lane={lane} />
  </>;
}
