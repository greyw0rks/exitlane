import type { Metadata } from "next";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "@rainbow-me/rainbowkit/styles.css";
import "./globals.css";
import { Providers } from "@/components/providers";
import { Workspace } from "@/components/workspace";

export const metadata: Metadata = {
  title: "ExitLane — Position protection",
  description: "Protect a testnet WETH position with Reactive Omni stop-loss and take-profit orders.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body><Providers><Workspace>{children}</Workspace></Providers></body></html>;
}
