const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time, loadFixture } = require("@nomicfoundation/hardhat-toolbox/network-helpers");

const eth = (v) => ethers.parseEther(v);
const DAY = 24 * 60 * 60;

// Job state & milestone state, same order as the Solidity enums
const J = { Open: 0n, Active: 1n, Disputed: 2n, Closed: 3n, Cancelled: 4n };
const M = { Pending: 0n, Submitted: 1n, Paid: 2n, Refunded: 3n };

describe("GereeChain", function () {
  async function deploy() {
    const [client, freelancer, arbiter, stranger] = await ethers.getSigners();
    const C = await ethers.getContractFactory("GereeChain");
    const c = await C.deploy();
    return { c, client, freelancer, arbiter, stranger };
  }

  async function withJob() {
    const f = await deploy();
    const deadline = (await time.latest()) + 30 * DAY;
    await f.c
      .connect(f.client)
      .createJob("Logo + website", f.arbiter.address, deadline, ["Logo", "Website"], [eth("1"), eth("2")], {
        value: eth("3"),
      });
    return { ...f, id: 1n, deadline };
  }

  async function activeJob() {
    const f = await withJob();
    await f.c.connect(f.freelancer).takeJob(f.id);
    return f;
  }

  describe("createJob", function () {
    it("stores the job and its milestones", async function () {
      const { c, client, arbiter, id } = await loadFixture(withJob);
      const job = await c.getJob(id);
      expect(job.client).to.equal(client.address);
      expect(job.arbiter).to.equal(arbiter.address);
      expect(job.state).to.equal(J.Open);
      expect(job.remaining).to.equal(eth("3"));
      const ms = await c.getMilestones(id);
      expect(ms.length).to.equal(2);
      expect(ms[1].amount).to.equal(eth("2"));
      expect(await ethers.provider.getBalance(await c.getAddress())).to.equal(eth("3"));
    });

    it("rejects bad input", async function () {
      const { c, client, arbiter } = await loadFixture(deploy);
      const dl = (await time.latest()) + DAY;
      // amounts do not match msg.value
      await expect(
        c.createJob("x", arbiter.address, dl, ["a"], [eth("1")], { value: eth("2") })
      ).to.be.revertedWithCustomError(c, "BadInput");
      // client cannot be the arbiter
      await expect(
        c.createJob("x", client.address, dl, ["a"], [eth("1")], { value: eth("1") })
      ).to.be.revertedWithCustomError(c, "BadInput");
      // more than 5 milestones
      const six = Array(6).fill(eth("1"));
      await expect(
        c.createJob("x", arbiter.address, dl, Array(6).fill("m"), six, { value: eth("6") })
      ).to.be.revertedWithCustomError(c, "BadInput");
      // deadline in the past
      await expect(
        c.createJob("x", arbiter.address, 1, ["a"], [eth("1")], { value: eth("1") })
      ).to.be.revertedWithCustomError(c, "BadInput");
    });
  });

  describe("take & cancel", function () {
    it("client and arbiter cannot take the job", async function () {
      const { c, client, arbiter, id } = await loadFixture(withJob);
      await expect(c.connect(client).takeJob(id)).to.be.revertedWithCustomError(c, "NotAllowed");
      await expect(c.connect(arbiter).takeJob(id)).to.be.revertedWithCustomError(c, "NotAllowed");
    });

    it("client can cancel an open job and withdraw the refund", async function () {
      const { c, client, id } = await loadFixture(withJob);
      await c.connect(client).cancelJob(id);
      expect((await c.getJob(id)).state).to.equal(J.Cancelled);
      expect(await c.balances(client.address)).to.equal(eth("3"));
      await expect(c.connect(client).withdraw()).to.changeEtherBalance(client, eth("3"));
    });

    it("cannot cancel after a freelancer took it", async function () {
      const { c, client, id } = await loadFixture(activeJob);
      await expect(c.connect(client).cancelJob(id)).to.be.revertedWithCustomError(c, "BadState");
    });
  });

  describe("milestones", function () {
    it("full happy path pays each milestone and closes the job", async function () {
      const { c, client, freelancer, id } = await loadFixture(activeJob);

      await c.connect(freelancer).submitMilestone(id, "https://example.com/logo");
      expect((await c.getMilestones(id))[0].state).to.equal(M.Submitted);
      await c.connect(client).approveMilestone(id);
      expect(await c.balances(freelancer.address)).to.equal(eth("1"));
      expect((await c.getJob(id)).current).to.equal(1n);

      await c.connect(freelancer).submitMilestone(id, "https://example.com/site");
      await c.connect(client).approveMilestone(id);

      const job = await c.getJob(id);
      expect(job.state).to.equal(J.Closed);
      expect(job.remaining).to.equal(0n);
      expect(await c.totalEarned(freelancer.address)).to.equal(eth("3"));
      await expect(c.connect(freelancer).withdraw()).to.changeEtherBalance(freelancer, eth("3"));
    });

    it("only the freelancer submits, only the client approves", async function () {
      const { c, client, stranger, freelancer, id } = await loadFixture(activeJob);
      await expect(c.connect(stranger).submitMilestone(id, "x")).to.be.revertedWithCustomError(c, "NotAllowed");
      await c.connect(freelancer).submitMilestone(id, "x");
      await expect(c.connect(freelancer).approveMilestone(id)).to.be.revertedWithCustomError(c, "NotAllowed");
      await expect(c.connect(client).approveMilestone(id)).to.emit(c, "MilestonePaid");
    });

    it("cannot approve a milestone that was not submitted", async function () {
      const { c, client, id } = await loadFixture(activeJob);
      await expect(c.connect(client).approveMilestone(id)).to.be.revertedWithCustomError(c, "BadState");
    });
  });

  describe("timeouts", function () {
    it("freelancer can claim after the 7-day review period", async function () {
      const { c, freelancer, id } = await loadFixture(activeJob);
      await c.connect(freelancer).submitMilestone(id, "x");
      await expect(c.connect(freelancer).claimAfterReview(id)).to.be.revertedWithCustomError(c, "TooEarly");
      await time.increase(7 * DAY);
      await expect(c.connect(freelancer).claimAfterReview(id))
        .to.emit(c, "MilestonePaid")
        .withArgs(id, 0, eth("1"), true);
      expect(await c.balances(freelancer.address)).to.equal(eth("1"));
    });

    it("client gets the rest back if the deadline passes without a submission", async function () {
      const { c, client, freelancer, id } = await loadFixture(activeJob);
      await c.connect(freelancer).submitMilestone(id, "x");
      await c.connect(client).approveMilestone(id); // milestone 0 paid
      await expect(c.connect(client).refundAfterDeadline(id)).to.be.revertedWithCustomError(c, "TooEarly");
      await time.increase(31 * DAY);
      await c.connect(client).refundAfterDeadline(id);
      expect(await c.balances(client.address)).to.equal(eth("2"));
      expect((await c.getJob(id)).state).to.equal(J.Closed);
      expect((await c.getMilestones(id))[1].state).to.equal(M.Refunded);
    });

    it("freelancer cannot submit after the deadline", async function () {
      const { c, freelancer, id } = await loadFixture(activeJob);
      await time.increase(31 * DAY);
      await expect(c.connect(freelancer).submitMilestone(id, "x")).to.be.revertedWithCustomError(c, "Expired");
    });
  });

  describe("disputes", function () {
    it("arbiter splits the locked ETH by percentage", async function () {
      const { c, client, freelancer, arbiter, id } = await loadFixture(activeJob);
      await c.connect(freelancer).submitMilestone(id, "x");
      await c.connect(client).openDispute(id);
      expect((await c.getJob(id)).state).to.equal(J.Disputed);

      // nobody can approve or claim while disputed
      await expect(c.connect(client).approveMilestone(id)).to.be.revertedWithCustomError(c, "BadState");

      await expect(c.connect(client).resolveDispute(id, 50)).to.be.revertedWithCustomError(c, "NotAllowed");
      await expect(c.connect(arbiter).resolveDispute(id, 101)).to.be.revertedWithCustomError(c, "BadInput");

      await c.connect(arbiter).resolveDispute(id, 70);
      expect(await c.balances(freelancer.address)).to.equal(eth("2.1"));
      expect(await c.balances(client.address)).to.equal(eth("0.9"));
      expect((await c.getJob(id)).state).to.equal(J.Closed);
    });

    it("strangers cannot open a dispute", async function () {
      const { c, stranger, id } = await loadFixture(activeJob);
      await expect(c.connect(stranger).openDispute(id)).to.be.revertedWithCustomError(c, "NotAllowed");
    });
  });

  describe("reputation", function () {
    async function closedJob() {
      const f = await activeJob();
      await f.c.connect(f.freelancer).submitMilestone(f.id, "a");
      await f.c.connect(f.client).approveMilestone(f.id);
      await f.c.connect(f.freelancer).submitMilestone(f.id, "b");
      await f.c.connect(f.client).approveMilestone(f.id);
      return f;
    }

    it("both sides rate each other once", async function () {
      const { c, client, freelancer, id } = await loadFixture(closedJob);
      await c.connect(client).rate(id, 5);
      await c.connect(freelancer).rate(id, 4);
      await expect(c.connect(client).rate(id, 5)).to.be.revertedWithCustomError(c, "BadState");

      const [avgF, countF] = await c.reputation(freelancer.address);
      expect(avgF).to.equal(500n);
      expect(countF).to.equal(1n);
      const [avgC] = await c.reputation(client.address);
      expect(avgC).to.equal(400n);
    });

    it("rejects invalid ratings and early ratings", async function () {
      const { c, client, stranger, id } = await loadFixture(closedJob);
      await expect(c.connect(client).rate(id, 0)).to.be.revertedWithCustomError(c, "BadInput");
      await expect(c.connect(client).rate(id, 6)).to.be.revertedWithCustomError(c, "BadInput");
      await expect(c.connect(stranger).rate(id, 3)).to.be.revertedWithCustomError(c, "NotAllowed");

      const { c: c2, client: cl2, id: id2 } = await activeJob();
      await expect(c2.connect(cl2).rate(id2, 5)).to.be.revertedWithCustomError(c2, "BadState");
    });
  });

  describe("edge cases", function () {
    it("emits JobCreated with the total amount", async function () {
      const { c, client, arbiter } = await loadFixture(deploy);
      const dl = (await time.latest()) + DAY;
      await expect(c.connect(client).createJob("x", arbiter.address, dl, ["a", "b"], [eth("1"), eth("0.5")], { value: eth("1.5") }))
        .to.emit(c, "JobCreated")
        .withArgs(1n, client.address, arbiter.address, eth("1.5"));
    });

    it("nobody can take a job after its deadline", async function () {
      const { c, freelancer, id } = await loadFixture(withJob);
      await time.increase(31 * DAY);
      await expect(c.connect(freelancer).takeJob(id)).to.be.revertedWithCustomError(c, "Expired");
    });

    it("an auto-claim on the last milestone closes the job", async function () {
      const { c, client, freelancer, id } = await loadFixture(activeJob);
      await c.connect(freelancer).submitMilestone(id, "a");
      await c.connect(client).approveMilestone(id);
      await c.connect(freelancer).submitMilestone(id, "b");
      await time.increase(7 * DAY);
      await c.connect(freelancer).claimAfterReview(id);
      expect((await c.getJob(id)).state).to.equal(J.Closed);
      expect(await c.totalEarned(freelancer.address)).to.equal(eth("3"));
    });

    it("dispute rulings of 0% and 100% send everything to one side", async function () {
      const { c, client, freelancer, arbiter, id } = await loadFixture(activeJob);
      await c.connect(freelancer).openDispute(id);
      await c.connect(arbiter).resolveDispute(id, 0);
      expect(await c.balances(client.address)).to.equal(eth("3"));
      expect(await c.balances(freelancer.address)).to.equal(0n);
    });
  });

  it("withdraw with zero balance reverts", async function () {
    const { c, stranger } = await loadFixture(deploy);
    await expect(c.connect(stranger).withdraw()).to.be.revertedWithCustomError(c, "BadState");
  });
});
