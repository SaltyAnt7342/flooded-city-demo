"use strict";

const byId = (id) => document.getElementById(id);
const stage = byId("stage");
const viewport = stage.parentElement;
const outpost = byId("outpost");
const battleEl = byId("battle");
const layer = byId("modal-layer");
const panel = byId("panel");
const effects = byId("effects");
const params = new URLSearchParams(location.search);

if (params.get("screenshot") === "1") {
  document.body.classList.add("screenshot");
}

function resizeStage() {
  stage.style.setProperty("--scale", viewport.getBoundingClientRect().width / 360);
}
new ResizeObserver(resizeStage).observe(viewport);
resizeStage();

const CREW_DEFS = {
  rook: {
    id: "rook",
    name: "Rook",
    role: "Frontline Defender",
    avatar: "assets/rook-avatar.webp",
    full: "assets/rook-full.webp",
    maxHp: 190,
    atk: 6,
    enGain: 17,
    shieldAmt: 32,
    shieldDur: 3,
    stunDur: 1.2,
    weapon: "Iron-Bound Deck Shield",
    skillName: "Brace & Bash",
    skillDesc: "Grants 32 shield for each alive ally (3s) and interrupts a charging enemy."
  },
  maya: {
    id: "maya",
    name: "Capt. Maya",
    role: "Backline Marksman",
    avatar: "assets/maya-avatar.webp",
    full: "assets/maya.webp",
    maxHp: 110,
    atk: 16,
    enGain: 12,
    weapon: "Harpoon Launcher",
    skillName: "Triple Harpoon",
    skillDesc: "Fires 3 heavy harpoons in rapid succession for 3 x 18 DMG (54 total)."
  }
};

const RECIPE = { meat: 2, produce: 1, price: 45 };
const PROJECT_COST = { wood: 60, coins: 140, durationMs: 4000 };

const defaultState = () => ({
  scene: "outpost",
  campLv: 1,
  popCurrent: 2,
  popMax: 4,
  wood: 42,
  produce: 18,
  water: 35,
  coins: 120,
  meat: 0,
  burgers: 0,
  huntWon: false,
  cookedOnce: false,
  soldOnce: false,
  chapter1Claimed: false,
  purifierCollected: false,
  mailUnread: true,
  deckRepairStart: null,
  deckRestored: false,
  cooking: false,
  selectedMapNode: "outpost",
  revealedIngredientSource: false,
  muted: false,
  attempt: 0
});

let state = loadState();
let currentPanel = null;
let panelLocked = false;
let artPromise = null;
let cookingRun = null;
let audioCtx = null;
let repairInterval = null;

function loadState() {
  if (params.get("screenshot") === "1") return defaultState();
  try {
    const raw = sessionStorage.getItem("flooded_city_03b_state");
    if (!raw) return defaultState();
    return { ...defaultState(), ...JSON.parse(raw) };
  } catch {
    return defaultState();
  }
}

function saveState() {
  if (params.get("screenshot") === "1") return;
  try {
    sessionStorage.setItem("flooded_city_03b_state", JSON.stringify(state));
  } catch {}
}

// 调试/观测事件流
const debugEnabled = params.get("debug") === "1";
const sessionLog = { started: performance.now(), events: [] };
function logEvent(name, detail = {}) {
  const sec = ((performance.now() - sessionLog.started) / 1000).toFixed(1);
  const line = `${sec}s ${name} ${Object.keys(detail).length ? JSON.stringify(detail) : ""}`.trim();
  sessionLog.events.push(line);
  if (sessionLog.events.length > 150) sessionLog.events.shift();
  if (debugEnabled) renderDebug();
}

function renderDebug() {
  const toggle = byId("debug-toggle");
  const log = byId("debug-log");
  toggle.textContent = `03b · ${sessionLog.events.at(-1) ?? "ready"} · Lv.${state.campLv}`;
  if (log.hidden) return;
  log.replaceChildren(
    ...sessionLog.events.slice(-8).map((t) => {
      const div = document.createElement("div");
      div.textContent = t;
      return div;
    })
  );
}

if (debugEnabled) {
  byId("debug").hidden = false;
  renderDebug();
}

// Web Audio合成轻量音效
function unlockAudio() {
  if (state.muted) return;
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try { audioCtx = new AC(); } catch { return; }
  }
  if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
}

