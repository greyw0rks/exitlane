import type { NextConfig } from "next";
const config: NextConfig = {
  agentRules: false,
  devIndicators: false,
  distDir: process.env.NEXT_PUBLIC_EXITLANE_LOCAL === "1" ? ".next-local" : ".next",
  experimental: { cpus: 2 },
};
export default config;
