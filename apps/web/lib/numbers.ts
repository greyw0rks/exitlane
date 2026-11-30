import { formatUnits, parseUnits } from "viem";

export function atomic(value: string, decimals: number) {
  if (value.length > 40 || !/^\d*(\.\d*)?$/.test(value) || !/[0-9]/.test(value)) return 0n;
  if ((value.split(".")[1]?.length ?? 0) > decimals) return 0n;
  return parseUnits(value, decimals);
}

export function token(value: bigint, decimals: number, digits = 4) {
  return Number(formatUnits(value, decimals)).toLocaleString("en-US", { maximumFractionDigits: digits });
}

export function usd(value: number) {
  return value.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

export function shortHash(hash: string) {
  return hash.slice(0, 8) + "…" + hash.slice(-5);
}
