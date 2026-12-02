// GereeChain frontend: plain JavaScript + ethers v6, no build step.

const REVIEW_PERIOD = 7 * 24 * 3600; // must match the contract
const ZERO = "0x0000000000000000000000000000000000000000";
const ADDRESS = contractAddress();

const state = {
  readProvider: null, // public RPC, used before a wallet is connected
  signer: null,
  account: null,
  contract: null,
  jobs: [], // [{ id, job, ms, ratedByMe }]
  tab: "open",
};

const $ = (id) => document.getElementById(id);
const same = (a, b) => a && b && a.toLowerCase() === b.toLowerCase();
const short = (a) => (a && a !== ZERO ? `${a.slice(0, 6)}…${a.slice(-4)}` : "—");
const fmt = (wei) => Number(ethers.formatEther(wei)).toLocaleString(undefined, { maximumFractionDigits: 6 });

// Build DOM nodes without innerHTML, so on-chain text can never inject HTML.
function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") n.className = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k in n) n[k] = v;
    else n.setAttribute(k, v);
  }
  n.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return n;
}

function toast(msg, kind = "") {
  const box = $("toast");
  box.textContent = msg;
  box.className = `toast ${kind}`;
  box.hidden = !msg;
  if (kind === "ok") setTimeout(() => (box.hidden = true), 4000);
}

// ---------------------------------------------------------------- wallet

function makeContract() {
  if (!ADDRESS) return;
  const runner = state.signer || state.readProvider;
  state.contract = new ethers.Contract(ADDRESS, ABI, runner);
}

async function ensureNetwork() {
  const want = CONFIG.network.chainId.toLowerCase();
  const have = (await window.ethereum.request({ method: "eth_chainId" })).toLowerCase();
  if (have === want) return;
  toast(t("wrongNet"));
  try {
    await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: want }] });
  } catch (e) {
    if (e.code !== 4902) throw e;
    await window.ethereum.request({ method: "wallet_addEthereumChain", params: [CONFIG.network] });
  }
  toast("");
}

async function connect() {
  if (!window.ethereum) return toast(t("noMetamask"), "err");
  try {
    await window.ethereum.request({ method: "eth_requestAccounts" });
    await ensureNetwork();
    const provider = new ethers.BrowserProvider(window.ethereum);
    state.signer = await provider.getSigner();
    state.account = await state.signer.getAddress();
    $("connectBtn").textContent = short(state.account);
    $("netChip").classList.add("ok");
    makeContract();
    await loadJobs();
  } catch (e) {
    toast(errMsg(e), "err");
  }
}

// ---------------------------------------------------------------- tx helper

function errMsg(e) {
  // Try to decode the contract's custom errors (NotAllowed, BadState, …)
  const data = e?.data || e?.info?.error?.data || e?.error?.data;
  if (data && state.contract) {
    try {
      const parsed = state.contract.interface.parseError(data);
      if (parsed) return `${t("error")}: ${parsed.name}`;
    } catch (_) {}
  }
  if (e?.code === "ACTION_REJECTED") return `${t("error")}: rejected`;
  return `${t("error")}: ${e?.shortMessage || e?.reason || e?.message || e}`;
}

async function send(fn, ...args) {
  if (!state.signer) return toast(t("connectFirst"), "err");
  try {
    toast(t("sending"));
    const tx = await state.contract[fn](...args);
    await tx.wait();
    toast(t("done"), "ok");
    await loadJobs();
    return true;
  } catch (e) {
    toast(errMsg(e), "err");
    return false;
  }
}

// ---------------------------------------------------------------- data

async function loadJobs() {
  if (!state.contract) return render();
  try {
    const count = Number(await state.contract.jobCount());
    const ids = [];
    for (let id = count; id >= 1 && ids.length < 60; id--) ids.push(id);
    state.jobs = await Promise.all(
      ids.map(async (id) => {
        const [job, ms, ratedByMe] = await Promise.all([
          state.contract.getJob(id),
          state.contract.getMilestones(id),
          state.account ? state.contract.hasRated(id, state.account) : false,
        ]);
        return { id, job, ms, ratedByMe };
      })
    );
  } catch (e) {
    toast(errMsg(e), "err");
  }
  render();
}

