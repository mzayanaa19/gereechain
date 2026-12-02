// Network + contract settings for the website.
// After deploying (deploy.html), paste the new address into contractAddress.
const CONFIG = {
  contractAddress: "", // e.g. "0x1234..."; can also be set with ?c=0x... in the URL
  network: {
    chainId: "0xaa36a7", // Sepolia (11155111). Local Hardhat node: "0x7a69"
    chainName: "Sepolia",
    rpcUrls: ["https://ethereum-sepolia-rpc.publicnode.com"], // local: "http://127.0.0.1:8545"
    blockExplorerUrls: ["https://sepolia.etherscan.io"],
    nativeCurrency: { name: "Sepolia ETH", symbol: "ETH", decimals: 18 },
  },
};

// The address can be overridden from the URL or from localStorage (set by deploy.html).
function contractAddress() {
  const fromUrl = new URLSearchParams(location.search).get("c");
  const addr = fromUrl || CONFIG.contractAddress || localStorage.getItem("geree.contract") || "";
  return ethers.isAddress(addr) ? ethers.getAddress(addr) : "";
}
