# Benchmarks

## Public testnet

No public Base Sepolia → Reactive Lasna → Base Sepolia measurements have been recorded. The dedicated deployer requires test ETH and lREACT.

Once deployed, start a ten-attempt run from a funded Base Sepolia test wallet:

```sh
pnpm benchmark 10 deployments/benchmark-testnet.json
```

The script alternates stop losses and take profits, calculates each threshold from the current pool price, and waits for an eligible destination settlement. It records attempts, timeouts, failures, gas used, effective gas price, order IDs, and origin, reaction, and callback hashes when available. The summary includes successful settlements, median, nearest-rank p95, minimum, and maximum. Failed attempts remain in the denominator. A successful settlement must have a matching vault `ExitSettled` event and a confirmed USDC credit.

The timers use whole-second block timestamps. Cross-chain clocks can disagree and Base Sepolia can fit multiple blocks within one timestamp. The elapsed time between two timestamps describes this observed loop at the available precision. Establishing a speedup over an older Reactive network would require a comparable baseline.

## Local reproduction

`pnpm demo:local` exercises five stop losses and five take profits across two Anvil processes. The test fixture stands in for off-chain log observation and callback transport. Local receipts establish contract behavior. Timing is omitted from local evidence.

The recorded Anvil run settled 10 of 10 orders. [Local transaction evidence](evidence/anvil-runs.json)

A separate browser run exercised wallet connection, WETH minting and deposit, order creation, pool swap, callback tracing, and USDC withdrawal. The local stop-loss order converted 0.5 WETH into 1,508.16 USDC after an origin price move to 3,040.10 USDC/WETH. [Browser transaction hashes](evidence/browser-run.json) · [48-second local demo](evidence/exitlane-local-demo.mp4)