// ---------------------------------------------------------------- render

function render() {
  applyI18n();
  $("langBtn").textContent = LANG === "mn" ? "EN" : "MN";
  if (state.account) $("connectBtn").textContent = short(state.account);
  if (!ADDRESS) {
    const msg = el("p", { class: "empty", textContent: t("noContract") });
    $("openList").replaceChildren(msg);
    $("mineList").replaceChildren(msg.cloneNode(true));
    $("profileCard").replaceChildren(msg.cloneNode(true));
    return;
  }
  const explorer = CONFIG.network.blockExplorerUrls?.[0];
  $("contractLink").replaceChildren(
    explorer ? el("a", { href: `${explorer}/address/${ADDRESS}`, target: "_blank", rel: "noopener", textContent: short(ADDRESS) }) : short(ADDRESS)
  );

  const open = state.jobs.filter((x) => x.job.state === 0n);
  const mine = state.account
    ? state.jobs.filter(({ job }) => [job.client, job.freelancer, job.arbiter].some((a) => same(a, state.account)))
    : [];

  $("openList").replaceChildren(...(open.length ? open.map(jobCard) : [el("p", { class: "empty", textContent: t("noOpen") })]));
  $("mineList").replaceChildren(
    ...(!state.account
      ? [el("p", { class: "empty", textContent: t("connectFirst") })]
      : mine.length
      ? mine.map(jobCard)
      : [el("p", { class: "empty", textContent: t("noMine") })])
  );
  renderProfile();
}

function who(addr) {
  return same(addr, state.account) ? `${short(addr)} (${t("you")})` : short(addr);
}

function timeLeft(seconds) {
  if (seconds <= 0) return t("expired");
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  return d > 0 ? `${d} ${t("days")} ${h} ${t("hours")}` : `${h} ${t("hours")}`;
}

function safeLink(url) {
  return /^https?:\/\//i.test(url) ? el("a", { href: url, target: "_blank", rel: "noopener noreferrer", textContent: "↗ " + url.slice(0, 40) }) : el("small", { textContent: url });
}

