// GereeChain frontend: plain JavaScript + ethers v6, no build step.
// Markup lives in <template> elements in index.html; this file only wires data and events.

const REVIEW_PERIOD = 7 * 24 * 3600; // must match the contract
const ZERO = "0x0000000000000000000000000000000000000000";
const ADDRESS = contractAddress();

const state = { readProvider: null, signer: null, account: null, contract: null, jobs: [] };

const $ = (id) => document.getElementById(id);
const same = (a, b) => a && b && a.toLowerCase() === b.toLowerCase();
const short = (a) => (a && a !== ZERO ? `${a.slice(0, 6)}…${a.slice(-4)}` : "—");
const fmt = (wei) => Number(ethers.formatEther(wei)).toLocaleString(undefined, { maximumFractionDigits: 6 });
const now = () => Math.floor(Date.now() / 1000);

/** Clone a <template> by id. */
function tpl(id) {
  const frag = $(id).content.cloneNode(true);
  applyI18n(frag);
  return frag;
}

/** Fill an element (or fragment) field by class name. */
function fill(root, cls, text) {
  const n = root.querySelector(`.${cls}`);
  if (n) n.textContent = text;
  return n;
}

function emptyState(msgId) {
  const box = tpl("tpl-empty");
  box.querySelector(".empty-text").append(tpl(msgId));
  return box;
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
  if (ADDRESS) state.contract = new ethers.Contract(ADDRESS, ABI, state.signer || state.readProvider);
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
    state.signer = await new ethers.BrowserProvider(window.ethereum).getSigner();
    state.account = await state.signer.getAddress();
    $("connectBtn").textContent = short(state.account);
    $("netChip").classList.add("ok");
    makeContract();
    await loadJobs();
  } catch (e) {
    toast(errMsg(e), "err");
  }
}

// ---------------------------------------------------------------- transactions

function errMsg(e) {
  const data = e?.data || e?.info?.error?.data || e?.error?.data;
  if (data && state.contract) {
    try {
      const parsed = state.contract.interface.parseError(data);
      if (parsed) return `${t("error")}: ${parsed.name}`;
    } catch (_) {}
  }
  if (e?.code === "ACTION_REJECTED") return `${t("error")}: ${t("rejected")}`;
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
  if (!ADDRESS) {
    for (const id of ["openList", "mineList", "profileCard"]) $(id).replaceChildren(emptyState("tpl-msg-noContract"));
    return;
  }
  const explorer = CONFIG.network.blockExplorerUrls?.[0];
  const link = Object.assign(document.createElement("a"), { textContent: short(ADDRESS), target: "_blank", rel: "noopener" });
  if (explorer) link.href = `${explorer}/address/${ADDRESS}`;
  $("contractLink").replaceChildren(link);

  // Open jobs: search + sort
  const q = $("searchBox").value.trim().toLowerCase();
  const sorters = {
    new: (a, b) => b.id - a.id,
    amount: (a, b) => (b.job.remaining > a.job.remaining ? 1 : -1),
    deadline: (a, b) => Number(a.job.deadline - b.job.deadline),
  };
  const open = state.jobs
    .filter((x) => x.job.state === 0n && (!q || x.job.title.toLowerCase().includes(q)))
    .sort(sorters[$("sortSel").value]);
  $("openList").replaceChildren(...(open.length ? open.map(jobCard) : [emptyState("tpl-msg-noOpen")]));

  // My jobs
  const mine = state.account
    ? state.jobs.filter(({ job }) => [job.client, job.freelancer, job.arbiter].some((a) => same(a, state.account)))
    : [];
  $("mineList").replaceChildren(
    ...(!state.account ? [emptyState("tpl-msg-connectFirst")] : mine.length ? mine.map(jobCard) : [emptyState("tpl-msg-noMine")])
  );
  renderProfile();
}

const who = (addr) => (same(addr, state.account) ? `${short(addr)} (${t("you")})` : short(addr));

function timeLeft(seconds) {
  if (seconds <= 0) return t("expired");
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  return d > 0 ? `${d} ${t("days")} ${h} ${t("hours")}` : `${h} ${t("hours")}`;
}

