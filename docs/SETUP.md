# Setup

Requires Node.js 22 or newer, pnpm 12, and Foundry. From the repository root:

```sh
pnpm install --frozen-lockfile
git clone --branch v1.11.0 --depth 1 https://github.com/foundry-rs/forge-std.git contracts/lib/forge-std
git clone https://github.com/Reactive-Network/reactive-lib-omni.git contracts/lib/reactive-lib-omni
git -C contracts/lib/reactive-lib-omni checkout 3ade0dcf1d27e67e5783ef807e73a1b9e0c0cce8
forge test --root contracts
pnpm typecheck
pnpm build
```

## Base Sepolia and Lasna

1. Copy `.env.example` to `.env`. Set private keys for dedicated test wallets and configure RPC URLs if you use a dedicated provider. Fund the Base wallet with test ETH and the Lasna wallet with lREACT. [Lasna faucet](https://dev.reactive.network/reactive-mainnet#get-testnet-react)
2. Run `forge build --root contracts` and `pnpm deploy:testnet` from the repository root. This checks chain IDs and official contract addresses, deploys all six contracts, seeds 100 WETH and 320,000 USDC, wires the vault and executor, funds callback reserves, and finally activates the pool subscription. Initial reserve targets are 0.002 test ETH and 1 lREACT. Set `EXITLANE_BASE_RESERVES` or `EXITLANE_LASNA_RESERVES` to adjust them. The funded wallets also pay transaction gas.
3. Build or restart the frontend so Next picks up the updated manifests. Use `apps/web/.env.local` for optional public RPC URLs and the WalletConnect project ID. Injected wallets work without a WalletConnect project ID. Never put private keys in frontend environment variables.
4. Open **Protection**, mint and deposit mock WETH, and arm a stop loss or take profit. Open **Latency Lab** and trade the pool with a test amount, then follow the transactions in **Executions**.

The deploy script saves contract addresses after each successful receipt and reuses them on a rerun. Use one deployment process at a time. If a broadcast returns an ambiguous error, check its explorer receipt before retrying.

## Local replica

Start two Anvil processes in separate shells:

```sh
anvil --chain-id 84532 --port 8545
anvil --chain-id 5318007 --port 8546
```

Run `pnpm demo:local` after compiling the contracts and tests. It deploys the six contracts, installs a local Omni fixture, and runs ten scenarios. The fixture forwards real local swap logs into the reactor, reads the requested ABI payload, simulates the proxy injecting the reactor address, and checks that the vault credited USDC.

To browse a local deployment, run the following from the repository root with the chains still running:

```sh
NEXT_PUBLIC_EXITLANE_LOCAL=1 \
NEXT_PUBLIC_EXITLANE_LOCAL_CONFIG="$(cat deployments/demo-local.json)" \
NEXT_PUBLIC_BASE_RPC_URL=http://127.0.0.1:8545 \
NEXT_PUBLIC_LASNA_RPC_URL=http://127.0.0.1:8546 \
pnpm dev
```

Use an Anvil test account and configure the wallet's chain ID 84532 RPC to point to the local Anvil RPC. For a swap made through the local browser, run `pnpm demo:local --relay <origin-tx>` to deliver the fixture callback. Remote testnet delivery is handled by Reactive Omni.
