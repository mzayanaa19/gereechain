// Deploy with Hardhat: npx hardhat run scripts/deploy.js --network localhost
const { ethers } = require("hardhat");

async function main() {
  const C = await ethers.getContractFactory("GereeChain");
  const c = await C.deploy();
  await c.waitForDeployment();
  console.log("GereeChain deployed to:", await c.getAddress());
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
