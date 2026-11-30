"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { Activity, ArrowUpRight, ChevronDown, FlaskConical, Layers3, ShieldCheck, Wallet } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { contracts, networkLabel } from "@/lib/config";

const links = [
  { href: "/", label: "Overview", icon: Layers3 },
  { href: "/orders", label: "Protection", icon: ShieldCheck },
  { href: "/activity", label: "Executions", icon: Activity },
  { href: "/latency", label: "Latency Lab", icon: FlaskConical },
];

export function Workspace({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return (
    <div className="workspace">
      <aside className="rail">
        <Link className="brand" href="/" aria-label="ExitLane home"><span className="brand-mark"><Activity size={19} strokeWidth={2.7} /></span>exitlane<span className="brand-period">.</span></Link>
        <nav aria-label="Workspace">
          {links.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined} className={pathname === href ? "selected" : ""}>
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
            <ConnectButton.Custom>{({ account, chain, mounted, openAccountModal, openChainModal, openConnectModal }) => {
              const ready = mounted && account && chain;
              return <button type="button" className="wallet-button" onClick={!ready ? openConnectModal : chain.unsupported ? openChainModal : openAccountModal}>
                <Wallet size={16} /> <span>{!ready ? "Connect wallet" : chain.unsupported ? "Switch network" : account.displayName}</span>
                {ready && <ChevronDown size={14} />}
              </button>;
            }}</ConnectButton.Custom>
          </div>
        </header>
        <main className="main-content">{children}</main>
        <footer className="page-footer"><span>ExitLane · Every Second Counts</span><span>{contracts ? "Mock assets" : "Illustrative preview"}</span></footer>
      </div>
    </div>
  );
}
