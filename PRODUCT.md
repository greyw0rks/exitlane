# ExitLane

ExitLane protects a demo WETH position on Base Sepolia. Traders can fund a vault, arm stop-loss and take-profit thresholds, and inspect the callback that settled an order. Buildathon judges can reproduce a price movement and trace it from Base Sepolia to Lasna and back.

The workspace has four views. Overview shows the market and positions. Protection configures the order and vault balances. Executions links transactions across both chains. Latency Lab reproduces scenarios and reports observed timing and failures.

The MVP uses mock assets and a controlled pool. The interface labels preview data and displays explorer links only for observed transactions.
