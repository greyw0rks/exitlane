"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { Activity, ArrowUpRight, ChevronDown, FlaskConical, Layers3, ShieldCheck, Wallet } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { useAccount, useConnect, useDisconnect, useSwitchChain } from "wagmi";
import { baseChain, contracts, networkLabel } from "@/lib/config";
import { shortHash } from "@/lib/numbers";

const links = [
  { href: "/", label: "Overview", icon: Layers3 },
  { href: "/orders", label: "Protection", icon: ShieldCheck },
  { href: "/activity", label: "Executions", icon: Activity },
  { href: "/latency", label: "Latency Lab", icon: FlaskConical },
];

function InjectedWalletButton() {
  const { address, chainId } = useAccount();
  const { connectAsync, connectors, isPending } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChainAsync } = useSwitchChain();
  const [notice, setNotice] = useState("");
  const wrongChain = Boolean(address && chainId !== baseChain.id);
  async function onClick() {
    setNotice("");
    try {
      if (wrongChain) {
        await switchChainAsync({ chainId: baseChain.id });
      } else if (address) {
        disconnect();
      } else {
        const connector = connectors.find((item) => item.id !== "injected") ?? connectors[0];
        if (!connector || !await connector.getProvider()) {
          setNotice("Install a browser wallet or open this page in your wallet browser.");
          return;
        }
        await connectAsync({ connector });
      }
    } catch (error) {
      const detail = error as { shortMessage?: string; message?: string };
      setNotice(detail.shortMessage || detail.message || "Wallet connection failed.");
    }
  }
  return <div className="wallet-control">
    <button type="button" className="wallet-button" disabled={isPending} onClick={() => void onClick()}
      aria-label={address && !wrongChain ? "Disconnect wallet " + address : undefined}>
      <Wallet size={16} /><span>{wrongChain ? "Switch network" : address ? shortHash(address) : isPending ? "Connecting…" : "Connect wallet"}</span>
    </button>
    {notice && <div className="wallet-notice notice" role="status">{notice}</div>}
  </div>;
}

function WalletButton() {
  if (!process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID) return <InjectedWalletButton />;
  return <ConnectButton.Custom>{({ account, chain, mounted, openAccountModal, openChainModal, openConnectModal }) => {
    const ready = mounted && account && chain;
    return <button type="button" className="wallet-button" onClick={!ready ? openConnectModal : chain.unsupported ? openChainModal : openAccountModal}>
      <Wallet size={16} /> <span>{!ready ? "Connect wallet" : chain.unsupported ? "Switch network" : account.displayName}</span>
      {ready && <ChevronDown size={14} />}
    </button>;
  }}</ConnectButton.Custom>;
}

export function Workspace({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return (
    <div className="workspace">
      <aside className="rail">
        <Link className="brand" href="/" aria-label="ExitLane home"><span className="brand-mark"><Activity size={19} strokeWidth={2.7} /></span>exitlane<span className="brand-period">.</span></Link>
        <nav aria-label="Workspace">
          {links.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} aria-label={label} aria-current={pathname === href ? "page" : undefined} className={pathname === href ? "selected" : ""}>
              <Icon size={18} /> <span>{label}</span>
            </Link>
          ))}
        </nav>
        <div className="rail-footer">
          <a href="https://dev.reactive.network/" target="_blank" rel="noreferrer"><span className="reactive-dot" />Reactive Omni <ArrowUpRight size={14} /></a>
          <span>Buildathon testnet workspace</span>
        </div>
      </aside>
      <div className="workspace-main">
        <header className="toolbar">
          <span className="toolbar-title">{links.find((link) => link.href === pathname)?.label || "ExitLane"}</span>
          <div className="toolbar-actions">
            <span className="network"><i /> {networkLabel}</span>
            <WalletButton />
          </div>
        </header>
        <main className="main-content">{children}</main>
        <footer className="page-footer"><span>ExitLane · Every Second Counts</span><span>{contracts ? "Mock assets" : "Illustrative preview"}</span></footer>
      </div>
    </div>
  );
}
