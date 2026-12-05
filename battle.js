"use strict";

class HarpoonHunt {
  static maxHealth = 165;
  static width = 432;
  static height = 768;

  constructor(canvas, target, hud) {
    this.canvas = canvas;
    this.target = target;
    this.hud = hud;
    this.ctx = canvas.getContext("2d");
    this.reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
    this.art = {};
    this.glints = Array.from({ length: 54 }, (_, index) => {
      const sample = (value) => (Math.sin(value * 73.19) * 12345.678 % 1 + 1) % 1;
      return {
        x: sample(index + 7) * 448 - 8,
        y: 231 + sample(index + 101) * 540,
        length: 5 + sample(index + 202) * 34,
        phase: sample(index + 303) * Math.PI * 2,
        speed: 1.6 + sample(index + 404) * 2.4
      };
    });
    this.watchInput();
  }

  async load() {
    if (this.art.raft) return;
    const sources = {
      plate: "plaza",
      swim: "croc-swim",
      lunge: "croc-lunge",
      raft: "raft"
    };
    const entries = await Promise.all(Object.entries(sources).map(async ([name, file]) => {
      const img = new Image();
      img.src = `assets/${file}.webp`;
      await img.decode();
      return [name, img];
    }));
    this.art = Object.fromEntries(entries);
    for (const pose of ["swim", "lunge"]) {
      const img = this.art[pose];
      const flash = document.createElement("canvas");
      flash.width = img.width;
      flash.height = img.height;
      const ctx = flash.getContext("2d");
      ctx.drawImage(img, 0, 0);
      ctx.globalCompositeOperation = "source-in";
      ctx.fillStyle = "#fffce6";
      ctx.fillRect(0, 0, flash.width, flash.height);
      this.art[`${pose}Flash`] = flash;
    }
  }

