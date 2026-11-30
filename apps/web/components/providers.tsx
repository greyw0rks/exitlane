"use client";

import { RainbowKitProvider, getDefaultConfig, darkTheme } from "@rainbow-me/rainbowkit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { createConfig, http, WagmiProvider } from "wagmi";
import { injected } from "wagmi/connectors";
import { baseChain, baseRpc } from "@/lib/config";

const projectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID;
const config = projectId
  ? getDefaultConfig({ appName: "ExitLane", projectId, chains: [baseChain], transports: { [baseChain.id]: http(baseRpc) }, ssr: true })
  : createConfig({ chains: [baseChain], connectors: [injected({ shimDisconnect: true })], transports: { [baseChain.id]: http(baseRpc) }, ssr: true });

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient());
  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={client}>
        <RainbowKitProvider theme={darkTheme({ accentColor: "#c8f469", accentColorForeground: "#101409", borderRadius: "medium" })}>
          {children}
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