function playSound(name) {
  if (state.muted || !audioCtx || audioCtx.state !== "running") return;
  const at = audioCtx.currentTime;
  const tones = {
    tap: [[420, 260, 0.05, 0.04]],
    shot: [[520, 120, 0.14, 0.08]],
    hit: [[150, 62, 0.16, 0.12]],
    crit: [[190, 56, 0.24, 0.16], [980, 380, 0.12, 0.09]],
    swell: [[94, 42, 0.28, 0.14]],
    loot: [[523, 523, 0.18, 0.11], [659, 659, 0.2, 0.11, 0.07], [784, 784, 0.24, 0.12, 0.14]],
    cook: [[140, 88, 0.32, 0.09]],
    finish: [[659, 659, 0.18, 0.11], [784, 784, 0.2, 0.11, 0.07], [1047, 1047, 0.28, 0.12, 0.14]]
  };
  for (const [f1, f2, dur, vol, delay = 0] of tones[name] ?? []) {
    const start = at + delay;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = name === "crit" || name === "hit" ? "triangle" : "sine";
    osc.frequency.setValueAtTime(f1, start);
    osc.frequency.exponentialRampToValueAtTime(f2, start + dur);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.exponentialRampToValueAtTime(vol, start + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(start);
    osc.stop(start + dur);
  }
}

function icon(name) {
  return `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

function itemImg(name) {
  const file = { meat: "meat.svg", burger: "burger.svg" }[name] ?? `item-${name}.webp`;
  return `<img src="assets/${file}" alt="">`;
}

function canCook() {
  return !state.cooking && state.meat >= RECIPE.meat && state.produce >= RECIPE.produce && state.burgers === 0;
}

function canAffordRepair() {
  return !state.deckRestored && state.deckRepairStart === null && state.wood >= PROJECT_COST.wood && state.coins >= PROJECT_COST.coins;
}

function isRepairing() {
  return !state.deckRestored && state.deckRepairStart !== null;
}

function checkRepairProgress() {
  if (!isRepairing()) return;
  const elapsed = Date.now() - state.deckRepairStart;
  if (elapsed >= PROJECT_COST.durationMs) {
    state.deckRepairStart = null;
    state.deckRestored = true;
    state.campLv = 2;
    state.popMax = 6;
    saveState();
    playSound("finish");
    logEvent("east_deck_restored", { campLv: 2, popMax: 6 });
    logEvent("crew_slot_unlocked", { slot: 3 });
    updateUI("coins");
    if (currentPanel === "build" || currentPanel === "project") showPanel("project");
  } else if (currentPanel === "project" || currentPanel === "build") {
    const rem = Math.max(0.1, (PROJECT_COST.durationMs - elapsed) / 1000).toFixed(1);
    const btn = byId("repair-progress-label");
    if (btn) btn.textContent = `Repairing East Deck… ${rem}s`;
  }
}

function updateUI(popKey) {
  document.querySelectorAll("[data-wood]").forEach((el) => (el.textContent = state.wood));
  document.querySelectorAll("[data-produce]").forEach((el) => (el.textContent = state.produce));
  document.querySelectorAll("[data-water]").forEach((el) => (el.textContent = state.water));
  document.querySelectorAll("[data-coins]").forEach((el) => (el.textContent = state.coins));

  if (popKey) {
    document.querySelectorAll(`[data-${popKey}]`).forEach((el) => {
      el.classList.remove("resource-pop");
      el.getBoundingClientRect();
      el.classList.add("resource-pop");
    });
  }

  byId("camp-level-label").textContent = `Camp Lv.${state.campLv}`;
  byId("camp-pop-label").textContent = `Crew ${state.popCurrent}/${state.popMax}`;
  byId("mail-shortcut").hidden = !state.mailUnread;

  // 主城底图切换
  const worldImg = byId("world-img");
  const expectedSrc = state.deckRestored ? "assets/outpost-restored.webp" : "assets/outpost-clean.webp";
  if (!worldImg.getAttribute("src").endsWith(expectedSrc)) {
    worldImg.setAttribute("src", expectedSrc);
  }

  // 建筑悬浮名牌状态
  const deckEl = byId("bldg-deck");
  deckEl.classList.toggle("restored", state.deckRestored);
  if (state.deckRestored) {
    byId("deck-title").textContent = "East Deck · Lv.1";
    byId("deck-status").textContent = "Restored";
    byId("deck-status").className = "bldg-status teal";
  } else if (isRepairing()) {
    byId("deck-title").textContent = "East Deck";
    byId("deck-status").textContent = "Repairing…";
    byId("deck-status").className = "bldg-status warm";
  } else {
    byId("deck-title").textContent = "East Deck";
    byId("deck-status").textContent = "Repair Site";
    byId("deck-status").className = "bldg-status warm";
  }

  byId("ws-status").textContent = state.deckRestored ? "Job done" : isRepairing() ? "Repairing…" : "Idle";
  byId("purifier-status").textContent = state.purifierCollected ? "Collected" : "+4 Water";
  byId("purifier-status").className = state.purifierCollected ? "bldg-status" : "bldg-status teal";

  const kEl = byId("bldg-kitchen");
  kEl.classList.toggle("can-cook", canCook());
  const kStatus = byId("kitchen-status");
  if (state.cooking) {
    kStatus.textContent = "Cooking…";
    kStatus.className = "bldg-status warm";
  } else if (state.burgers > 0) {
    kStatus.textContent = "Burger ready";
    kStatus.className = "bldg-status teal";
  } else if (canCook()) {
    kStatus.textContent = "Ready to cook";
    kStatus.className = "bldg-status teal";
  } else {
    kStatus.textContent = "Idle";
    kStatus.className = "bldg-status";
  }

  byId("dock-status").textContent = state.huntWon ? "Haul secured" : "Boat ready";

  // 章节任务条
  const taskCopy = byId("task-copy");
  const claimBtn = byId("task-claim-btn");
  claimBtn.hidden = true;
  if (!state.chapter1Claimed) {
    const progress = (state.huntWon ? 1 : 0) + (state.soldOnce ? 1 : 0);
    taskCopy.textContent = `Chapter 1 · Feed the Crew (${progress}/2)`;
    if (progress === 2) claimBtn.hidden = false;
  } else {
    taskCopy.textContent = state.deckRestored
      ? "Chapter 2 · Expand the Camp (1/1)"
      : "Chapter 2 · Expand the Camp (0/1)";
  }

  byId("slot3-battle-note").textContent = state.deckRestored ? "Open slot" : "Camp Lv.2";
}

// 战斗实例
const battle = new RaftSquadBattle(byId("water"), byId("battle-target"), {
  state(info) {
    byId("wave-pill").textContent = `Wave ${info.wave}/2`;
    const m = String(Math.floor(info.remaining / 60)).padStart(2, "0");
    const s = String(info.remaining % 60).padStart(2, "0");
    byId("clock-pill").textContent = `${m}:${s}`;
    byId("crew-hp-text").textContent = `${info.crewHp} / ${info.crewMax}`;
    byId("crew-hp-fill").style.width = `${(info.crewHp / info.crewMax) * 100}%`;
    byId("enemy-name-text").textContent = info.enemyName;
    byId("enemy-hp-text").textContent = `${info.enemyHp} / ${info.enemyMax}`;
    byId("enemy-hp-fill").style.width = `${(info.enemyHp / info.enemyMax) * 100}%`;

    for (const h of info.heroes) {
      const card = byId(`card-${h.id}`);
      const ready = h.hp > 0 && h.energy >= 100;
      card.classList.toggle("ready", ready);
      card.classList.toggle("down", h.hp <= 0);
      card.querySelector(".hero-ready-tag").hidden = !ready;
      byId(`${h.id}-hp-bar`).style.width = `${(h.hp / h.maxHp) * 100}%`;
      byId(`${h.id}-hp-num`).textContent = h.hp > 0 ? String(h.hp) : "Down";
      byId(`${h.id}-en-bar`).style.width = `${Math.min(100, h.energy)}%`;
      const shEl = byId(`${h.id}-shield-num`);
      if (h.shield > 0) {
        shEl.hidden = false;
        shEl.textContent = `+${h.shield}`;
      } else {
        shEl.hidden = true;
      }
    }
  },
  syncControls(auto, speed) {
    const aBtn = byId("btn-auto");
    aBtn.textContent = auto ? "Auto On" : "Auto Off";
    aBtn.classList.toggle("active", auto);
    aBtn.setAttribute("aria-pressed", String(auto));
    const sBtn = byId("btn-speed");
    sBtn.textContent = `${speed}x`;
    sBtn.classList.toggle("active", speed === 2);
    sBtn.setAttribute("aria-pressed", String(speed === 2));
  },
  callout(msg, danger) {
    const el = byId("battle-callout");
    el.textContent = msg;
    el.classList.toggle("danger", Boolean(danger));
  },
  flashDamage() {
    const v = byId("damage-vignette");
    v.classList.add("flash");
    setTimeout(() => v.classList.remove("flash"), 160);
  },
  sound: playSound,
  event: logEvent,
  win() {
    if (!state.huntWon) {
      state.huntWon = true;
      state.meat += 2;
      saveState();
    }
    playSound("loot");
    showPanel("huntSuccess");
  },
  fail(reason) {
    showPanel("huntFail", reason);
  }
});

function preloadArt() {
  artPromise ??= battle.load().then(() => true, () => {
    artPromise = null;
    return false;
  });
  return artPromise;
}

// 面板渲染定义
const cardHtml = (inner) => `<div class="card-content stack">${inner}</div>`;
const factRow = (vis, label, val) => `<div class="fact">${vis}<span>${label}</span><strong>${val}</strong></div>`;

function buildExpeditionContent() {
  const locked = state.huntWon;
  return cardHtml(`
    <div class="cover"><img src="assets/hunt-scene-squad.webp" alt="Rook and Maya raft squad"><span class="location-tag">${icon("map")}Sunken Plaza</span></div>
    <h3>Sunken Plaza — Armored Croc</h3>
    <div class="facts">
      ${factRow(icon("crew"), "Squad", "Rook & Maya (Slot 3 Locked)")}
      ${factRow(itemImg("meat"), "First-Clear Reward", state.huntWon ? "Claimed (+2 Croc Meat)" : "+2 Croc Meat")}
    </div>
    ${locked
      ? `<div class="message"><strong>Haul secured</strong><p>Fresh Croc Meat is back at the Camp Kitchen for tonight's dinner.</p></div>`
      : `<button class="cta" type="button" data-action="sail">${icon("sail")}SET SAIL</button>`}
  `);
}

function buildSeaMapContent() {
  const sel = state.selectedMapNode;
  let detail = "";
  if (sel === "outpost") {
    detail = `<div class="message"><strong>Outpost (Home)</strong><p>Camp Lv.${state.campLv} · Tap Sunken Plaza across the channel to scout crocodile territory.</p></div>`;
  } else if (sel === "plaza") {
    detail = `
      <div class="message"><strong>Sunken Plaza</strong><p>Armored Croc & Marsh Crocs · Reward: +2 Croc Meat</p></div>
      <button class="cta" type="button" data-action="expedition">${icon("sail")}View Expedition</button>
    `;
  } else {
    detail = `<div class="message"><strong>North Channel (Locked)</strong><p>Fogged frontier waters. Requires Camp Lv.3 to navigate.</p></div>`;
  }

  return cardHtml(`
    <div class="sea-map-wrap">
      <img src="assets/sea-map-clean.webp" alt="Flooded District Sea Map">
      <svg class="sea-routes" viewBox="0 0 100 100" preserveAspectRatio="none">
        <path d="M 26 69 Q 45 55 63.5 42" fill="none" stroke="#f6c765" stroke-width="1.2" stroke-dasharray="2.5 2.5"/>
      </svg>
      <button class="map-node ${sel === "outpost" ? "selected" : ""}" style="left:26%;top:69%;" type="button" data-action="map-node" data-node="outpost">Outpost</button>
      <button class="map-node ${sel === "plaza" ? "selected" : ""}" style="left:63.5%;top:42%;" type="button" data-action="map-node" data-node="plaza">Sunken Plaza</button>
      <button class="map-node locked ${sel === "north" ? "selected" : ""}" style="left:82%;top:20%;" type="button" data-action="map-node" data-node="north">North Channel</button>
    </div>
    ${detail}
  `);
}

function buildProjectContent() {
  const thumb = state.deckRestored ? "assets/east-deck-restored.webp" : "assets/east-deck-damaged.webp";
  const woodOk = state.wood >= PROJECT_COST.wood;
  const coinsOk = state.coins >= PROJECT_COST.coins;
  let actionHtml = "";
  if (state.deckRestored) {
    actionHtml = `<div class="message"><strong class="green">East Deck Restored!</strong><p>Camp Lv.2 reached · Crew capacity increased to 6 · Squad Slot 3 unlocked.</p></div>`;
  } else if (isRepairing()) {
    const rem = Math.max(0.1, (PROJECT_COST.durationMs - (Date.now() - state.deckRepairStart)) / 1000).toFixed(1);
    actionHtml = `<button class="cta" id="repair-progress-label" type="button" disabled>Repairing East Deck… ${rem}s</button>`;
  } else if (canAffordRepair()) {
    actionHtml = `<button class="cta" type="button" data-action="repair-deck">${icon("build")}Repair East Deck</button>`;
  } else {
    const needWood = Math.max(0, PROJECT_COST.wood - state.wood);
    const needCoins = Math.max(0, PROJECT_COST.coins - state.coins);
    const gaps = [];
    if (needWood > 0) gaps.push(`${needWood} more Wood (from Chapter 1 reward)`);
    if (needCoins > 0) gaps.push(`${needCoins} more Coins (from selling food)`);
    actionHtml = `<div class="message"><strong class="warm">Missing materials</strong><p>Need ${gaps.join(" and ")}.</p></div>`;
  }

  return cardHtml(`
    <div class="cover"><img src="${thumb}" alt="East Deck"><span class="location-tag">${icon("build")}East Deck</span></div>
    <h3>${state.deckRestored ? "East Deck · Restored" : "Repair East Deck"}</h3>
    <div class="facts">
      ${factRow(icon("star"), "Camp Upgrade", state.deckRestored ? "Camp Lv.2 (Active)" : "Camp Lv.1 → Lv.2")}
      ${factRow(icon("crew"), "Capacity", state.deckRestored ? "2/6 · Slot 3 Open" : "2/4 → 2/6 · Unlock Slot 3")}
      ${factRow(itemImg("wood"), "Wood Needed", `${state.wood} / ${PROJECT_COST.wood}${woodOk ? " ✓" : ""}`)}
      ${factRow(itemImg("coins"), "Coins Needed", `${state.coins} / ${PROJECT_COST.coins}${coinsOk ? " ✓" : ""}`)}
    </div>
    ${actionHtml}
  `);
}

function buildCrewContent() {
  const r = CREW_DEFS.rook;
  const m = CREW_DEFS.maya;
  const slot3 = state.deckRestored
    ? `<div class="crew-slot-card"><div class="slot-empty-thumb">${icon("crew")}</div><div class="crew-meta"><h4>Slot 3 · Open Slot</h4><p>Unlocked at Camp Lv.2. No crew assigned yet.</p></div></div>`
    : `<div class="crew-slot-card"><div class="slot-empty-thumb">${icon("lock")}</div><div class="crew-meta"><h4>Slot 3 · Locked</h4><p>Requires Camp Lv.2 · Restore East Deck.</p></div></div>`;

  return cardHtml(`
    <div class="crew-slot-card">
      <img src="${r.avatar}" alt="Rook">
      <div class="crew-meta">
        <h4>1 · ${r.name}</h4>
        <p>${r.role} · HP ${r.maxHp} · 6 DMG/s</p>
        <p>${r.skillName}: ${r.skillDesc}</p>
        <div class="tag-row"><span class="mini-pill gold">${r.weapon}</span><button class="mini-pill" type="button" data-action="hero-detail" data-hero="rook">Full Bio</button></div>
      </div>
    </div>
    <div class="crew-slot-card">
      <img src="${m.avatar}" alt="Capt. Maya">
      <div class="crew-meta">
        <h4>2 · ${m.name}</h4>
        <p>${m.role} · HP ${m.maxHp} · 16 DMG/s</p>
        <p>${m.skillName}: ${m.skillDesc}</p>
        <div class="tag-row"><span class="mini-pill gold">${m.weapon}</span><button class="mini-pill" type="button" data-action="hero-detail" data-hero="maya">Full Bio</button></div>
      </div>
    </div>
    ${slot3}
  `);
}

function buildHeroDetail(heroId) {
  const h = CREW_DEFS[heroId];
  return cardHtml(`
    <div class="cover" style="aspect-ratio:1.15;background:#143d49;"><img src="${h.full}" style="object-fit:contain;" alt="${h.name}"></div>
    <h3>${h.name} · ${h.role}</h3>
    <div class="facts">
      ${factRow(icon("shield"), "Health", `${h.maxHp} HP`)}
      ${factRow(icon("harpoon"), "Auto Attack", `${h.atk} DMG / sec`)}
      ${factRow(icon("star"), "Ultimate", `${h.skillName} (+${h.enGain} EN/sec)`)}
    </div>
    <div class="message"><strong>${h.skillName}</strong><p>${h.skillDesc}</p></div>
    <button class="secondary" type="button" data-action="crew">Back to Crew</button>
  `);
}

function buildKitchenContent() {
  if (state.burgers > 0) {
    return cardHtml(`
      <div class="recipe-art"><img src="assets/burger.svg" alt="Grilled Croc Burger"></div>
      <h3>Grilled Croc Burger Ready!</h3>
      <p>Serve this dish to earn Coins for the camp expansion.</p>
      <button class="cta" type="button" data-action="sell">${itemImg("coins")}Sell for ${RECIPE.price} Coins</button>
    `);
  }
  if (canCook()) {
    return cardHtml(`
      <div class="recipe-art"><img src="assets/burger.svg" alt="Grilled Croc Burger"></div>
      <h3>Grilled Croc Burger</h3>
      <div class="facts">
        ${factRow(itemImg("meat"), "2x Croc Meat", `${state.meat} / ${RECIPE.meat}`)}
        ${factRow(itemImg("produce"), "1x Produce", `${state.produce} / ${RECIPE.produce}`)}
        ${factRow(itemImg("coins"), "Sale Price", `+${RECIPE.price} Coins`)}
      </div>
      <button class="cta" type="button" data-action="cook">${icon("pan")}COOK NOW</button>
    `);
  }
  const sourceBox = state.revealedIngredientSource
    ? `<div class="message"><strong>Ingredient Sources</strong><p>Croc Meat can be hunted at Sunken Plaza across the channel.</p></div>
       <button class="secondary" type="button" data-action="view-plaza-map">${icon("map")}View on Map</button>`
    : `<button class="secondary" type="button" data-action="ingredient-sources">Ingredient Sources</button>`;

  return cardHtml(`
    <div class="recipe-art"><img src="assets/burger.svg" alt="Grilled Croc Burger"></div>
    <h3>Grilled Croc Burger</h3>
    <div class="facts">
      ${factRow(itemImg("meat"), "2x Croc Meat", `${state.meat} / ${RECIPE.meat}`)}
      ${factRow(itemImg("produce"), "1x Produce", `${state.produce} / ${RECIPE.produce}`)}
      ${factRow(itemImg("coins"), "Sale Price", `+${RECIPE.price} Coins`)}
    </div>
    <p class="warm">${state.soldOnce ? "Served tonight's special! Fresh meat needed for another batch." : "Out of Croc Meat (0 / 2). Bring back fresh meat to fire up the grill."}</p>
    ${sourceBox}
  `);
}

const panels = {
  profile: () => [
    `Camp Lv.${state.campLv}`,
    cardHtml(`
      <div class="facts">
        ${factRow(icon("crew"), "Camp Population", `${state.popCurrent} / ${state.popMax}`)}
        ${factRow(icon("star"), "Squad Slots", state.deckRestored ? "2 Active · 1 Open" : "2 Active · 1 Locked")}
      </div>
      ${buildHeroDetail("maya")}
    `)
  ],
  more: () => [
    "Camp Menu",
    cardHtml(`
      <button class="secondary" type="button" data-action="sound">${icon(state.muted ? "mute" : "sound")}Sound: ${state.muted ? "Off" : "On"}</button>
      <button class="secondary" type="button" data-action="mail">${icon("mail")}Mail${state.mailUnread ? " (1 Unread)" : ""}</button>
      <button class="secondary" type="button" data-action="supplies">${icon("bag")}Supplies & Shop</button>
      ${debugEnabled ? `<button class="secondary" type="button" data-action="restart">Reset Session (QA)</button>` : ""}
    `)
  ],
  mail: () => {
    state.mailUnread = false;
    saveState();
    updateUI();
    return [
      "Mail",
      cardHtml(`<div class="message"><strong>Welcome aboard, Captain</strong><p>The floating outpost is moored and ready. Watch the water outside the channel and keep the crew fed.</p></div>`)
    ];
  },
  supplies: () => [
    "Supplies",
    cardHtml(`<div class="message"><strong>Trading Post Closed</strong><p>Supply ships are anchored outside the channel until Chapter 2 wraps up.</p></div>`)
  ],
  quests: () => {
    if (!state.chapter1Claimed) {
      const s1 = state.huntWon ? "✓" : "0/1";
      const s2 = state.soldOnce ? "✓" : "0/1";
      const done = state.huntWon && state.soldOnce;
      return [
        "Chapter 1 · Feed the Crew",
        cardHtml(`
          <div class="facts">
            ${factRow(itemImg("meat"), "Bring back 2 Croc Meat", s1)}
            ${factRow(itemImg("burger"), "Sell 1 Grilled Croc Burger", s2)}
          </div>
          ${done
            ? `<button class="cta" type="button" data-action="claim">${itemImg("wood")}Claim +18 Wood</button>`
            : `<p>Complete both steps to earn +18 Wood for expanding the camp.</p>`}
        `)
      ];
    }
    return [
      "Chapter 2 · Expand the Camp",
      cardHtml(`
        <div class="facts">
          ${factRow(icon("build"), "Restore the East Deck", state.deckRestored ? "✓ Complete" : "0/1")}
        </div>
        ${state.deckRestored
          ? `<div class="message"><strong class="green">East Deck restored!</strong><p>The camp grew to Lv.2 and unlocked Squad Slot 3.</p></div>`
          : `<button class="cta" type="button" data-action="project">${icon("build")}View Project</button>`}
      `)
    ];
  },
  map: () => ["Sea Map", buildSeaMapContent()],
  build: () => [
    "Build & Projects",
    cardHtml(`
      <div class="project-card">
        <img src="${state.deckRestored ? "assets/east-deck-restored.webp" : "assets/east-deck-damaged.webp"}" alt="East Deck">
        <div class="project-meta">
          <h4>East Deck ${state.deckRestored ? "· Restored" : ""}</h4>
          <p>Wood ${state.wood}/${PROJECT_COST.wood} · Coins ${state.coins}/${PROJECT_COST.coins}</p>
          <div class="tag-row"><button class="mini-pill gold" type="button" data-action="project">${state.deckRestored ? "View" : "Open Project"}</button></div>
        </div>
      </div>
      <div class="project-card">
        <img src="assets/workshop-clean.webp" alt="Workshop">
        <div class="project-meta"><h4>Workshop · Lv.1</h4><p>${state.deckRestored ? "East Deck job complete." : "Ready to repair East Deck."}</p></div>
      </div>
      <div class="project-card">
        <img src="assets/north-ruins-clean.webp" alt="North Ruins">
        <div class="project-meta"><h4>North Ruins</h4><p>Requires Camp Lv.3.</p></div>
      </div>
    `)
  ],
  project: () => ["Camp Expansion", buildProjectContent()],
  workshop: () => [
    "Workshop · Lv.1",
    cardHtml(`
      <div class="cover"><img src="assets/workshop-clean.webp" alt="Workshop"><span class="location-tag">${icon("build")}Workshop</span></div>
      <p>Assign repairs for floating platforms here.</p>
      <button class="cta" type="button" data-action="project">${icon("build")}Inspect East Deck Project</button>
    `)
  ],
  purifier: () => [
    "Water Purifier · Lv.1",
    cardHtml(`
      <div class="cover"><img src="assets/purifier-clean.webp" alt="Water Purifier"><span class="location-tag">${icon("star")}Purifier</span></div>
      <div class="facts">${factRow(itemImg("water"), "Stored Clean Water", state.purifierCollected ? "0 (Collected)" : "+4 Ready")}</div>
      ${state.purifierCollected
        ? `<p>Filter tank is empty for this session. Upgrade unlocks at Camp Lv.2.</p>`
        : `<button class="cta" type="button" data-action="collect-water">${itemImg("water")}Collect +4 Water</button>`}
    `)
  ],
  ruins: () => [
    "North Ruins",
    cardHtml(`
      <div class="cover"><img src="assets/north-ruins-clean.webp" alt="North Ruins"></div>
      <div class="message"><strong>Locked Territory</strong><p>Requires Camp Lv.3 to clear the mist and anchor new platforms.</p></div>
    `)
  ],
  bag: () => [
    "Cargo Bag",
    cardHtml(`
      <div class="facts">
        ${factRow(itemImg("wood"), "Wood", state.wood)}
        ${factRow(itemImg("produce"), "Produce", state.produce)}
        ${factRow(itemImg("water"), "Water", state.water)}
        ${factRow(itemImg("coins"), "Coins", state.coins)}
        ${factRow(itemImg("meat"), "Croc Meat", state.meat)}
        ${factRow(itemImg("burger"), "Grilled Burger", state.burgers)}
      </div>
      ${state.meat < 2 && !state.huntWon ? `<div class="message"><strong>Need Croc Meat</strong><p>Hunted from Sunken Plaza in the surrounding waters.</p></div>` : ""}
    `)
  ],
  crew: () => ["Crew Roster", buildCrewContent()],
  heroDetail: (id) => [CREW_DEFS[id].name, buildHeroDetail(id)],
  kitchen: () => ["Camp Kitchen · Lv.1", buildKitchenContent()],
  cooking: () => [
    "Camp Kitchen · Cooking",
    cardHtml(`
      <div class="cooking-ingredients">
        <span>${itemImg("meat")} 2x Croc Meat</span>
        <span>${itemImg("produce")} 1x Produce</span>
      </div>
      <button class="skillet-stage" id="skillet-stage" type="button" data-action="flip" data-phase="sear" disabled>
        ${byId("cooking-art").innerHTML}
      </button>
      <div class="cooking-readout">
        <strong id="cooking-status" role="status">Searing Croc Fillet…</strong>
        <progress id="cooking-progress" max="2800" value="0"></progress>
        <p id="pan-tip">Tap the skillet to flip the fillets.</p>
      </div>
    `),
    true
  ],
  expedition: () => ["Hunt Expedition", buildExpeditionContent()],
  retreat: () => [
    "Leave the hunt?",
    cardHtml(`
      <p>You'll return to the outpost without this hunt's catch.</p>
      <div class="actions"><button class="secondary" type="button" data-action="close">KEEP FIGHTING</button><button class="cta" type="button" data-action="retreat">RETREAT</button></div>
    `)
  ],
  huntSuccess: () => [
    "Hunt Complete!",
    cardHtml(`
      <div class="trophy">${icon("star")}${itemImg("meat")}${icon("star")}</div>
      <div class="reward-copy">+2 Croc Meat</div>
      <p>The Armored Croc has been driven out of Sunken Plaza.</p>
      <button class="cta" type="button" data-action="return-camp">${icon("sail")}Return to Camp</button>
    `),
    true
  ],
  huntFail: (reason) => [
    reason === "timeout" ? "Time Expired" : "Squad Overwhelmed",
    cardHtml(`
      <p>${reason === "timeout" ? "The 60s battle timer ran out before clearing the wave." : "Both heroes went down. Try triggering Rook's shield when the croc charges!"}</p>
      <div class="actions">
        <button class="secondary" type="button" data-action="retreat">Return to Camp</button>
        <button class="cta" type="button" data-action="retry-battle">RETRY</button>
      </div>
    `),
    true
  ],
  slot3Info: () => [
    "Squad Slot 3",
    cardHtml(`
      <div class="message"><strong>${state.deckRestored ? "Open Slot" : "Locked Slot"}</strong><p>${state.deckRestored ? "Camp Lv.2 reached! Slot 3 is open for future crew recruitment." : "Restore the East Deck in Camp to reach Camp Lv.2 and unlock Squad Slot 3."}</p></div>
    `)
  ]
};

function showPanel(name, arg) {
  const [title, content, locked] = panels[name](arg);
  currentPanel = name;
  panelLocked = Boolean(locked);
  layer.dataset.panel = name;
  byId("panel-content").innerHTML = `
    <header class="panel-head">
      <h2 id="panel-title">${title}</h2>
      ${locked ? "" : `<button class="close" type="button" data-action="close" aria-label="Close ${title}">${icon("close")}</button>`}
    </header>${content}`;
  layer.hidden = false;
  outpost.inert = true;
  battleEl.inert = true;
  battle.pause(true);
  panel.scrollTop = 0;
  panel.focus({ preventScroll: true });
}

function closePanel() {
  currentPanel = null;
  panelLocked = false;
  layer.hidden = true;
  outpost.inert = state.scene !== "outpost";
  battleEl.inert = state.scene !== "battle";
  battle.pause(false);
}

function switchScene(name) {
  state.scene = name;
  stage.dataset.scene = name;
  outpost.hidden = name !== "outpost";
  battleEl.hidden = name !== "battle";
  outpost.inert = name !== "outpost";
  battleEl.inert = name !== "battle";
  if (name === "outpost") battle.stop();
}

async function launchBattle() {
  const ready = await preloadArt();
  if (!ready) return;
  closePanel();
  state.attempt += 1;
  switchScene("battle");
  logEvent("expedition_start", { attempt: state.attempt });
  battle.start(CREW_DEFS);
}

function startCooking() {
  if (!canCook()) return;
  state.cooking = true;
  state.meat -= RECIPE.meat;
  state.produce -= RECIPE.produce;
  updateUI();
  showPanel("cooking");
  logEvent("cook_start");

  const pan = byId("skillet-stage");
  const prog = byId("cooking-progress");
  const status = byId("cooking-status");
  const tip = byId("pan-tip");
  const phases = [
    { name: "sear", until: 1000, label: "Searing Croc Fillet…" },
    { name: "stack", until: 2100, label: "Adding Fresh Produce & Bun…" },
    { name: "ready", until: 2800, label: "Dish Ready!" }
  ];
  const run = { started: performance.now(), boost: 0, landed: false, phase: 0 };
  cookingRun = run;

  function step(now) {
    const t = now - run.started + run.boost;
    prog.value = Math.min(2800, t);
    if (!run.landed && t >= 350) {
      run.landed = true;
      pan.classList.add("fillets-landed");
      pan.disabled = false;
      playSound("cook");
    }
    while (t >= phases[run.phase].until) {
      run.phase += 1;
      const p = phases[run.phase];
      if (!p) {
        cookingRun = null;
        state.cooking = false;
        state.cookedOnce = true;
        state.burgers = 1;
        saveState();
        playSound("finish");
        updateUI();
        logEvent("cook_ready");
        showPanel("kitchen");
        return;
      }
      pan.dataset.phase = p.name;
      status.textContent = p.label;
      if (p.name === "stack") {
        pan.disabled = true;
        tip.textContent = "Lettuce, tomato & toasted bun";
      } else {
        tip.textContent = `Grilled Croc Burger · Ready to sell`;
      }
    }
    requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

function handleAction(action, btn) {
  unlockAudio();
  if (action === "debug") {
    const log = byId("debug-log");
    log.hidden = !log.hidden;
    btn.setAttribute("aria-expanded", String(!log.hidden));
    renderDebug();
    return;
  }
  if (action === "sound") {
    state.muted = !state.muted;
    saveState();
    playSound("tap");
    if (currentPanel === "more") showPanel("more");
    return;
  }
  if (action === "toggle-auto") {
    playSound("tap");
    battle.setAuto(!battle.auto);
    return;
  }
  if (action === "toggle-speed") {
    playSound("tap");
    battle.setSpeed(battle.speed === 1 ? 2 : 1);
    return;
  }
  if (action === "cast-rook") {
    battle.tryCastSkill("rook", "manual");
    return;
  }
  if (action === "cast-maya") {
    battle.tryCastSkill("maya", "manual");
    return;
  }
  if (action === "slot3-info") {
    playSound("tap");
    showPanel("slot3Info");
    return;
  }

  playSound("tap");
  logEvent("ui_action", { action, panel: currentPanel });

  switch (action) {
    case "close":
      if (currentPanel && !panelLocked) closePanel();
      break;
    case "dock":
    case "hunt":
    case "expedition":
      preloadArt();
      showPanel("expedition");
      break;
    case "map-node":
      state.selectedMapNode = btn.dataset.node;
      showPanel("map");
      break;
    case "view-plaza-map":
      state.selectedMapNode = "plaza";
      showPanel("map");
      break;
    case "ingredient-sources":
      state.revealedIngredientSource = true;
      logEvent("ingredient_sources_viewed");
      showPanel("kitchen");
      break;
    case "sail":
      launchBattle();
      break;
    case "leave":
      showPanel("retreat");
      break;
    case "retreat":
    case "return-camp":
      closePanel();
      switchScene("outpost");
      updateUI(action === "return-camp" ? "produce" : undefined);
      break;
    case "retry-battle":
      closePanel();
      state.attempt += 1;
      logEvent("retry", { attempt: state.attempt });
      battle.start(CREW_DEFS);
      break;
    case "cook":
      startCooking();
      break;
    case "flip":
      if (cookingRun?.landed && cookingRun.phase === 0 && !btn.classList.contains("fillets-flipped")) {
        cookingRun.boost = 220;
        btn.classList.add("fillets-flipped");
        byId("pan-tip").textContent = "Fillets flipped!";
        playSound("cook");
      }
      break;
    case "sell":
      if (state.burgers > 0) {
        state.burgers = 0;
        state.soldOnce = true;
        state.coins += RECIPE.price;
        saveState();
        playSound("loot");
        logEvent("burger_sold", { coins: state.coins });
        closePanel();
        updateUI("coins");
      }
      break;
    case "claim":
      if (!state.chapter1Claimed && state.huntWon && state.soldOnce) {
        state.chapter1Claimed = true;
        state.wood += 18;
        saveState();
        playSound("loot");
        logEvent("chapter1_claimed", { wood: state.wood });
        if (currentPanel === "quests") showPanel("quests");
        updateUI("wood");
      }
      break;
    case "repair-deck":
      if (canAffordRepair()) {
        state.wood -= PROJECT_COST.wood;
        state.coins -= PROJECT_COST.coins;
        state.deckRepairStart = Date.now();
        saveState();
        playSound("cook");
        logEvent("east_deck_repair_start", { wood: state.wood, coins: state.coins });
        updateUI("wood");
        showPanel("project");
      }
      break;
    case "collect-water":
      if (!state.purifierCollected) {
        state.purifierCollected = true;
        state.water += 4;
        saveState();
        playSound("loot");
        logEvent("water_collected", { water: state.water });
        updateUI("water");
        showPanel("purifier");
      }
      break;
    case "hero-detail":
      showPanel("heroDetail", btn.dataset.hero);
      break;
    case "restart":
      state = defaultState();
      saveState();
      closePanel();
      switchScene("outpost");
      updateUI();
      break;
    default:
      if (Object.hasOwn(panels, action)) showPanel(action);
  }
}

stage.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-action]");
  if (!btn) return;
  handleAction(btn.dataset.action, btn);
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && currentPanel && !panelLocked) closePanel();
});

document.addEventListener("visibilitychange", () => {
  if (state.scene === "battle") battle.pause(document.hidden || Boolean(currentPanel));
});

// 预加载完工态主城底图并监听施工倒计时
const preloadRestored = new Image();
preloadRestored.src = "assets/outpost-restored.webp";
repairInterval = setInterval(checkRepairProgress, 150);

updateUI();
