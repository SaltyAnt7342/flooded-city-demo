"use strict";

class RaftSquadBattle {
  static width = 360;
  static height = 640;
  static timeLimit = 60;

  constructor(canvas, target, hud) {
    this.canvas = canvas;
    this.target = target;
    this.hud = hud;
    this.ctx = canvas.getContext("2d");
    this.art = {};
    this.glints = Array.from({ length: 44 }, (_, index) => {
      const sample = (v) => ((Math.sin(v * 73.19) * 12345.678) % 1 + 1) % 1;
      return {
        x: sample(index + 7) * 370 - 5,
        y: 120 + sample(index + 101) * 440,
        length: 6 + sample(index + 202) * 26,
        phase: sample(index + 303) * Math.PI * 2,
        speed: 1.5 + sample(index + 404) * 2.2
      };
    });
    this.bindInput();
  }

  async load() {
    if (this.art.raft) return;
    const sources = {
      plate: "plaza",
      raft: "raft-empty",
      rook: "rook-battle",
      maya: "maya-battle",
      minion: "croc-minion",
      bossSwim: "croc-swim",
      bossLunge: "croc-lunge"
    };
    const entries = await Promise.all(
      Object.entries(sources).map(async ([key, file]) => {
        const img = new Image();
        img.src = `assets/${file}.webp`;
        await img.decode();
        return [key, img];
      })
    );
    this.art = Object.fromEntries(entries);
  }

  bindInput() {
    this.target.addEventListener("click", (event) => {
      if (!this.running || this.paused || this.ended) return;
      const rect = this.target.getBoundingClientRect();
      const x = ((event.clientX - rect.left) * RaftSquadBattle.width) / rect.width;
      const y = ((event.clientY - rect.top) * RaftSquadBattle.height) / rect.height;
      const hitEnemy = this.enemies.some(
        (e) => e.hp > 0 && Math.hypot(x - e.x, y - e.y) < (e.isBoss ? 72 : 48)
      );
      this.hud.event("enemy_or_water_tap", { target: hitEnemy ? "enemy" : "water", x: Math.round(x), y: Math.round(y) });
      if (hitEnemy) {
        const now = performance.now();
        if (this.lastEnemyTap && now - this.lastEnemyTap <= 3000 && !this.shownAutoAttackHint) {
          this.shownAutoAttackHint = true;
          this.setCallout("Your crew attacks on its own", false, 2.2);
          this.hud.event("hint_shown", { kind: "auto_attack_reminder" });
        }
        this.lastEnemyTap = now;
      }
      this.spawnSplash(x, y, 10, false);
    });
  }

