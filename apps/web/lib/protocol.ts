import { defineChain, parseAbi, type Address, type Hash } from "viem";

export const baseExplorer = "https://sepolia.basescan.org";
export const lasnaExplorer = "https://lasna.reactscan.net";
export const callbackProxy = "0x476F44b11F5C942c58f4c8E3d0300E5710743585" as const;
export const reactiveSystem = "0x8888888888888888888888888888888888888888" as const;

export const lasna = defineChain({
  id: 5318007, name: "Reactive Lasna", nativeCurrency: { name: "Lasna REACT", symbol: "lREACT", decimals: 18 },
  rpcUrls: { default: { http: ["https://lasna-rpc.rnk.dev/"] } },
  blockExplorers: { default: { name: "Reactscan", url: lasnaExplorer } },
  testnet: true,
});

export const tokenAbi = parseAbi([
  "function mint(address account, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function balanceOf(address owner) view returns (uint256)",
]);

export const poolAbi = parseAbi([
  "function getSpotPrice() view returns (uint256)",
  "function getReserves() view returns (uint256, uint256)",
  "function quoteExactIn(bool wethIn, uint256 amountIn) view returns (uint256)",
  "function seed(uint256 wethAmount, uint256 usdcAmount)",
  "function swapExactIn(bool wethIn, uint256 amountIn, uint256 minOut) returns (uint256)",
  "event Seeded(uint256 wethAmount, uint256 usdcAmount, uint256 price, uint256 timestamp)",
  "event Swap(address indexed trader, bool wethIn, uint256 amountIn, uint256 amountOut, uint256 price, uint256 timestamp, uint256 sequence)",
]);

export const vaultAbi = parseAbi([
  "function executor() view returns (address)",
  "function setExecutor(address executor)",
  "function availableWeth(address owner) view returns (uint256)",
  "function reservedWeth(address owner) view returns (uint256)",
  "function claimableUsdc(address owner) view returns (uint256)",
  "function deposit(uint256 amount)",
  "function withdraw(uint256 amount)",
  "function withdrawUsdc(uint256 amount)",
  "function createOrder(uint256 amount, uint256 stopPrice, uint256 takeProfitPrice, uint256 minOut) returns (uint256)",
  "function createOrderWithDeadline(uint256 amount, uint256 stopPrice, uint256 takeProfitPrice, uint256 minOut, uint64 deadline) returns (uint256)",
  "function cancelOrder(uint256 orderId)",
  "function getActiveOrders() view returns (uint256[])",
  "function orders(uint256 orderId) view returns (address owner, uint256 amount, uint256 stopPrice, uint256 takeProfitPrice, uint256 minOut, uint256 startSequence, uint64 deadline, uint8 status)",
  "event OrderCreated(uint256 indexed orderId, address indexed owner, uint256 amount)",
  "event ExitSettled(uint256 indexed orderId, address indexed owner, uint256 wethIn, uint256 usdcOut, uint256 executionPrice)",
]);

export const executorAbi = parseAbi([
  "function onPriceEvent(address reactiveSender, uint256 price, uint256 observedAt, uint256 sourceBlock, bytes32 originTx, uint256 originLogIndex, uint256 sequence)",
  "event PriceHandled(bytes32 indexed originTx, uint256 indexed sequence, uint256 originLogIndex, uint256 observedAt, uint256 price, uint256 sourceBlock, uint8 outcome, uint256 settled)",
  "event OrderResult(bytes32 indexed originTx, uint256 indexed orderId, uint8 trigger, uint256 usdcOut, bytes4 revertSelector)",
]);

export const reactorAbi = parseAbi([
  "function destination() view returns (address)",
  "function setDestination(address executor)",
  "event ReactionRequested(bytes32 indexed originTx, uint256 indexed sequence, uint256 indexed originLogIndex)",
]);

export const fundingAbi = parseAbi([
  "function depositTo(address recipient) payable",
  "function debt(address recipient) view returns (uint256)",
  "function reserves(address recipient) view returns (uint256)",
  "function getCallbacks(uint256 txHash) view returns ((uint256,address,uint256,uint256,uint256,bytes)[])",
]);

export type DeploymentContract = { address: Address; transaction: Hash; block: string };
export type BaseDeployment = {
  chainId: number;
  weth?: DeploymentContract;
  usdc?: DeploymentContract;
  pool?: DeploymentContract;
  vault?: DeploymentContract;
  executor?: DeploymentContract;
};
export type LasnaDeployment = { chainId: number; reactor?: DeploymentContract };