function jobCard({ id, job, ms, ratedByMe }) {
  const now = Math.floor(Date.now() / 1000);
  const st = Number(job.state);
  const cur = Number(job.current);
  const total = ms.reduce((s, m) => s + m.amount, 0n);
  const paid = ms.filter((m) => m.state === 2n).reduce((s, m) => s + m.amount, 0n);
  const pct = total ? Number((paid * 100n) / total) : 0;
  const me = state.account;
  const isClient = same(job.client, me);
  const isFree = same(job.freelancer, me);
  const isArb = same(job.arbiter, me);
  const curMs = ms[cur];

  const list = el(
    "ul",
    { class: "ms" },
    ms.map((m, i) =>
      el(
        "li",
        { class: `m${m.state} ${i === cur && st === 1 ? "cur" : ""}` },
        el("span", { class: "dot" }),
        el("div", {}, m.title, el("small", { textContent: t("ms")[Number(m.state)] }), m.proof ? safeLink(m.proof) : null),
        el("b", { textContent: `${fmt(m.amount)} ETH` })
      )
    )
  );

  // Role-specific actions
  const actions = el("div", { class: "actions" });
  if (state.account) {
    if (st === 0) {
      if (isClient) actions.append(el("button", { class: "ghost", textContent: t("cancel"), onclick: () => send("cancelJob", id) }));
      else if (!isArb && now <= Number(job.deadline)) actions.append(el("button", { textContent: t("take"), onclick: () => send("takeJob", id) }));
    }
    if (st === 1) {
      if (isFree && curMs.state === 0n) {
        const inp = el("input", { placeholder: t("proofPh") });
        actions.append(inp, el("button", { class: "blue", textContent: t("submit"), onclick: () => inp.value.trim() && send("submitMilestone", id, inp.value.trim()) }));
      }
      if (curMs.state === 1n) {
        const left = Number(curMs.submittedAt) + REVIEW_PERIOD - now;
        if (isClient) actions.append(el("button", { textContent: t("approve"), onclick: () => send("approveMilestone", id) }));
        if (isFree && left <= 0) actions.append(el("button", { textContent: t("claim"), onclick: () => send("claimAfterReview", id) }));
        if (left > 0) actions.append(el("span", { class: "hint", textContent: `${t("reviewIn")}: ${timeLeft(left)}` }));
      }
      if (isClient && curMs.state === 0n && now > Number(job.deadline))
        actions.append(el("button", { class: "ghost", textContent: t("refund"), onclick: () => send("refundAfterDeadline", id) }));
      if (isClient || isFree) actions.append(el("button", { class: "danger small", textContent: t("dispute"), onclick: () => send("openDispute", id) }));
    }
    if (st === 2 && isArb) {
      const p = el("input", { type: "number", min: 0, max: 100, placeholder: t("percentPh") });
      actions.append(p, el("button", { class: "purple", textContent: t("resolve"), onclick: () => p.value !== "" && send("resolveDispute", id, Math.max(0, Math.min(100, Number(p.value)))) }));
    }
    if (st === 3 && (isClient || isFree) && job.freelancer !== ZERO) {
      if (ratedByMe) actions.append(el("span", { class: "hint", textContent: `✓ ${t("rated")}` }));
      else
        actions.append(
          el("span", { class: "hint", textContent: `${t("rate")} ${isClient ? t("freelancer") : t("client")}:` }),
          ...[1, 2, 3, 4, 5].map((s) => el("button", { class: "ghost small", textContent: "★".repeat(s), onclick: () => send("rate", id, s) }))
        );
    }
  }

  const deadlineLeft = Number(job.deadline) - now;
  return el(
    "article",
    { class: "card job" },
    el("div", { class: "head" }, el("h3", { textContent: `#${id} ${job.title}` }), el("span", { class: `badge s${st}`, textContent: t("st")[st] })),
    el(
      "div",
      { class: "meta" },
      el("span", {}, `${t("client")}: `, el("code", { textContent: who(job.client) })),
      el("span", {}, `${t("freelancer")}: `, el("code", { textContent: who(job.freelancer) })),
      el("span", {}, `${t("arbiterRole")}: `, el("code", { textContent: who(job.arbiter) })),
      el("span", { textContent: `${t("deadlineLeft")}: ${new Date(Number(job.deadline) * 1000).toLocaleDateString()} (${timeLeft(deadlineLeft)})` }),
      el("span", { textContent: `${t("remaining")}: ${fmt(job.remaining)} / ${fmt(total)} ETH` })
    ),
    el("div", { class: "progress" }, el("i", { style: `width:${pct}%` })),
    list,
    actions
  );
}

function stars(avgTimes100) {
  const full = Math.round(Number(avgTimes100) / 100);
  return "★".repeat(full) + "☆".repeat(5 - full);
}

async function profileStats(addr) {
  const [bal, earned, rep] = await Promise.all([
    state.contract.balances(addr),
    state.contract.totalEarned(addr),
    state.contract.reputation(addr),
  ]);
  return { bal, earned, avg: rep[0], count: rep[1] };
}

function statBox(k, v) {
  return el("div", { class: "stat" }, el("div", { class: "k", textContent: k }), el("div", { class: "v" }, v));
}

function ratingNode(avg, count) {
  return count === 0n
    ? el("span", { class: "empty", textContent: t("noRating") })
    : el("span", {}, el("span", { class: "stars", textContent: stars(avg) }), ` ${(Number(avg) / 100).toFixed(2)} (${count} ${t("reviews")})`);
}

async function renderProfile() {
  const box = $("profileCard");
  if (!state.account) return box.replaceChildren(el("p", { class: "empty", textContent: t("connectFirst") }));
  try {
    const s = await profileStats(state.account);
    box.replaceChildren(
      statBox(t("balance"), el("span", {}, `${fmt(s.bal)} ETH `, el("button", { class: "small", textContent: t("withdraw"), disabled: s.bal === 0n, onclick: () => send("withdraw") }))),
      statBox(t("earned"), `${fmt(s.earned)} ETH`),
      statBox(t("rating"), ratingNode(s.avg, s.count))
    );
  } catch (e) {
    box.replaceChildren(el("p", { class: "empty", textContent: errMsg(e) }));
  }
}