  start(crewStats) {
    this.stop();
    this.crewStats = crewStats;
    this.running = true;
    this.paused = false;
    this.ended = false;
    this.battleTime = 0;
    this.lastFrame = performance.now();
    this.speed = 1;
    this.auto = false;
    this.wave = 1;
    this.waveTransitionAt = null;
    this.freezeUntil = 0;
    this.shockUntil = 0;
    this.lastEnemyTap = 0;
    this.shownAutoAttackHint = false;
    this.shownReadyHint = false;

    this.heroes = [
      {
        id: "rook",
        name: "Rook",
        x: 136,
        y: 342,
        maxHp: crewStats.rook.maxHp,
        hp: crewStats.rook.maxHp,
        shield: 0,
        shieldTimer: 0,
        atk: crewStats.rook.atk,
        enGain: crewStats.rook.enGain,
        energy: 0,
        readyNotified: false,
        hurtUntil: 0,
        castUntil: 0
      },
      {
        id: "maya",
        name: "Maya",
        x: 78,
        y: 396,
        maxHp: crewStats.maya.maxHp,
        hp: crewStats.maya.maxHp,
        shield: 0,
        shieldTimer: 0,
        atk: crewStats.maya.atk,
        enGain: crewStats.maya.enGain,
        energy: 0,
        readyNotified: false,
        hurtUntil: 0,
        castUntil: 0
      }
    ];

    this.nextAttackTick = 1.0;
    this.projectiles = [];
    this.pendingShots = [];
    this.particles = [];
    this.rings = [];
    this.labels = [];

    this.spawnWave1();
    this.setCallout("Crew attacks automatically", false, 2.5);
    this.hud.syncControls(this.auto, this.speed);
    this.hud.event("wave_start", { wave: 1 });
    this.syncHud();
    this.frame = requestAnimationFrame(this.tick);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.frame);
  }

  pause(paused) {
    this.paused = paused;
    if (!paused) this.lastFrame = performance.now();
  }

  setAuto(value) {
    this.auto = Boolean(value);
    this.hud.syncControls(this.auto, this.speed);
    this.hud.event("auto_toggle", { auto: this.auto });
  }

  setSpeed(value) {
    this.speed = value === 2 ? 2 : 1;
    this.hud.syncControls(this.auto, this.speed);
    this.hud.event("speed_change", { speed: this.speed });
  }

  spawnWave1() {
    this.wave = 1;
    this.enemies = [
      { id: "minion-1", name: "Marsh Croc A", isBoss: false, x: 240, y: 222, maxHp: 42, hp: 42, biteTimer: 1.5, hurtUntil: 0 },
      { id: "minion-2", name: "Marsh Croc B", isBoss: false, x: 300, y: 186, maxHp: 42, hp: 42, biteTimer: 1.5, hurtUntil: 0 }
    ];
  }

  spawnWave2() {
    this.wave = 2;
    this.enemies = [
      {
        id: "boss",
        name: "Armored Croc",
        isBoss: true,
        x: 264,
        y: 204,
        maxHp: 330,
        hp: 330,
        biteTimer: 1.2,
        chargeCooldown: 2.4,
        charging: false,
        chargeElapsed: 0,
        chargeDuration: 2.4,
        stunnedUntil: 0,
        lungingUntil: 0,
        hurtUntil: 0
      }
    ];
    this.setCallout("Wave 2/2 · Armored Croc!", true, 1.8);
    this.hud.event("wave_start", { wave: 2 });
  }

  setCallout(text, danger, duration = 2.0) {
    this.calloutText = text;
    this.calloutDanger = danger;
    this.calloutUntil = this.battleTime + duration;
    this.hud.callout(text, danger);
  }

  tryCastSkill(heroId, source = "manual") {
    if (!this.running || this.paused || this.ended) return false;
    const hero = this.heroes.find((h) => h.id === heroId);
    if (!hero) return false;
    if (hero.hp <= 0) {
      if (source === "manual") this.hud.event("skill_tap", { hero: heroId, status: "down" });
      return false;
    }
    if (hero.energy < 100) {
      if (source === "manual") this.hud.event("skill_tap", { hero: heroId, status: "not_ready", energy: Math.floor(hero.energy) });
      return false;
    }

    hero.energy = 0;
    hero.readyNotified = false;
    hero.castUntil = this.battleTime + 0.55;
    this.hud.event("skill_cast", { hero: heroId, source, wave: this.wave });

    if (heroId === "rook") {
      for (const ally of this.heroes) {
        if (ally.hp > 0) {
          ally.shield = this.crewStats.rook.shieldAmt;
          ally.shieldTimer = this.crewStats.rook.shieldDur;
        }
      }
      this.rings.push({ x: 112, y: 372, at: this.battleTime, size: 78, color: "#7ce8ff" });
      const boss = this.enemies.find((e) => e.isBoss && e.hp > 0);
      if (boss && boss.charging) {
        boss.charging = false;
        boss.chargeElapsed = 0;
        boss.chargeCooldown = 6.4;
        boss.stunnedUntil = this.battleTime + this.crewStats.rook.stunDur;
        this.freezeUntil = performance.now() + 90;
        this.shockUntil = performance.now() + 220;
        this.labels.push({ x: boss.x - 16, y: boss.y - 36, at: this.battleTime, text: "STUNNED!", color: "#7ce8ff", size: 22 });
        this.setCallout("STUNNED! Attack interrupted!", false, 1.8);
        this.hud.sound("crit");
        this.hud.event("boss_interrupt", { method: source });
      } else {
        this.labels.push({ x: hero.x, y: hero.y - 44, at: this.battleTime, text: "SHIELDED +32", color: "#7ce8ff", size: 17 });
        this.hud.sound("loot");
      }
    } else if (heroId === "maya") {
      [0, 0.18, 0.36].forEach((delay, idx) => {
        this.pendingShots.push({ at: this.battleTime + delay, dmg: 18, isSkill: true, index: idx });
      });
      this.hud.sound("crit");
    }

    this.syncHud();
    return true;
  }

  livingEnemies() {
    return this.enemies.filter((e) => e.hp > 0);
  }

  livingHeroes() {
    return this.heroes.filter((h) => h.hp > 0);
  }

  frontHero() {
    return this.heroes[0].hp > 0 ? this.heroes[0] : this.heroes[1];
  }

  fireProjectile(fromHero, target, dmg, isSkill) {
    if (!target || target.hp <= 0) return;
    this.projectiles.push({
      startX: fromHero.x + 36,
      startY: fromHero.y - 46,
      targetId: target.id,
      x: target.x + (Math.random() - 0.5) * 14,
      y: target.y + (Math.random() - 0.5) * 10,
      at: this.battleTime,
      end: this.battleTime + (isSkill ? 0.17 : 0.22),
      dmg,
      isSkill,
      resolved: false
    });
    this.hud.sound("shot");
  }

  applyDamageToEnemy(enemy, dmg, isSkill) {
    if (!enemy || enemy.hp <= 0) return;
    enemy.hp = Math.max(0, enemy.hp - dmg);
    enemy.hurtUntil = this.battleTime + 0.16;
    this.spawnSplash(enemy.x, enemy.y, isSkill ? 22 : 12, isSkill);
    this.labels.push({
      x: enemy.x + (Math.random() - 0.5) * 18,
      y: enemy.y - 18,
      at: this.battleTime,
      text: isSkill ? `CRIT -${dmg}` : `-${dmg}`,
      color: isSkill ? "#ffdc83" : "#fff5d9",
      size: isSkill ? 20 : 15
    });
    this.hud.sound(isSkill ? "crit" : "hit");
    if (isSkill) {
      this.freezeUntil = performance.now() + 55;
      this.shockUntil = performance.now() + 140;
    }
  }

  applyDamageToHero(hero, rawDmg) {
    if (!hero || hero.hp <= 0) return;
    let remaining = rawDmg;
    let absorbed = 0;
    if (hero.shield > 0) {
      absorbed = Math.min(hero.shield, remaining);
      hero.shield -= absorbed;
      remaining -= absorbed;
    }
    if (remaining > 0) {
      hero.hp = Math.max(0, hero.hp - remaining);
      hero.hurtUntil = this.battleTime + 0.24;
      this.labels.push({ x: hero.x, y: hero.y - 36, at: this.battleTime, text: `-${remaining}`, color: "#ff8c7a", size: 17 });
    } else if (absorbed > 0) {
      this.labels.push({ x: hero.x, y: hero.y - 36, at: this.battleTime, text: `BLOCKED`, color: "#7ce8ff", size: 14 });
    }
    return { dmg: remaining, absorbed };
  }

  spawnSplash(x, y, count, sparks) {
    this.rings.push({ x, y, at: this.battleTime, size: count * 1.9, color: sparks ? "#ffe19e" : "#d9fff9" });
    for (let i = 0; i < count; i++) {
      const warm = sparks && i % 3 === 0;
      this.particles.push({
        x, y, at: this.battleTime, warm,
        vx: (Math.random() - 0.5) * (warm ? 220 : 170),
        vy: -28 - Math.random() * 140,
        radius: 1.5 + Math.random() * 2.5,
        life: 0.25 + Math.random() * 0.35
      });
    }
  }

  update(dt) {
    this.battleTime += dt;

    if (this.battleTime >= RaftSquadBattle.timeLimit) {
      this.finishLoss("timeout");
      return;
    }

    // 护盾计时与能量充能
    for (const hero of this.heroes) {
      if (hero.hp <= 0) continue;
      if (hero.shieldTimer > 0) {
        hero.shieldTimer -= dt;
        if (hero.shieldTimer <= 0) {
          hero.shieldTimer = 0;
          hero.shield = 0;
        }
      }
      if (hero.energy < 100) {
        hero.energy = Math.min(100, hero.energy + hero.enGain * dt);
        if (hero.energy >= 100 && !hero.readyNotified) {
          hero.readyNotified = true;
          this.hud.event("skill_ready", { hero: hero.id });
          if (!this.shownReadyHint) {
            this.shownReadyHint = true;
            this.setCallout("Tap a glowing portrait to cast!", false, 2.2);
          }
        }
      }
    }

    // 队列技能弹道（Maya 3连发）
    for (let i = this.pendingShots.length - 1; i >= 0; i--) {
      const s = this.pendingShots[i];
      if (this.battleTime >= s.at) {
        this.pendingShots.splice(i, 1);
        const target = this.livingEnemies()[0];
        if (target && this.heroes[1].hp > 0) {
          this.fireProjectile(this.heroes[1], target, s.dmg, true);
        }
      }
    }

    // 每1战斗秒自动普攻
    if (this.battleTime >= this.nextAttackTick && this.waveTransitionAt === null) {
      this.nextAttackTick += 1.0;
      const target = this.livingEnemies()[0];
      if (target) {
        const rook = this.heroes[0];
        const maya = this.heroes[1];
        if (rook.hp > 0) {
          this.applyDamageToEnemy(target, rook.atk, false);
          this.hud.event("basic_attack", { hero: "rook", dmg: rook.atk });
        }
        const mayaTarget = this.livingEnemies()[0];
        if (maya.hp > 0 && mayaTarget) {
          this.fireProjectile(maya, mayaTarget, maya.atk, false);
          this.hud.event("basic_attack", { hero: "maya", dmg: maya.atk });
        }
      }
    }

    // 结算飞行弹道
    for (const proj of this.projectiles) {
      if (!proj.resolved && this.battleTime >= proj.end) {
        proj.resolved = true;
        let target = this.enemies.find((e) => e.id === proj.targetId && e.hp > 0);
        if (!target) target = this.livingEnemies()[0];
        if (target) this.applyDamageToEnemy(target, proj.dmg, proj.isSkill);
      }
    }
    this.projectiles = this.projectiles.filter((p) => this.battleTime <= p.end + 0.18);

    // 敌人行为
    for (const enemy of this.livingEnemies()) {
      if (!enemy.isBoss) {
        enemy.biteTimer -= dt;
        if (enemy.biteTimer <= 0) {
          enemy.biteTimer += 1.5;
          const front = this.frontHero();
          if (front) {
            this.applyDamageToHero(front, 4);
            this.spawnSplash(front.x + 12, front.y, 10, false);
          }
        }
      } else {
        if (this.battleTime < enemy.stunnedUntil) continue;
        enemy.biteTimer -= dt;
        if (enemy.biteTimer <= 0) {
          enemy.biteTimer += 6.0;
          const front = this.frontHero();
          if (front) {
            this.applyDamageToHero(front, 14);
            this.hud.sound("swell");
          }
        }
        if (!enemy.charging) {
          enemy.chargeCooldown -= dt;
          if (enemy.chargeCooldown <= 0) {
            enemy.charging = true;
            enemy.chargeElapsed = 0;
            this.setCallout("Croc charging!", true, 2.4);
            this.hud.event("boss_charge", { wave: 2 });
          }
        } else {
          enemy.chargeElapsed += dt;
          if (this.auto && enemy.chargeElapsed >= 0.4 && this.heroes[0].hp > 0 && this.heroes[0].energy >= 100) {
            this.tryCastSkill("rook", "auto");
          }
          if (enemy.charging && enemy.chargeElapsed >= enemy.chargeDuration) {
            enemy.charging = false;
            enemy.chargeElapsed = 0;
            enemy.chargeCooldown = 6.4;
            enemy.lungingUntil = this.battleTime + 0.45;
            const rRes = this.applyDamageToHero(this.heroes[0], 52);
            const mRes = this.applyDamageToHero(this.heroes[1], 20);
            this.hud.flashDamage();
            this.shockUntil = performance.now() + 260;
            this.spawnSplash(146, 360, 26, false);
            this.hud.sound("swell");
            this.hud.event("boss_lunge", { rook: rRes, maya: mRes });
          }
        }
      }
    }

    // Auto模式下Maya满能立即释放
    if (this.auto && this.livingEnemies().length > 0 && this.heroes[1].hp > 0 && this.heroes[1].energy >= 100) {
      this.tryCastSkill("maya", "auto");
    }

    // 全灭检测
    if (this.livingHeroes().length === 0) {
      this.finishLoss("defeated");
      return;
    }

    // 波次切换与胜利检测
    if (this.livingEnemies().length === 0) {
      if (this.wave === 1) {
        if (this.waveTransitionAt === null) {
          this.waveTransitionAt = this.battleTime + 0.6;
        } else if (this.battleTime >= this.waveTransitionAt) {
          this.waveTransitionAt = null;
          this.spawnWave2();
        }
      } else if (this.wave === 2) {
        this.ended = true;
        this.hud.event("battle_end", { outcome: "win", battleTime: Number(this.battleTime.toFixed(2)) });
        setTimeout(() => { if (this.running) this.hud.win(); }, 420);
      }
    }

    if (this.calloutText && this.battleTime > this.calloutUntil) {
      this.calloutText = "";
      this.hud.callout("", false);
    }

    this.particles = this.particles.filter((p) => this.battleTime - p.at < p.life);
    this.rings = this.rings.filter((r) => this.battleTime - r.at < 0.6);
    this.labels = this.labels.filter((l) => this.battleTime - l.at < 0.85);
    this.syncHud();
  }

  finishLoss(reason) {
    this.ended = true;
    this.hud.event("battle_end", { outcome: reason, battleTime: Number(this.battleTime.toFixed(2)) });
    this.hud.fail(reason);
  }

  syncHud() {
    const crewHp = this.heroes.reduce((sum, h) => sum + h.hp, 0);
    const crewMax = this.heroes.reduce((sum, h) => sum + h.maxHp, 0);
    const enemyHp = this.enemies.reduce((sum, e) => sum + e.hp, 0);
    const enemyMax = this.enemies.reduce((sum, e) => sum + e.maxHp, 0);
    this.hud.state({
      wave: this.wave,
      remaining: Math.max(0, Math.ceil(RaftSquadBattle.timeLimit - this.battleTime)),
      crewHp,
      crewMax,
      enemyName: this.wave === 1 ? "Marsh Crocs" : "Armored Croc",
      enemyHp,
      enemyMax,
      heroes: this.heroes
    });
  }

  tick = (now) => {
    if (!this.running) return;
    const rawDt = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    if (!this.paused && !this.ended && now >= this.freezeUntil) {
      this.update(rawDt * this.speed);
    }
    this.draw(now);
    this.frame = requestAnimationFrame(this.tick);
  };

  draw(now) {
    const g = this.ctx;
    g.save();
    g.setTransform(2, 0, 0, 2, 0, 0);
    if (now < this.shockUntil) {
      const power = ((this.shockUntil - now) / 260) * 5;
      g.translate((Math.random() - 0.5) * power * 2, (Math.random() - 0.5) * power * 2);
    }

    // 1. 水域底图与波光
    if (this.art.plate) g.drawImage(this.art.plate, -4, -4, 368, 648);
    g.lineCap = "round";
    for (const f of this.glints) {
      const shimmer = Math.max(0, Math.sin(this.battleTime * f.speed + f.phase)) ** 2;
      if (shimmer < 0.1) continue;
      const x = f.x + Math.sin(this.battleTime * 0.8 + f.phase) * 9;
      g.strokeStyle = `rgba(215,255,230,${shimmer * 0.4})`;
      g.lineWidth = 1.4;
      g.beginPath();
      g.moveTo(x, f.y);
      g.lineTo(x + f.length, f.y + 1);
      g.stroke();
    }

    // 2. 敌方（含Boss红圈预警）
    for (const e of this.enemies) {
      if (e.hp <= 0) continue;
      const bob = Math.sin(this.battleTime * 2.2 + e.x) * 3;
      const lungeOffset = e.isBoss && this.battleTime < e.lungingUntil ? { x: -46, y: 58 } : { x: 0, y: 0 };
      const ex = e.x + lungeOffset.x;
      const ey = e.y + bob + lungeOffset.y;

      if (e.isBoss && e.charging) {
        const p = Math.min(1, e.chargeElapsed / e.chargeDuration);
        g.save();
        g.strokeStyle = `rgba(255, 86, 64, ${0.65 + Math.sin(this.battleTime * 14) * 0.25})`;
        g.fillStyle = "rgba(255, 72, 52, 0.16)";
        g.lineWidth = 2.5;
        g.beginPath();
        g.ellipse(ex - 20, ey + 28, 76 * (1 - p * 0.22), 26 * (1 - p * 0.22), 0, 0, Math.PI * 2);
        g.fill();
        g.stroke();
        g.font = "900 18px sans-serif";
        g.fillStyle = "#ffdf8c";
        g.fillText("!", ex - 54, ey - 32);
        g.restore();
      }

      const sprite = e.isBoss ? (e.charging || this.battleTime < e.lungingUntil ? this.art.bossLunge : this.art.bossSwim) : this.art.minion;
      if (sprite) {
        const w = e.isBoss ? 196 : 104;
        const h = (w * sprite.height) / sprite.width;
        g.save();
        if (this.battleTime < e.hurtUntil) g.filter = "brightness(1.55)";
        g.drawImage(sprite, ex - w / 2, ey - h / 2, w, h);
        g.restore();
        // 头顶小血条
        const bw = e.isBoss ? 86 : 48;
        const bx = ex - bw / 2;
        const by = ey - h / 2 - 10;
        g.fillStyle = "rgba(8,24,34,0.85)";
        g.fillRect(bx - 1, by - 1, bw + 2, 7);
        g.fillStyle = "#e9454d";
        g.fillRect(bx, by, bw * (e.hp / e.maxHp), 5);
        if (e.isBoss && this.battleTime < e.stunnedUntil) {
          g.font = "800 11px sans-serif";
          g.fillStyle = "#7ce8ff";
          g.fillText("STUNNED", bx + 14, by - 4);
        }
      }
    }

    // 3. 左下木筏 + Rook + Maya
    const raftBob = Math.sin(this.battleTime * 2.1) * 3;
    if (this.art.raft) {
      const rw = 216;
      const rh = (rw * this.art.raft.height) / this.art.raft.width;
      g.drawImage(this.art.raft, 8, 342 + raftBob, rw, rh);
    }

    // 先绘后排Maya，再绘前排Rook
    for (const hero of [this.heroes[1], this.heroes[0]]) {
      if (hero.hp <= 0) continue;
      const spr = hero.id === "maya" ? this.art.maya : this.art.rook;
      if (!spr) continue;
      const h = hero.id === "maya" ? 116 : 118;
      const w = (h * spr.width) / spr.height;
      const hx = hero.x - w / 2;
      const hy = hero.y - h + 28 + raftBob;
      g.save();
      if (this.battleTime < hero.hurtUntil) g.filter = "brightness(1.55)";
      g.drawImage(spr, hx, hy, w, h);
      g.restore();

      if (hero.shield > 0) {
        g.save();
        g.strokeStyle = "rgba(124, 232, 255, 0.88)";
        g.fillStyle = "rgba(124, 232, 255, 0.14)";
        g.lineWidth = 2.2;
        g.beginPath();
        g.ellipse(hero.x, hero.y - 26 + raftBob, 36, 48, 0, 0, Math.PI * 2);
        g.fill();
        g.stroke();
        g.restore();
      }
    }

    // 4. 鱼叉弹道
    for (const shot of this.projectiles) {
      const p = Math.min(1, (this.battleTime - shot.at) / (shot.end - shot.at));
      const x = shot.startX + (shot.x - shot.startX) * p;
      const y = shot.startY + (shot.y - shot.startY) * p - Math.sin(p * Math.PI) * 14;
      g.save();
      g.strokeStyle = shot.isSkill ? "#ffd96a" : "#e9fffb";
      g.lineWidth = shot.isSkill ? 3.5 : 2.2;
      g.beginPath();
      g.moveTo(shot.startX, shot.startY);
      g.lineTo(x, y);
      g.stroke();
      g.translate(x, y);
      g.rotate(Math.atan2(shot.y - shot.startY, shot.x - shot.startX));
      g.fillStyle = shot.isSkill ? "#fff1a8" : "#d8fef8";
      g.beginPath();
      g.moveTo(9, 0);
      g.lineTo(-4, -4);
      g.lineTo(-4, 4);
      g.closePath();
      g.fill();
      g.restore();
    }

    // 5. 水花与伤害飘字
    for (const ring of this.rings) {
      const p = (this.battleTime - ring.at) / 0.6;
      g.strokeStyle = ring.color || "#d9fff9";
      g.globalAlpha = Math.max(0, 1 - p);
      g.lineWidth = 1.8;
      g.beginPath();
      g.ellipse(ring.x, ring.y, 8 + p * ring.size, 4 + p * ring.size * 0.42, 0, 0, Math.PI * 2);
      g.stroke();
      g.globalAlpha = 1;
    }
    for (const pt of this.particles) {
      const age = this.battleTime - pt.at;
      g.globalAlpha = Math.max(0, 1 - age / pt.life);
      g.fillStyle = pt.warm ? "#ffcf70" : "#d5fff9";
      g.beginPath();
      g.arc(pt.x + pt.vx * age, pt.y + pt.vy * age + 140 * age * age, pt.radius, 0, Math.PI * 2);
      g.fill();
      g.globalAlpha = 1;
    }
    g.textAlign = "center";
    for (const lbl of this.labels) {
      const age = this.battleTime - lbl.at;
      g.globalAlpha = Math.max(0, 1 - age / 0.85);
      g.font = `900 ${lbl.size}px Lilita, sans-serif`;
      g.strokeStyle = "#081c28";
      g.lineWidth = 3;
      g.strokeText(lbl.text, lbl.x, lbl.y - age * 26);
      g.fillStyle = lbl.color;
      g.fillText(lbl.text, lbl.x, lbl.y - age * 26);
      g.globalAlpha = 1;
    }

    g.restore();
  }
}