  start() {
    this.stop();
    this.running = true;
    this.paused = false;
    this.time = 0;
    this.before = performance.now();
    this.hp = HarpoonHunt.maxHealth;
    this.shotReady = 0;
    this.freezeUntil = 0;
    this.flashUntil = 0;
    this.shockUntil = 0;
    this.impactCycle = -1;
    this.wonAt = null;
    this.reportedWin = false;
    this.currentCue = "";
    this.reloading = false;
    this.particles = [];
    this.rings = [];
    this.labels = [];
    this.fireTrail = null;
    this.aim = null;
    this.pressed = null;
    this.hud.health(this.hp);
    this.hud.weapon(false);
    this.hud.cue("Aim at the croc", false);
    this.frame = requestAnimationFrame(this.tick);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.frame);
    this.pressed = null;
    this.aim = null;
    this.target.removeAttribute("aria-disabled");
  }

  pause(paused) {
    this.paused = paused;
    this.pressed = null;
    this.aim = null;
  }

  watchInput() {
    const locate = (event) => {
      const rect = this.target.getBoundingClientRect();
      return { x: (event.clientX - rect.left) * 432 / rect.width, y: (event.clientY - rect.top) * 768 / rect.height };
    };
    this.target.addEventListener("pointerdown", (event) => {
      if (!this.running || this.paused || this.wonAt !== null || !event.isPrimary || event.button !== 0) return;
      this.aim = locate(event);
      this.pressed = { id: event.pointerId, at: performance.now() };
      this.target.setPointerCapture(event.pointerId);
    });
    this.target.addEventListener("pointermove", (event) => {
      if (!this.running || this.paused || this.wonAt !== null || (event.pointerType === "touch" && !this.pressed)) return;
      this.aim = locate(event);
    });
    this.target.addEventListener("pointerleave", () => {
      if (!this.pressed) this.aim = null;
    });
    this.target.addEventListener("lostpointercapture", () => {
      this.pressed = null;
    });
    this.target.addEventListener("pointercancel", () => {
      this.pressed = null;
      this.aim = null;
    });
    this.target.addEventListener("pointerup", (event) => {
      if (this.pressed?.id !== event.pointerId) return;
      const point = locate(event);
      const held = performance.now() - this.pressed.at;
      this.pressed = null;
      this.aim = event.pointerType === "touch" ? null : point;
      this.shoot(point, held);
    });
    this.target.addEventListener("click", (event) => {
      if (event.detail !== 0 || !this.running || this.paused || this.wonAt !== null) return;
      const croc = this.croc();
      this.shoot({ x: croc.x + croc.width * .37, y: croc.y + croc.visibleHeight * .54 }, 320);
    });
  }

  croc() {
    const phase = this.time % 7.4;
    const diving = phase >= 2.8 && phase < 4.1;
    const charging = phase >= 4.1 && phase < 5.72;
    const lunging = phase >= 5.72 && phase < 6.48;
    const lunge = lunging ? Math.sin((phase - 5.72) / .76 * Math.PI) ** .75 : 0;
    const dive = diving ? Math.sin((phase - 2.8) / 1.3 * Math.PI) : 0;
    const pose = charging || lunging ? "lunge" : "swim";
    const img = this.art[pose];
    const width = 311 + lunge * 32;
    const height = width * img.height / img.width;
    const sink = this.wonAt === null ? 0 : Math.min(1, (this.time - this.wonAt) / .75);
    return {
      pose, width, height, charging, lunging, dive, phase, sink,
      x: 105 + Math.sin(this.time * 1.19) * 22 - lunge * 57 + sink * 47,
      y: 280 + Math.sin(this.time * 1.8) * 14 + lunge * 96 + dive * 22 + sink * 40,
      visibleHeight: Math.max(height * .16, height * (1 - dive * .71 - sink * .95))
    };
  }

  raft() {
    const width = 277;
    const height = width * this.art.raft.height / this.art.raft.width;
    const x = -13;
    const y = 441 + Math.sin(this.time * 2.2) * 4;
    return { x, y, width, height, muzzleX: x + width * .865, muzzleY: y + height * .128 };
  }

  shoot(point, held) {
    if (!this.running || this.paused || this.wonAt !== null || this.time < this.shotReady) return;
    const raft = this.raft();
    const distance = Math.hypot(point.x - raft.muzzleX, point.y - raft.muzzleY);
    const flight = Math.max(.09, Math.min(.31, distance / (held >= 290 ? 1380 : 1070)));
    this.fireTrail = { ...point, startX: raft.muzzleX, startY: raft.muzzleY, at: this.time, end: this.time + flight, resolved: false };
    this.shotReady = this.time + .46;
    this.hud.sound("shot");
  }

  resolveShot(shot, croc) {
    shot.resolved = true;
    const hitX = croc.x + croc.width * .41;
    const hitY = croc.y + croc.visibleHeight * .56;
    const dx = (shot.x - hitX) / (croc.width * .41);
    const dy = (shot.y - hitY) / (croc.visibleHeight * .55 + 12);
    if (dx * dx + dy * dy > 1) {
      this.splash(shot.x, shot.y, 16, false);
      this.labels.push({ x: shot.x, y: shot.y, at: this.time, text: "MISS", color: "#e7ffff", size: 18 });
      this.hud.sound("miss");
      this.hud.result("Miss");
      return;
    }
    const crit = (croc.charging || croc.lunging) && shot.x < croc.x + croc.width * .46;
    const damage = crit ? 60 : 35;
    this.hp = Math.max(0, this.hp - damage);
    this.hud.health(this.hp);
    this.hud.result(crit ? "Critical hit" : "Hit");
    const now = performance.now();
    this.freezeUntil = now + (crit ? 83 : 56);
    this.shockUntil = now + (crit ? 270 : 208);
    this.flashUntil = now + 145;
    this.splash(shot.x, shot.y, crit ? 36 : 27, true);
    this.labels.push({
      x: shot.x, y: shot.y - 6, at: this.time,
      text: crit ? "CRIT -60" : "-35",
      color: crit ? "#ffdc83" : "#fff5d9", size: crit ? 30 : 26
    });
    this.hud.sound(crit ? "crit" : "hit");
    if (this.hp === 0) {
      this.wonAt = this.time;
      this.aim = null;
      this.target.setAttribute("aria-disabled", "true");
      this.splash(croc.x + croc.width * .55, croc.y + croc.height * .67, 33, false);
    }
  }

  splash(x, y, count, sparks) {
    this.rings.push({ x, y, at: this.time, size: count * 2 });
    for (let index = 0; index < count; index += 1) {
      const warm = sparks && index % 4 === 0;
      this.particles.push({
        x, y, at: this.time, warm,
        vx: (Math.random() - .5) * (warm ? 283 : 233),
        vy: -31 - Math.random() * 175,
        radius: 1 + Math.random() * (warm ? 3 : 3.5),
        lifetime: .2 + Math.random() * .49
      });
    }
  }

  update() {
    const croc = this.croc();
    if (this.fireTrail && !this.fireTrail.resolved && this.time >= this.fireTrail.end) {
      this.resolveShot(this.fireTrail, croc);
    }
    if (this.fireTrail && this.time > this.fireTrail.end + .25) this.fireTrail = null;
    const cycle = Math.floor(this.time / 7.4);
    if (croc.lunging && croc.phase >= 6.02 && this.impactCycle !== cycle && this.wonAt === null) {
      this.impactCycle = cycle;
      this.shockUntil = performance.now() + 260;
      this.splash(187, 591, 24, false);
      this.hud.sound("swell");
    }
    let cue = "";
    if (this.wonAt !== null) cue = "Croc defeated";
    else if (croc.charging) cue = "Croc charging!";
    else if (croc.lunging) cue = "Lunge!";
    else if (this.time < 2.5) cue = "Aim at the croc";
    if (this.currentCue !== cue) {
      this.currentCue = cue;
      this.hud.cue(cue, croc.charging || croc.lunging);
    }
    const reloading = this.time < this.shotReady && this.hp > 0;
    if (this.reloading !== reloading) {
      this.reloading = reloading;
      this.hud.weapon(reloading);
    }
    this.particles = this.particles.filter((p) => this.time - p.at < p.lifetime);
    this.rings = this.rings.filter((r) => this.time - r.at < .64);
    this.labels = this.labels.filter((l) => this.time - l.at < .83);
    if (this.wonAt !== null && this.time - this.wonAt > .84 && !this.reportedWin) {
      this.reportedWin = true;
      this.hud.win();
    }
  }

  tick = (now) => {
    if (!this.running) return;
    const dt = Math.min(.038, (now - this.before) / 1000);
    this.before = now;
    if (!this.paused && now >= this.freezeUntil) {
      this.time += dt;
      this.update();
    }
    this.draw(now);
    this.frame = requestAnimationFrame(this.tick);
  };

  ellipse(x, y, rx, ry, stroke, width = 1, fill = null) {
    const g = this.ctx;
    g.beginPath();
    g.ellipse(x, y, Math.max(.1, rx), Math.max(.1, ry), 0, 0, Math.PI * 2);
    if (fill) { g.fillStyle = fill; g.fill(); }
    if (stroke) { g.strokeStyle = stroke; g.lineWidth = width; g.stroke(); }
  }

  water() {
    const g = this.ctx;
    g.drawImage(this.art.plate, -5, -6, 442, 780);
    g.lineCap = "round";
    for (const f of this.glints) {
      const depth = f.y / 768;
      const shimmer = Math.max(0, Math.sin(this.time * f.speed + f.phase)) ** 2;
      if (shimmer < .09) continue;
      const x = f.x + Math.sin(this.time * .8 + f.phase) * 13;
      const y = f.y + Math.cos(this.time + f.phase) * 4;
      const len = f.length * (.45 + shimmer * .55);
      g.strokeStyle = `rgba(215,255,230,${shimmer * .44})`;
      g.lineWidth = depth * 1.5;
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(x + len * .58, y - 2.2, x + len, y + 1);
      g.stroke();
    }
  }

  foam(x, y, width, phase, strength) {
    const g = this.ctx;
    for (let i = 0; i < 10; i += 1) {
      const move = (i * .137 + phase) % 1;
      const edge = x + (i / 9 - .5) * width;
      const alpha = strength * Math.sin(move * Math.PI) * .64;
      g.lineWidth = 1.2 + move;
      g.strokeStyle = `rgba(213,255,249,${alpha})`;
      g.beginPath();
      g.moveTo(edge - 9 * move, y + Math.sin(i * 1.4) * 5 + move * 16);
      g.quadraticCurveTo(edge + 4, y + move * 12 - 4, edge + 11 + move * 9, y + move * 13);
      g.stroke();
    }
  }

  drawCroc(now, croc) {
    if (croc.sink >= 1) return;
    const g = this.ctx;
    const baseX = croc.x + croc.width * .52;
    const baseY = croc.y + croc.visibleHeight;
    this.ellipse(baseX, baseY + 3, croc.width * .44, 18, null, 0, "#05638360");
    if ((croc.charging || croc.lunging) && croc.sink === 0) {
      const pulse = .65 + Math.sin(this.time * 12) * .24;
      this.ellipse(baseX - 25, baseY - 4, croc.width * .47, 35, `rgba(255,96,69,${pulse})`, 3, "#ef523a22");
      this.ellipse(baseX - 25, baseY - 4, croc.width * .42, 29, "#ffc08994", 1);
      g.setLineDash([5, 9]);
      this.ellipse(baseX - 25, baseY - 4, croc.width * .49, 40, "#ffb18a93", 1.5);
      g.setLineDash([]);
    }
    g.save();
    g.beginPath();
    g.rect(0, 0, 432, baseY);
    g.clip();
    g.globalAlpha = 1 - croc.sink * .58;
    g.drawImage(this.art[croc.pose], croc.x, croc.y, croc.width, croc.height);
    if (now < this.flashUntil && !this.reducedMotion.matches) {
      g.globalAlpha = Math.min(.75, (this.flashUntil - now) / 125);
      g.drawImage(this.art[`${croc.pose}Flash`], croc.x, croc.y, croc.width, croc.height);
    }
    g.restore();
    this.foam(baseX, baseY - 4, croc.width * .83, this.time * .72, croc.lunging ? 1 : .8);
    this.ellipse(baseX + 13, baseY + 8, croc.width * .44, 17, "#b7f9ef3b", 1.25);
  }

  drawShot() {
    const shot = this.fireTrail;
    if (!shot) return;
    const g = this.ctx;
    const p = Math.min(1, (this.time - shot.at) / (shot.end - shot.at));
    const dx = shot.x - shot.startX;
    const dy = shot.y - shot.startY;
    const tail = Math.sin(p * Math.PI) * 12;
    const x = shot.startX + dx * p;
    const y = shot.startY + dy * p - tail;
    g.save();
    const age = Math.max(0, this.time - shot.end);
    g.globalAlpha = 1 - age * 3.7;
    g.strokeStyle = "#402c25c9";
    g.lineWidth = 3.3;
    g.beginPath();
    g.moveTo(shot.startX, shot.startY);
    g.quadraticCurveTo((shot.startX + x) / 2 + 8, (shot.startY + y) / 2 + 10 + (1 - p) * 20, x, y);
    g.stroke();
    g.strokeStyle = "#ffdd9c";
    g.lineWidth = 1.35;
    g.stroke();
    g.translate(x, y);
    g.rotate(Math.atan2(dy, dx));
    g.strokeStyle = "#2a3540";
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(-28, 0);
    g.lineTo(2, 0);
    g.stroke();
    g.strokeStyle = "#fff2c0";
    g.lineWidth = 1.7;
    g.stroke();
    g.beginPath();
    g.moveTo(10, 0);
    g.lineTo(-4, -5);
    g.lineTo(-1, 0);
    g.lineTo(-4, 5);
    g.closePath();
    g.fillStyle = "#e4fefb";
    g.fill();
    g.strokeStyle = "#386571";
    g.lineWidth = 1;
    g.stroke();
    g.restore();
  }

  drawImpact() {
    const g = this.ctx;
    for (const ring of this.rings) {
      const life = (this.time - ring.at) / .64;
      this.ellipse(ring.x, ring.y + 8, 5 + life * ring.size, 3 + life * ring.size * .38, `rgba(218,255,248,${(1 - life) * .82})`, 1.5);
    }
    for (const p of this.particles) {
      const t = this.time - p.at;
      const alpha = 1 - t / p.lifetime;
      const x = p.x + p.vx * t;
      const y = p.y + p.vy * t + 207 * t * t;
      this.ellipse(x, y, p.radius * (.6 + alpha * .4), p.radius * (p.warm ? .7 : 1.4), null, 0, p.warm ? `rgba(255,216,124,${alpha})` : `rgba(220,255,250,${alpha})`);
    }
    g.save();
    g.textAlign = "center";
    g.lineJoin = "round";
    for (const label of this.labels) {
      const age = (this.time - label.at) / .83;
      g.globalAlpha = Math.min(1, (1 - age) * 3);
      g.font = `${label.size}px Lilita, sans-serif`;
      g.strokeStyle = "#32282a";
      g.fillStyle = label.color;
      g.lineWidth = 4.5;
      const x = Math.max(65, Math.min(367, label.x));
      const y = Math.max(164, Math.min(737, label.y - 25 - age * 31));
      g.strokeText(label.text, x, y);
      g.fillText(label.text, x, y);
    }
    g.restore();
  }

  drawReticle(now) {
    if (!this.aim || this.wonAt !== null) return;
    const { x, y } = this.aim;
    const g = this.ctx;
    const r = this.pressed ? 20 : 13;
    this.ellipse(x, y, r + .5, r + .5, "#093544ca", 4);
    this.ellipse(x, y, r, r, "#d8fff0df", 1.65, "#2e7b8237");
    g.beginPath();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      g.moveTo(x + dx * (r - 5), y + dy * (r - 5));
      g.lineTo(x + dx * (r + 6), y + dy * (r + 6));
    }
    g.strokeStyle = "#fff6c7";
    g.lineWidth = 1.6;
    g.stroke();
    if (this.pressed) {
      const charge = Math.min(1, (now - this.pressed.at) / 320);
      g.beginPath();
      g.arc(x, y, r + 5, -Math.PI / 2, -Math.PI / 2 + charge * Math.PI * 2);
      g.strokeStyle = "#ffcb72";
      g.lineWidth = 3;
      g.stroke();
    }
  }

  draw(now) {
    const g = this.ctx;
    const reduced = this.reducedMotion.matches;
    g.setTransform(this.canvas.width / 432, 0, 0, this.canvas.height / 768, 0, 0);
    const recoil = !reduced && now < this.shockUntil ? Math.min(4, (this.shockUntil - now) / 53) : 0;
    g.save();
    g.translate(Math.sin(now * .102) * recoil, Math.cos(now * .087) * recoil);
    this.water();
    this.drawCroc(now, this.croc());
    const raft = this.raft();
    this.ellipse(125, 745, 153, 33, null, 0, "#0459777c");
    this.foam(119, 747, 290, this.time * .7, .73);
    g.drawImage(this.art.raft, raft.x, raft.y, raft.width, raft.height);
    this.foam(112, 756, 184, this.time, .42);
    this.drawShot();
    this.drawImpact();
    g.restore();
    this.drawReticle(now);
  }
}
