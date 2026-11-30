# ExitLane

ExitLane automates stop-loss and take-profit exits for mock WETH positions. Traders deposit WETH into a vault and set a trigger price and minimum USDC output. Reactive Omni watches the demo pool and requests an authenticated Base Sepolia callback when the pool trades. The vault checks the current price and swaps eligible orders into claimable mock USDC.

Built for **Every Second Counts** in the Reactive Omni Buildathon.

- [Architecture](docs/ARCHITECTURE.md)
- [Setup and deployment](docs/SETUP.md)
- [Security](docs/SECURITY.md)
- [Benchmarks and evidence](docs/BENCHMARKS.md)
- [48-second local demo](docs/evidence/exitlane-local-demo.mp4)

## Run the terminal

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open [localhost:3000](http://localhost:3000). The terminal includes a market overview, a wallet and orders screen, an execution monitor, and a latency lab. It starts in preview mode when the deployment manifests have no addresses.

## Deployment and evidence

The [Base Sepolia](deployments/base-sepolia.json) and [Lasna](deployments/lasna.json) manifests store testnet contract addresses and deployment receipts once deployed. See the [benchmark record](docs/BENCHMARKS.md) for the evidence available for each environment.

ExitLane is licensed under the MIT License. The Reactive SDK is installed separately from its upstream repository.
