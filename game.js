"use strict";

const byId = (id) => document.getElementById(id);
const stage = byId("stage");
const viewport = stage.parentElement;
const outpost = byId("outpost");
const battle = byId("battle");
const target = byId("battle-target");
const layer = byId("modal-layer");
const panel = byId("panel");
const effects = byId("effects");
const params = new URLSearchParams(location.search);
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

const settings = { muted: false };
const recipe = { meat: 2, produce: 1, coins: 45 };
const state = { scene: "outpost", meat: 0, produce: 18, coins: 120, cooked: false, cooking: false };
const cookingPhases = [
  { name: "sear", until: 1200, label: "Searing Croc Fillet…" },
  { name: "stack", until: 2400, label: "Adding Fresh Produce & Bun…" },
  { name: "ready", until: 3200, label: "Dish Ready!" }
];
const filletsLandAt = 420;
let cookingRun = null;
let currentPanel = null;
let panelLocked = false;
let returnFocus = null;
let artRequest = null;
let audioContext;
let noiseBuffer;

stage.dataset.icon = params.get("icon") === "v1" ? "v1" : "v2";
stage.dataset.labels = params.get("labels") === "1" ? "1" : "0";
new ResizeObserver(() => {
  stage.style.setProperty("--scale", viewport.getBoundingClientRect().width / HarpoonHunt.width);
}).observe(viewport);