function milestoneRow(m, active) {
  const li = tpl("tpl-ms").firstElementChild;
  li.classList.add(`m${m.state}`);
  li.classList.toggle("cur", active);
  li.dataset.state = m.state;
  fill(li, "m-title", m.title);
  fill(li, "m-amt", fmt(m.amount));
  if (m.proof) {
    // Only real http(s) links become clickable, so on-chain text can't run javascript: URLs.
    const isUrl = /^https?:\/\//i.test(m.proof);
    const n = li.querySelector(isUrl ? ".m-proof" : ".m-proof-text");
    n.textContent = (isUrl ? "↗ " : "") + m.proof.slice(0, 48);
    if (isUrl) n.href = m.proof;
    n.hidden = false;
  }
  return li;
}

/** Decide which action templates the current user sees for a job. */
function actionsFor({ job, ms, ratedByMe }) {
  const list = [];
  if (!state.account) return list;
  const st = Number(job.state);
  const cur = ms[Number(job.current)];
  const isClient = same(job.client, state.account);
  const isFree = same(job.freelancer, state.account);
  const isArb = same(job.arbiter, state.account);

  if (st === 0) {
    if (isClient) list.push("act-cancel");
    else if (!isArb && now() <= Number(job.deadline)) list.push("act-take");
  } else if (st === 1) {
    if (isFree && cur.state === 0n) list.push("act-submit");
    if (cur.state === 1n) {
      const left = Number(cur.submittedAt) + REVIEW_PERIOD - now();
      if (isClient) list.push("act-approve");
      if (isFree && left <= 0) list.push("act-claim");
      if (left > 0) list.push(["act-review-wait", left]);
    }
    if (isClient && cur.state === 0n && now() > Number(job.deadline)) list.push("act-refund");
    if (isClient || isFree) list.push("act-dispute");
  } else if (st === 2 && isArb) {
    list.push("act-resolve");
  } else if (st === 3 && (isClient || isFree) && job.freelancer !== ZERO) {
    list.push(ratedByMe ? "act-rated" : ["act-rate", isClient ? "freelancer" : "client"]);
  }
  return list;
}

function jobCard(entry) {
  const { id, job, ms } = entry;
  const card = tpl("tpl-job").firstElementChild;
  const st = Number(job.state);
  const total = ms.reduce((s, m) => s + m.amount, 0n);
  const paid = ms.filter((m) => m.state === 2n).reduce((s, m) => s + m.amount, 0n);

  card.dataset.state = st;
  card.querySelector(".j-state").classList.add(`s${st}`);
  fill(card, "j-id", `#${id}`);
  fill(card, "j-title", job.title);
  fill(card, "j-client", who(job.client));
  fill(card, "j-freelancer", who(job.freelancer));
  fill(card, "j-arbiter", who(job.arbiter));
  fill(card, "j-deadline", new Date(Number(job.deadline) * 1000).toLocaleDateString());
  fill(card, "j-left", `(${timeLeft(Number(job.deadline) - now())})`);
  fill(card, "j-locked", `${fmt(job.remaining)} / ${fmt(total)}`);
  card.querySelector(".j-bar").style.width = `${total ? Number((paid * 100n) / total) : 0}%`;
  card.querySelector(".j-ms").append(...ms.map((m, i) => milestoneRow(m, st === 1 && i === Number(job.current))));

  const box = card.querySelector(".j-actions");
  for (const item of actionsFor(entry)) {
    const [name, extra] = Array.isArray(item) ? item : [item];
    const frag = tpl(name);
    if (name === "act-review-wait") fill(frag, "a-left", timeLeft(extra));
    if (name === "act-rate") frag.querySelector(extra === "freelancer" ? ".a-for-client" : ".a-for-freelancer").remove();
    box.append(frag);
  }
  box.addEventListener("click", (ev) => onAction(ev, id, box));
  return card;
}

/** One click handler per card: data-act names the contract function. */
function onAction(ev, id, box) {
  const btn = ev.target.closest("[data-act]");
  if (!btn) return;
  const act = btn.dataset.act;
  const input = box.querySelector(".a-input");
  if (act === "submitMilestone") {
    const v = input.value.trim();
    if (v) send(act, id, v);
  } else if (act === "resolveDispute") {
    if (input.value === "") return;
    send(act, id, Math.max(0, Math.min(100, Math.round(Number(input.value)))));
  } else if (act === "rate") {
    send(act, id, Number(btn.dataset.score));
  } else {
    send(act, id);
  }
}

