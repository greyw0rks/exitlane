# Architecture

```mermaid
sequenceDiagram
  participant Trader
  participant Vault as ExitVault · Base Sepolia
  participant Pool as DemoPool · Base Sepolia
  participant Reactor as ExitReactor · Lasna
  participant Executor as ExitExecutor · Base Sepolia
  Trader->>Vault: Deposit mock WETH and arm an order
  Trader->>Pool: Trade and move the pool price
  Pool-->>Reactor: Swap log via Omni
  Reactor-->>Executor: Request callback via Omni
  Executor->>Vault: Recheck origin price and live trigger
  Vault->>Pool: Swap exactly the reserved WETH
  Vault-->>Trader: Credit claimable mock USDC
```

The six contracts are MockWETH, MockUSDC, DemoPool, ExitVault, ExitReactor, and ExitExecutor. Mock WETH uses 18 decimals. Mock USDC and all prices use 6 decimals. DemoPool holds real mock-token reserves and charges a 0.3% input fee.

ExitReactor subscribes to the configured pool on chain 84532 through the Lasna system contract. For external pool swaps it uses `requestCallbackV_1_0`, placing the proxy-injected reactor address first. It skips swaps initiated by ExitVault itself. The origin transaction hash, log index, and pool sequence travel in the payload. ExitExecutor emits an outcome for the callback and a result for each attempted order. Each exit emits `ExitSettled` from the vault.

The frontend reads logs directly through JSON-RPC. The execution monitor joins the origin swap, Lasna reaction, and Base settlement by origin transaction hash and pool sequence. It consults the system contract for recorded delivery failures. The recent table covers the latest 2,000 Base Sepolia blocks, and a known origin hash can also be inspected directly.

- [Reactive contract API](https://dev.reactive.network/reactive-contracts)
- [Callback authentication](https://dev.reactive.network/callback-contracts)
- [Reactscan tracing](https://dev.reactive.network/reactscan)