function icon(name) {
  return `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

function item(name, description = "") {
  const file = { meat: "meat.svg", burger: "burger.svg" }[name] ?? `item-${name}.webp`;
  return `<img src="assets/${file}" alt="${description}">`;
}

function sound(name) {
  if (settings.muted || !audioContext || audioContext.state !== "running") return;
  const at = audioContext.currentTime;
  const tones = {
    tap: [[410, 260, .055, .042]],
    shot: [[540, 110, .19, .13]],
    miss: [[175, 64, .17, .10]],
    hit: [[145, 57, .23, .19], [550, 220, .095, .10]],
    crit: [[177, 50, .31, .22], [1040, 360, .15, .12]],
    swell: [[93, 44, .28, .15]],
    loot: [[523, 523, .23, .13], [659, 659, .25, .12, .085], [784, 784, .29, .14, .17]],
    cook: [[132, 85, .38, .10]],
    finish: [[659, 659, .21, .12], [784, 784, .23, .13, .08], [1047, 1047, .32, .13, .17]]
  };
  for (const [high, low, duration, volume, delay = 0] of tones[name] ?? []) {
    const start = at + delay;
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.type = name === "hit" || name === "crit" ? "triangle" : "sine";
    oscillator.frequency.setValueAtTime(high, start);
    oscillator.frequency.exponentialRampToValueAtTime(low, start + duration);
    gain.gain.setValueAtTime(.001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + .012);
    gain.gain.exponentialRampToValueAtTime(.001, start + duration);
    oscillator.connect(gain).connect(audioContext.destination);
    oscillator.start(start);
    oscillator.stop(start + duration);
  }

  const textures = {
    shot: [.17, 1180, .09],
    miss: [.17, 690, .1],
    hit: [.2, 840, .12],
    crit: [.24, 1240, .14],
    swell: [.3, 510, .12],
    cook: [.87, 2260, .12]
  };
  if (!(name in textures)) return;
  if (!noiseBuffer) {
    noiseBuffer = audioContext.createBuffer(1, audioContext.sampleRate, audioContext.sampleRate);
    const samples = noiseBuffer.getChannelData(0);
    for (let index = 0; index < samples.length; index += 1) samples[index] = 2 * Math.random() - 1;
  }
  const [duration, frequency, volume] = textures[name];
  const source = audioContext.createBufferSource();
  const filter = audioContext.createBiquadFilter();
  const gain = audioContext.createGain();
  source.buffer = noiseBuffer;
  filter.type = "bandpass";
  filter.frequency.value = frequency;
  filter.Q.value = .85;
  gain.gain.setValueAtTime(.001, at);
  gain.gain.linearRampToValueAtTime(volume, at + .02);
  gain.gain.exponentialRampToValueAtTime(.001, at + duration);
  source.connect(filter).connect(gain).connect(audioContext.destination);
  source.start(at, Math.random() * (1 - duration), duration);
}

function unlockAudio() {
  if (settings.muted) return;
  if (!audioContext) {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try { audioContext = new Audio(); } catch { return; }
  }
  if (audioContext.state === "suspended") audioContext.resume().catch(() => {});
}

function updateSoundButtons() {
  const button = byId("battle-sound").closest("button");
  button.setAttribute("aria-label", settings.muted ? "Unmute sound" : "Mute sound");
  button.setAttribute("aria-pressed", String(!settings.muted));
  byId("battle-sound").setAttribute("href", settings.muted ? "#i-mute" : "#i-sound");
  const menuButton = byId("sound-setting");
  if (!menuButton) return;
  menuButton.innerHTML = `${icon(settings.muted ? "mute" : "sound")} Sound: ${settings.muted ? "Off" : "On"}`;
  menuButton.setAttribute("aria-pressed", String(!settings.muted));
}

const inspect = byId("debug");
const debugEnabled = params.get("debug") === "1";
const session = { started: performance.now(), ended: null, first: null, offPath: 0, misses: 0, events: [] };
const outpostRoute = new Set(["hunt", "dock", "kitchen", "bag", "quests"]);
const returningRoute = new Set(["kitchen", "bag", "quests"]);

function elapsed() {
  return ((session.ended ?? performance.now()) - session.started) / 1000;
}

function inspectEvent(label) {
  if (!debugEnabled) return;
  session.events.push(`${elapsed().toFixed(1)}s  ${label}`);
  if (session.events.length > 100) session.events.shift();
  renderDebug();
}

function renderDebug() {
  const toggle = byId("debug-toggle");
  const log = byId("debug-log");
  toggle.textContent = `First: ${session.first ?? "—"} · Off-path ${session.offPath} · Miss ${session.misses} · ${elapsed().toFixed(1)}s`;
  if (log.hidden) return;
  log.replaceChildren(...session.events.slice(-7).map((entry) => {
    const line = document.createElement("div");
    line.textContent = entry;
    return line;
  }));
}

if (debugEnabled) {
  inspect.hidden = false;
  renderDebug();
  setInterval(renderDebug, 250);
  stage.addEventListener("click", (event) => {
    if (inspect.contains(event.target) || session.ended !== null) return;
    const rect = stage.getBoundingClientRect();
    const point = event.detail === 0 ? "keys" : `${Math.round((event.clientX - rect.left) / rect.width * 100)},${Math.round((event.clientY - rect.top) / rect.height * 100)}%`;
    const action = event.target.closest("[data-action]")?.dataset.action ?? (event.target === target ? "aim" : "background");
    session.first ??= `${action} ${point}`;
    if (state.scene === "outpost" && !currentPanel && !state.cooking) {
      const route = state.meat >= 2 ? returningRoute : outpostRoute;
      if (!route.has(action)) session.offPath += 1;
    }
    inspectEvent(`${action} ${point}`);
  }, true);
}

function updateInventory(animatedResource) {
  document.querySelectorAll("[data-meat]").forEach((element) => { element.textContent = state.meat; });
  document.querySelectorAll("[data-produce]").forEach((element) => { element.textContent = state.produce; });
  document.querySelectorAll("[data-coins]").forEach((element) => { element.textContent = state.coins; });
  outpost.classList.toggle("can-cook", canCook());
  outpost.querySelector(".kitchen-name").textContent = state.cooking ? "Cooking…" : "Camp Kitchen";
  if (animatedResource) {
    const nodes = stage.querySelectorAll(`[data-${animatedResource}]`);
    for (const node of nodes) {
      node.classList.remove("resource-pop");
      if (!reducedMotion.matches) {
        node.getBoundingClientRect();
        node.classList.add("resource-pop");
      }
    }
  }
}

function canCook() {
  return !state.cooking && !state.cooked && state.meat >= recipe.meat && state.produce >= recipe.produce;
}

function switchScene(name) {
  state.scene = name;
  stage.dataset.scene = name;
  outpost.hidden = name !== "outpost";
  battle.hidden = name !== "battle";
  outpost.inert = name !== "outpost";
  battle.inert = name !== "battle";
  if (name === "outpost") {
    hunt.stop();
    outpost.querySelector(".dock").focus({ preventScroll: true });
  }
  inspectEvent(name === "battle" ? "Set sail" : "Back at the outpost");
}

const hunt = new HarpoonHunt(byId("water"), target, {
  health(value) {
    const track = byId("boss-track");
    track.style.setProperty("--hp", value / HarpoonHunt.maxHealth);
    track.setAttribute("aria-valuenow", value);
    byId("boss-value").textContent = `${value} / ${HarpoonHunt.maxHealth}`;
  },
  weapon(reloading) {
    byId("weapon").classList.toggle("reloading", reloading);
    byId("weapon-status").textContent = reloading ? "Reloading…" : "Ready";
  },
  cue(message, danger) {
    const cue = byId("battle-callout");
    cue.classList.toggle("danger", danger);
    cue.textContent = message;
  },
  result(message) {
    if (message === "Miss") session.misses += 1;
    inspectEvent(message);
  },
  sound,
  win: winHunt
});

function artReady() {
  artRequest ??= hunt.load().then(() => true, () => {
    artRequest = null;
    return false;
  });
  return artRequest;
}

function cta(label, action, symbol) {
  return `<button class="cta" type="button" data-action="${action}">${symbol ? icon(symbol) : ""}${label}</button>`;
}

function card(content, className = "") {
  return `<div class="card-content stack ${className}">${content}</div>`;
}

function fact(visual, label, value, className = "") {
  return `<div class="fact ${className}">${visual}<span>${label}</span><strong>${value}</strong></div>`;
}

function message(title, text) {
  return `<article class="message"><strong>${title}</strong><p>${text}</p></article>`;
}

function cover(asset, className = "", tag = "") {
  return `<div class="cover ${className}"><img src="assets/${asset}.webp" alt="">${tag ? `<span class="location-tag">${icon("pin")}${tag}</span>` : ""}</div>`;
}

function profile(showName = false) {
  return card(`
    <div class="profile-art">
      <img class="profile-backdrop" src="assets/plaza.webp" alt="">
      <img class="profile-maya" src="assets/maya.webp" alt="Capt. Maya with her harpoon launcher and skillet">
      <div class="profile-rank"><b>LV. 4</b><span>OUTPOST CAPTAIN</span></div>
    </div>
    <div class="profile-intro">
      <h3>${showName ? "Capt. Maya" : "Hunter & Cook"}</h3>
      <p>Maya scouts the flooded streets for fresh supplies and brings every haul back to the crew’s table.</p>
    </div>
    <dl class="profile-skills" aria-label="Abilities">
      <div>${icon("harpoon")}<dt>Harpoon Mastery <small>Lv. 1</small></dt><dd>35 DMG · 60 CRIT</dd></div>
      <div>${icon("pan")}<dt>Camp Cooking <small>Lv. 1</small></dt><dd>+${recipe.coins} Coins / dish</dd></div>
      <div>${icon("pin")}<dt>Trait</dt><dd>Sunken Plaza Recon</dd></div>
    </dl>
    <section class="profile-gear" aria-label="Equipped gear">
      <h4>Equipped Gear</h4>
      <ul>
        <li>${icon("harpoon")}Harpoon Launcher</li>
        <li>${icon("pan")}Cast-Iron Skillet</li>
      </ul>
    </section>
  `, "profile-card");
}

function recipeArt() {
  return `<div class="recipe-art">${item("burger", "Grilled Croc Burger")}</div>`;
}

const panels = {
  profile: () => ["Capt. Maya", profile()],
  quests: () => ["Quests", card(message("Dinner for the Crew", state.cooked ? "Complete! The crew is eating well tonight." : "Cook a Grilled Croc Burger in the Camp Kitchen."))],
  settings: () => ["Settings", card('<button class="secondary" type="button" id="sound-setting" data-action="sound" aria-pressed="true"></button>')],
  gift: () => ["Supply Drop", card(message("Next delivery", "No crates to open right now. The traders are still out on the water."))],
  mail: () => ["Mail", card(message("From the dock crew", "Welcome aboard, Captain. The outpost is ready for you."))],
  daily: () => ["Daily Log", card(fact(icon("check"), "Outpost check-in", "Day 1") + message("Today's entry", "The water is calm around camp. Sunken Plaza is another story."))],
  map: () => ["Flooded District", card(`${cover("map-view", "", "Your outpost")}${fact(icon("pin"), "Current location", "Outpost")}${fact(icon("pin"), "Across the channel", "Sunken Plaza")}`)],
  build: () => ["Build", card(`${cover("workshop", "", "Outpost workshop")}${message("Workshop plans", "The crew is gathering materials for the next platform upgrade.")}${fact(item("wood"), "Wood for the upgrade", "42 / 60")}`)],
  bag: () => ["Cargo Bag", card(`<div class="facts">
    ${fact(item("meat"), "Croc Meat", state.cooked ? "0" : `${state.meat} / ${recipe.meat}`, "compact")}
    ${fact(item("wood"), "Wood", "42", "compact")}
    ${fact(item("produce"), "Produce", state.produce, "compact")}
    ${fact(item("water"), "Water", "35", "compact")}
    ${fact(item("coins"), "Coins", state.coins, "compact")}
  </div>${state.meat < 2 && !state.cooked ? "<p>Need 2 Croc Meat for tonight’s special.</p>" : ""}`)],
  crew: () => ["Crew", profile(true)],
  kitchen: () => {
    const needIngredients = state.meat < recipe.meat ? "Out of Croc Meat (0 / 2). Bring back fresh meat to fire up the grill." : "You need 1 Produce to cook this recipe.";
    return ["Camp Kitchen", card(`
      ${recipeArt()}<h3>Grilled Croc Burger</h3>
      <div class="facts">
        ${fact(item("meat"), `${recipe.meat}x Croc Meat`, state.cooked ? "Used" : `${state.meat} / ${recipe.meat}`, "compact")}
        ${fact(item("produce"), `${recipe.produce}x Produce`, state.cooked ? "Used" : `${state.produce} / ${recipe.produce}`, "compact")}
        ${fact(item("coins"), "Cooking reward", `+${recipe.coins} Coins`, "compact")}
      </div>
      ${canCook() ? cta("COOK NOW", "cook", "pan") : `<p class="${state.cooked ? "green" : "warm"}">${state.cooked ? "Dinner is served!" : needIngredients}</p>`}
    `, "recipe")];
  },
  cooking: () => ["Camp Kitchen · Cooking", card(`
    <div class="cooking-ingredients">
      <span>${item("meat")} ${recipe.meat}x Croc Meat</span>
      <span>${item("produce")} ${recipe.produce}x Produce</span>
    </div>
    <button class="skillet-stage" id="skillet-stage" type="button" data-action="flip" data-phase="sear"
      aria-label="Flip the fillets" aria-describedby="pan-tip" disabled>
      ${byId("cooking-art").innerHTML}
    </button>
    <div class="cooking-readout">
      <strong id="cooking-status" role="status">${cookingPhases[0].label}</strong>
      <progress id="cooking-progress" max="3200" value="0" aria-label="Cooking progress">0%</progress>
      <p id="pan-tip">Tap the skillet to flip the fillets.</p>
    </div>
  `, "cooking-card"), true],
  expedition: () => ["Hunt Expedition", card(`
    ${cover("hunt-scene", "hunt-art", "Sunken Plaza")}
    <h3>Sunken Plaza — Armored Croc</h3>
    <div class="facts">
      ${fact(icon("harpoon"), "Weapon", "Harpoon Launcher")}
      ${fact(item("meat"), "Reward", "+2 Croc Meat")}
    </div>
    <p id="art-error" class="warm" role="status" hidden>The hunt couldn't load. Try setting sail again.</p>
    ${cta("SET SAIL", "sail", "sail")}
  `)],
  stocked: () => ["Hunt Expedition", card(`
    ${cover("hunt-scene", "hunt-art", "Sunken Plaza")}
    ${message("Haul secured", "There’s fresh Croc Meat for tonight’s dinner.")}
  `)],
  retreat: () => ["Leave the hunt?", card(`
    <p>You’ll return to the outpost without this hunt’s catch.</p>
    <div class="actions"><button class="secondary" type="button" data-action="close">KEEP HUNTING</button>${cta("RETREAT", "retreat")}</div>
  `)],
  success: () => ["HUNT SUCCESS!", card(`
    <div class="trophy">${icon("star")}${item("meat", "Croc Meat")}${icon("star")}</div>
    <div class="reward-copy">+2 Croc Meat</div>
    <p>The Armored Croc has been driven out of Sunken Plaza.</p>
    ${cta("RETURN TO OUTPOST", "return", "sail")}
  `, "center"), true],
  complete: () => ["First Loop Demo Complete", card(`
    ${recipeArt()}<h3>Grilled Croc Burger</h3>
    <p>Fresh off the grill. Dinner is served!</p>
    <div class="coin-win">${item("coins")} +${recipe.coins} Coins</div>
    ${cta("PLAY AGAIN", "restart")}
  `, "center"), true]
};

function showPanel(name) {
  const [title, content, locked] = panels[name]();
  if (currentPanel === null) returnFocus = document.activeElement;
  currentPanel = name;
  panelLocked = Boolean(locked);
  layer.dataset.panel = name;
  byId("panel-content").innerHTML = `
    <header class="panel-head">
      <h2 id="panel-title">${title}</h2>
      ${locked ? "" : `<button class="round close" type="button" data-action="close" aria-label="Close ${title}">${icon("close")}</button>`}
    </header>${content}`;
  layer.hidden = false;
  outpost.inert = true;
  battle.inert = true;
  hunt.pause(true);
  panel.scrollTop = 0;
  panel.focus({ preventScroll: true });
  updateSoundButtons();
}

function closePanel(restoreFocus = true) {
  currentPanel = null;
  panelLocked = false;
  layer.hidden = true;
  outpost.inert = state.scene !== "outpost" || state.cooking;
  battle.inert = state.scene !== "battle";
  hunt.pause(false);
  if (restoreFocus && returnFocus instanceof HTMLElement) returnFocus.focus({ preventScroll: true });
  returnFocus = null;
}

async function sail(button) {
  if (button.disabled) return;
  const original = button.innerHTML;
  button.disabled = true;
  button.textContent = "Launching…";
  byId("art-error").hidden = true;
  const ready = await artReady();
  if (currentPanel !== "expedition" || !panel.contains(button)) return;
  if (!ready) {
    button.disabled = false;
    button.innerHTML = original;
    byId("art-error").hidden = false;
    return;
  }
  closePanel(false);
  switchScene("battle");
  hunt.start();
  target.focus({ preventScroll: true });
}

function flyReward(name, destination, { source, count = 1, done = () => {} } = {}) {
  if (reducedMotion.matches) {
    done();
    return;
  }
  const to = destination.getBoundingClientRect();
  const bounds = stage.getBoundingClientRect();
  const scale = bounds.width / HarpoonHunt.width;
  const from = source?.getBoundingClientRect();
  const startX = from ? (from.left + from.width / 2 - bounds.left) / scale : HarpoonHunt.width / 2;
  const startY = from ? (from.top + from.height / 2 - bounds.top) / scale : HarpoonHunt.height / 2;
  const endX = (to.left + to.width / 2 - bounds.left) / scale;
  const endY = (to.top + to.height / 2 - bounds.top) / scale;
  const coins = name === "coins";
  const duration = coins ? 610 : 720;
  for (let index = 0; index < count; index += 1) {
    const image = document.createElement("img");
    const x = startX + (index - (count - 1) / 2) * 24;
    const delay = index * 55;
    image.src = coins ? "assets/item-coins.webp" : "assets/meat.svg";
    image.alt = "";
    image.classList.toggle("coin-flight", coins);
    image.style.left = `${x}px`;
    image.style.top = `${startY}px`;
    image.style.setProperty("--fly-x", `${endX - x}px`);
    image.style.setProperty("--fly-y", `${endY - startY}px`);
    image.style.animationDuration = `${duration}ms`;
    image.style.animationDelay = `${delay}ms`;
    effects.append(image);
    setTimeout(() => {
      if (!image.isConnected) return;
      image.remove();
      if (index === count - 1) done();
    }, duration + delay);
  }
}

function winHunt() {
  if (state.meat !== 0 || state.cooked) return;
  state.meat = 2;
  inspectEvent("+2 Croc Meat");
  showPanel("success");
  sound("loot");
  flyReward("meat", byId("battle-stock"), { done: () => updateInventory("meat") });
}

function cook() {
  if (currentPanel !== "kitchen" || !canCook()) return;
  state.cooking = true;
  state.meat -= recipe.meat;
  state.produce -= recipe.produce;
  updateInventory();
  showPanel("cooking");
  inspectEvent("Cooking");

  const pan = byId("skillet-stage");
  const progress = byId("cooking-progress");
  const status = byId("cooking-status");
  const tip = byId("pan-tip");
  const run = { started: performance.now(), boost: 0, landed: false, phase: 0 };
  cookingRun = run;

  function tick(now) {
    const time = now - run.started + run.boost;
    progress.value = time;
    if (!run.landed && time >= filletsLandAt) {
      run.landed = true;
      pan.classList.add("fillets-landed");
      pan.disabled = false;
      sound("cook");
    }
    while (time >= cookingPhases[run.phase].until) {
      run.phase += 1;
      const phase = cookingPhases[run.phase];
      if (!phase) {
        finishCook();
        return;
      }
      pan.dataset.phase = phase.name;
      status.textContent = phase.label;
      if (phase.name === "stack") {
        if (document.activeElement === pan) panel.focus({ preventScroll: true });
        pan.disabled = true;
        tip.textContent = "Lettuce, tomato & toasted bun";
      } else {
        tip.textContent = `Grilled Croc Burger · +${recipe.coins} Coins`;
        sound("finish");
        flyReward("coins", outpost.querySelector("[data-coins]"), {
          source: pan.querySelector(".plated-burger"),
          count: 3
        });
      }
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

function flipFillets(pan) {
  const run = cookingRun;
  if (!run?.landed || run.phase !== 0 || pan.disabled || pan.classList.contains("fillets-flipped")) return;
  const searRemaining = cookingPhases[0].until - (performance.now() - run.started);
  run.boost = Math.max(0, Math.min(240, searRemaining - 270));
  pan.classList.add("fillets-flipped");
  pan.setAttribute("aria-disabled", "true");
  byId("pan-tip").textContent = "Fillets flipped";
  sound("cook");
}

function finishCook() {
  cookingRun = null;
  state.cooking = false;
  state.cooked = true;
  state.coins += recipe.coins;
  session.ended = performance.now();
  updateInventory("coins");
  inspectEvent(`+${recipe.coins} Coins · Complete`);
  showPanel("complete");
}

function reset() {
  state.meat = 0;
  state.produce = 18;
  state.coins = 120;
  state.cooked = false;
  state.cooking = false;
  effects.replaceChildren();
  closePanel(false);
  switchScene("outpost");
  updateInventory();
  outpost.querySelector(".portrait").focus({ preventScroll: true });
  Object.assign(session, { started: performance.now(), ended: null, first: null, offPath: 0, misses: 0, events: [] });
  if (debugEnabled) renderDebug();
}

stage.addEventListener("pointerdown", unlockAudio, { capture: true });

stage.addEventListener("click", (event) => {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const action = button.dataset.action;
  unlockAudio();
  if (action === "debug") {
    const log = byId("debug-log");
    log.hidden = !log.hidden;
    button.setAttribute("aria-expanded", String(!log.hidden));
    renderDebug();
    return;
  }
  if (action === "sound") {
    settings.muted = !settings.muted;
    unlockAudio();
    updateSoundButtons();
    sound("tap");
    return;
  }
  sound("tap");
  switch (action) {
    case "close":
      if (currentPanel && !panelLocked) closePanel();
      break;
    case "hunt":
    case "dock":
      if (state.meat >= 2 || state.cooked) showPanel("stocked");
      else {
        artReady();
        showPanel("expedition");
      }
      break;
    case "sail":
      sail(button);
      break;
    case "leave":
      if (hunt.wonAt === null) showPanel("retreat");
      break;
    case "retreat":
    case "return":
      effects.replaceChildren();
      closePanel(false);
      switchScene("outpost");
      updateInventory(action === "return" ? "meat" : undefined);
      break;
    case "cook":
      cook();
      break;
    case "flip":
      flipFillets(button);
      break;
    case "restart":
      reset();
      break;
    default:
      if (Object.hasOwn(panels, action)) showPanel(action);
  }
});

document.addEventListener("keydown", (event) => {
  if (!currentPanel) return;
  if (event.key === "Escape" && !panelLocked) {
    event.preventDefault();
    closePanel();
  }
  if (event.key === "Tab") {
    const controls = [...panel.querySelectorAll("button:not(:disabled)")];
    if (!controls.length) { event.preventDefault(); return; }
    const index = controls.indexOf(document.activeElement);
    if (index === -1 || (index === 0 && event.shiftKey) || (index === controls.length - 1 && !event.shiftKey)) {
      event.preventDefault();
      controls[event.shiftKey ? controls.length - 1 : 0].focus();
    }
  }
});

updateSoundButtons();
updateInventory();