// ---------------------------------------------------------------- profile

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

function ratingNode(avg, count) {
  if (count === 0n) return tpl("tpl-norating");
  const r = tpl("tpl-rating");
  fill(r, "r-stars", stars(avg));
  fill(r, "r-avg", (Number(avg) / 100).toFixed(2));
  fill(r, "r-count", count.toString());
  return r;
}

function profileNode(s, withWithdraw) {
  const p = tpl("tpl-profile");
  fill(p, "p-bal", fmt(s.bal));
  fill(p, "p-earned", fmt(s.earned));
  p.querySelector(".p-rating").append(ratingNode(s.avg, s.count));
  const w = p.querySelector(".p-withdraw");
  if (!withWithdraw) w.closest(".stat").remove();
  else {
    w.disabled = s.bal === 0n;
    w.addEventListener("click", () => send("withdraw"));
  }
  return p;
}

async function renderProfile() {
  const box = $("profileCard");
  if (!state.account) return box.replaceChildren(emptyState("tpl-msg-connectFirst"));
  try {
    box.replaceChildren(profileNode(await profileStats(state.account), true));
  } catch (e) {
    toast(errMsg(e), "err");
  }
}

async function lookup() {
  const addr = $("lookupAddr").value.trim();
  const out = $("lookupResult");
  if (!ethers.isAddress(addr) || !state.contract) return out.replaceChildren();
  const wrap = Object.assign(document.createElement("div"), { className: "profile" });
  wrap.append(profileNode(await profileStats(addr), false));
  out.replaceChildren(wrap);
}

// ---------------------------------------------------------------- create form

function addMsRow() {
  if ($("msRows").children.length >= 5) return;
  const row = tpl("tpl-msrow").firstElementChild;
  row.querySelector(".msAmt").addEventListener("input", updateTotal);
  row.querySelector(".msDel").addEventListener("click", () => {
    if ($("msRows").children.length > 1) row.remove();
    updateTotal();
  });
  $("msRows").append(row);
  updateTotal();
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
  const deadline = Math.floor(new Date($("fDeadline").value + "T23:59:59").getTime() / 1000); // end of chosen day
  const ok = await send("createJob", $("fTitle").value.trim(), $("fArbiter").value.trim(), deadline, titles, amounts, { value: total });
  if (ok) {
    ev.target.reset();
    $("msRows").replaceChildren();
    addMsRow();
    switchTab("mine");
  }
}

// ---------------------------------------------------------------- tabs, theme, init

function switchTab(name) {
  document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  document.querySelectorAll(".panel").forEach((p) => (p.hidden = p.id !== `tab-${name}`));
}

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem("geree.theme", theme);
}

function init() {
  setTheme(localStorage.getItem("geree.theme") || "dark");
  applyI18n();
  $("netChip").textContent = CONFIG.network.chainName;
  document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));
  $("connectBtn").addEventListener("click", connect);
  $("refreshBtn").addEventListener("click", loadJobs);
  $("searchBox").addEventListener("input", render);
  $("sortSel").addEventListener("change", render);
  $("themeBtn").addEventListener("click", () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"));
  $("langBtn").addEventListener("click", () => {
    toggleLang();
    toast("");
    render(); // re-render so runtime strings (time left, "you") switch too
  });
  $("addMsBtn").addEventListener("click", addMsRow);
  $("createForm").addEventListener("submit", createJob);
  $("lookupBtn").addEventListener("click", lookup);
  $("fDeadline").min = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  addMsRow();

  if (window.ethereum) {
    window.ethereum.on?.("accountsChanged", () => location.reload());
    window.ethereum.on?.("chainChanged", () => location.reload());
  }

  state.readProvider = new ethers.JsonRpcProvider(CONFIG.network.rpcUrls[0]);
  makeContract();
  for (const id of ["openList", "mineList"]) $(id).replaceChildren(emptyState("tpl-msg-loading"));
  loadJobs();
}

init();