async function lookup() {
  const addr = $("lookupAddr").value.trim();
  const out = $("lookupResult");
  if (!ethers.isAddress(addr) || !state.contract) return out.replaceChildren();
  const s = await profileStats(addr);
  out.replaceChildren(el("div", { class: "profile" }, statBox(t("earned"), `${fmt(s.earned)} ETH`), statBox(t("rating"), ratingNode(s.avg, s.count))));
}

// ---------------------------------------------------------------- create form

function msRow(title = "", amount = "") {
  const row = el(
    "div",
    { class: "msrow" },
    el("input", { class: "msTitle", required: true, maxLength: 80, placeholder: t("msTitlePh"), value: title }),
    el("input", { class: "msAmt", type: "number", min: "0.000001", step: "any", required: true, placeholder: "ETH", value: amount, oninput: updateTotal }),
    el("button", { type: "button", class: "ghost", textContent: "×", onclick: () => { if ($("msRows").children.length > 1) { row.remove(); updateTotal(); } } })
  );
  return row;
}

function updateTotal() {
  let sum = 0n;
  for (const inp of document.querySelectorAll(".msAmt")) {
    try { if (inp.value) sum += ethers.parseEther(inp.value); } catch (_) {}
  }
  $("fTotal").textContent = fmt(sum);
  $("addMsBtn").disabled = $("msRows").children.length >= 5;
}

async function createJob(ev) {
  ev.preventDefault();
  if (!state.signer) return toast(t("connectFirst"), "err");
  const titles = [...document.querySelectorAll(".msTitle")].map((i) => i.value.trim());
  let amounts;
  try {
    amounts = [...document.querySelectorAll(".msAmt")].map((i) => ethers.parseEther(i.value));
  } catch (e) {
    return toast(errMsg(e), "err");
  }
  const total = amounts.reduce((a, b) => a + b, 0n);
  // deadline = end of the chosen day (local time)
  const deadline = Math.floor(new Date($("fDeadline").value + "T23:59:59").getTime() / 1000);
  const ok = await send("createJob", $("fTitle").value.trim(), $("fArbiter").value.trim(), deadline, titles, amounts, { value: total });
  if (ok) {
    ev.target.reset();
    $("msRows").replaceChildren(msRow());
    updateTotal();
    switchTab("mine");
  }
}

// ---------------------------------------------------------------- tabs & init

function switchTab(name) {
  state.tab = name;
  document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  document.querySelectorAll(".panel").forEach((p) => (p.hidden = p.id !== `tab-${name}`));
}

function init() {
  applyI18n();
  $("netChip").textContent = CONFIG.network.chainName;
  document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));
  $("connectBtn").addEventListener("click", connect);
  $("refreshBtn").addEventListener("click", loadJobs);
  $("langBtn").addEventListener("click", () => {
    LANG = LANG === "mn" ? "en" : "mn";
    localStorage.setItem("geree.lang", LANG);
    toast("");
    render();
    document.querySelectorAll(".msTitle").forEach((i) => (i.placeholder = t("msTitlePh")));
  });
  $("addMsBtn").addEventListener("click", () => { $("msRows").append(msRow()); updateTotal(); });
  $("createForm").addEventListener("submit", createJob);
  $("lookupBtn").addEventListener("click", lookup);
  $("msRows").append(msRow());
  const minDate = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  $("fDeadline").min = minDate;
  updateTotal();

  if (window.ethereum) {
    window.ethereum.on?.("accountsChanged", () => location.reload());
    window.ethereum.on?.("chainChanged", () => location.reload());
  }

  state.readProvider = new ethers.JsonRpcProvider(CONFIG.network.rpcUrls[0]);
  makeContract();
  if (!ADDRESS) toast(t("noContract"), "err");
  loadJobs();
}

init();
