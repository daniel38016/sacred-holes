/**
 * Sacred Holes locomotion. Pure logic: no three.js, no DOM, no allocation per step.
 * Feel targets: Souls weight (commitment, stamina, i-frames) with Zelda-style traversal
 * (auto-jump forgiveness, ledge mantle, sprint-slide, short glide).
 * Metres, seconds, radians. Y up. Yaw 0 faces +Z, positive yaw turns towards +X.
 */
export type MoveState = 'ground' | 'air' | 'roll' | 'backstep' | 'mantle' | 'slide' | 'glide' | 'locked';

export interface MoveInput {
  /** Stick or WASD, camera space, x right, y forward. Any length; it is clamped to 1. */
  x: number; y: number;
  camYaw: number;
  sprint: boolean;            // held
  jump: boolean;              // held (edges are detected here)
  dodge: boolean;             // held
  /** Yaw to face while locked on, or null. */
  lockYaw: number | null;
}

/** Your existing collision goes behind these three calls. */
export interface MoveWorld {
  /** Highest walkable surface at x,z not above y + step. -Infinity if none. Slope normal goes in n. */
  ground(x: number, z: number, y: number, n: [number, number, number]): number;
  /** Slide a capsule from p by d; write the allowed position to out; return true if a wall was hit. */
  slide(p: V3, d: V3, radius: number, height: number, out: V3): boolean;
  /** Ledge in front of the player: top height, or null. Must also check there is room to stand. */
  ledge?(p: V3, dirX: number, dirZ: number, reach: number, maxUp: number): number | null;
}
export interface V3 { x: number; y: number; z: number }

export const TUNE = {
  radius: .32, height: 1.8, step: .38,
  walk: 2.1, run: 5.0, sprint: 7.4, strafe: 3.7, back: 3.1,
  accel: 30, decel: 38, sprintAccel: 15,     // m/s^2
  turn: 13, turnSprint: 5.2, turnAir: 2.6,   // rad/s at full speed
  gravity: 24, fallGravity: 33, terminal: 26, jump: 8.3, jumpCut: .48,
  coyote: .11, buffer: .22, airAccel: 9,
  roll: { time: .62, dist: 4.5, iFrom: .04, iTo: .36, cancel: .47, cost: 22 },
  backstep: { time: .42, dist: 2.3, iFrom: .03, iTo: .20, cancel: .32, cost: 14 },
  slide: { time: .70, boost: 9.4, cost: 12 },
  mantle: { reach: .75, maxUp: 2.1, time: .46 },
  glide: { fall: 2.1, speed: 6.6, cost: 11 },
  stamina: { max: 100, regen: 38, delay: .55, sprint: 13, jump: 10, tired: 25 },
  landHard: 13, landRecover: .28,
};

const TAU = Math.PI * 2;
export const wrap = (a: number) => { a = (a + Math.PI) % TAU; return (a < 0 ? a + TAU : a) - Math.PI; };
const clamp = (v: number, a: number, b: number) => v < a ? a : v > b ? b : v;
const damp = (k: number, dt: number) => 1 - Math.exp(-k * dt);
/** Fast push-off, long settle. Integral over 0..1 is 1, so distance is exact. */
const burst = (t: number) => 3 * (1 - t) * (1 - t);

export class Locomotion {
  pos: V3 = { x: 0, y: 0, z: 0 };
  vel: V3 = { x: 0, y: 0, z: 0 };
  yaw = 0;
  state: MoveState = 'ground';
  t = 0;                       // time in the current state
  stamina = TUNE.stamina.max;
  exhausted = false;

  /** Read these from the animation and camera code. */
  readonly out = {
    speed: 0,                  // horizontal m/s
    strafeX: 0, strafeY: 0,    // -1..1 in facing space, for the lock-on blend
    lean: 0, pitch: 0,         // body lean into turns and into acceleration, radians
    stride: 0,                 // 0..1 gait phase locked to distance, so feet never skate
    grounded: true, invulnerable: false, sprinting: false,
    canAct: true,              // attacks may start
    squash: 0,                 // landing compression, 0..1
    step: 0,                   // 1 left foot, 2 right foot on the frame it lands, otherwise 0
    landed: 0,                 // impact speed on the landing frame, otherwise 0
  };

  private air = 0; private jumpBuf = 0; private dodgeBuf = 0; private wasJump = false; private wasDodge = false;
  private regenWait = 0; private recover = 0; private dirX = 0; private dirZ = 1; private rose = false;
  private from: V3 = { x: 0, y: 0, z: 0 }; private to: V3 = { x: 0, y: 0, z: 0 };
  private d: V3 = { x: 0, y: 0, z: 0 }; private o: V3 = { x: 0, y: 0, z: 0 }; private n: [number, number, number] = [0, 1, 0];
  private acc = 0; private lastYaw = 0; private prev: V3 = { x: 0, y: 0, z: 0 };
  /** Position for rendering, interpolated between fixed steps. */
  view: V3 = { x: 0, y: 0, z: 0 };

  private world: MoveWorld;
  constructor(world: MoveWorld) { this.world = world; }

  teleport(x: number, y: number, z: number, yaw = this.yaw) {
    for (const p of [this.pos, this.prev, this.view]) { p.x = x; p.y = y; p.z = z; }
    this.vel.x = this.vel.y = this.vel.z = 0; this.yaw = this.lastYaw = yaw; this.set('ground');
  }

  /** Call once per rendered frame. Simulates at a fixed 120 Hz, so feel does not change with frame rate. */
  update(dt: number, i: MoveInput) {
    const o = this.out; o.step = 0; o.landed = 0;
    this.acc = Math.min(this.acc + dt, .1);
    const h = 1 / 120;
    while (this.acc >= h) { this.acc -= h; this.prev.x = this.pos.x; this.prev.y = this.pos.y; this.prev.z = this.pos.z; this.tick(h, i); }
    const a = this.acc / h, p = this.prev, q = this.pos;
    this.view.x = p.x + (q.x - p.x) * a; this.view.y = p.y + (q.y - p.y) * a; this.view.z = p.z + (q.z - p.z) * a;
  }

  /** Attacks, parries, hits: hand control to an animation. vel is kept, then braked. */
  lock() { this.set('locked'); }
  release() { if (this.state === 'locked') this.set('ground'); }
  /** Push from an attack step or a hit. */
  impulse(x: number, z: number) { this.vel.x += x; this.vel.z += z; }
  spend(n: number): boolean {
    if (this.exhausted || this.stamina <= 0) return false;
    this.stamina -= n; this.regenWait = TUNE.stamina.delay;
    if (this.stamina <= 0) { this.stamina = 0; this.exhausted = true; }
    return true;
  }

  private set(s: MoveState) { this.state = s; this.t = 0; }

  private tick(h: number, i: MoveInput) {
    const T = TUNE, o = this.out, v = this.vel;
    this.t += h;
    this.jumpBuf = i.jump && !this.wasJump ? T.buffer : this.jumpBuf - h;
    this.dodgeBuf = i.dodge && !this.wasDodge ? T.buffer : this.dodgeBuf - h;
    this.wasJump = i.jump; this.wasDodge = i.dodge;

    // stick to world direction
    let len = Math.hypot(i.x, i.y); const mag = len < .12 ? 0 : Math.min(1, len);
    if (len < 1e-4) len = 1;
    const s = Math.sin(i.camYaw), c = Math.cos(i.camYaw), ix = i.x / len, iy = i.y / len;
    const wx = mag ? -ix * c + iy * s : 0, wz = mag ? ix * s + iy * c : 0;

    if (this.regenWait > 0) this.regenWait -= h;
    else if (this.state !== 'glide') this.stamina = Math.min(T.stamina.max, this.stamina + T.stamina.regen * h);
    if (this.exhausted && this.stamina >= T.stamina.tired) this.exhausted = false;
    if (this.recover > 0) this.recover -= h;

    const sprint = i.sprint && mag > .5 && !this.exhausted && i.lockYaw === null;
    o.sprinting = false; o.invulnerable = false; o.canAct = false;

    switch (this.state) {
      case 'ground': this.ground(h, i, wx, wz, mag, sprint); break;
      case 'air': case 'glide': this.airborne(h, i, wx, wz, mag); break;
      case 'roll': case 'backstep': {
        const R = T[this.state], k = this.t / R.time;
        const sp = R.dist / R.time * burst(Math.min(1, k)); v.x = this.dirX * sp; v.z = this.dirZ * sp;
        o.invulnerable = this.t >= R.iFrom && this.t <= R.iTo;
        if (this.t >= R.cancel) {
          o.canAct = true;
          if (this.dodgeBuf > 0 && this.dodge(wx, wz, mag)) break;
          if (this.jumpBuf > 0 && this.jump()) break;
        }
        if (k >= 1 || (this.t >= R.cancel && mag > .3)) { if (mag) { const e = Math.max(sp, T.walk); v.x = this.dirX * e; v.z = this.dirZ * e; } this.set('ground'); }
        break;
      }
      case 'slide': {
        const k = this.t / T.slide.time, sp = T.slide.boost * (1 - .62 * k * k);
        this.face(Math.atan2(wx, wz), mag ? 2.2 : 0, h); this.dirX = Math.sin(this.yaw); this.dirZ = Math.cos(this.yaw);
        v.x = this.dirX * sp; v.z = this.dirZ * sp; o.canAct = true;
        if (this.jumpBuf > 0 && this.jump()) break;
        if (k >= 1) this.set('ground');
        break;
      }
      case 'mantle': {
        const k = Math.min(1, this.t / T.mantle.time), up = 1 - (1 - Math.min(1, k * 1.55)) ** 3, f = clamp((k - .38) / .62, 0, 1), fw = f * f * (3 - 2 * f);
        this.pos.y = this.from.y + (this.to.y - this.from.y) * up;
        this.pos.x = this.from.x + (this.to.x - this.from.x) * fw; this.pos.z = this.from.z + (this.to.z - this.from.z) * fw;
        v.y = 0; if (k >= 1) { v.x = this.dirX * T.walk; v.z = this.dirZ * T.walk; this.set('ground'); }
        this.finish(h, 0, 0); return;
      }
      case 'locked': { const b = Math.exp(-7 * h); v.x *= b; v.z *= b; if (i.lockYaw !== null) this.face(i.lockYaw, 4, h); break; }
    }
    this.integrate(h, wx, wz, mag);
  }

  private ground(h: number, i: MoveInput, wx: number, wz: number, mag: number, sprint: boolean) {
    const T = TUNE, v = this.vel, o = this.out; o.canAct = true;
    if (this.dodgeBuf > 0 && (sprint && Math.hypot(v.x, v.z) > T.run + .8 ? this.slide() : this.dodge(wx, wz, mag))) return;
    if (this.jumpBuf > 0 && this.jump()) return;
    let top = mag < .55 ? T.walk * (mag / .55) : T.walk + (T.run - T.walk) * ((mag - .55) / .45);
    if (this.recover > 0) top *= .35;
    if (sprint && this.recover <= 0) { top = T.sprint; o.sprinting = true; this.stamina -= T.stamina.sprint * h; this.regenWait = T.stamina.delay * .5; if (this.stamina <= 0) { this.stamina = 0; this.exhausted = true; } }
    let tx: number, tz: number;
    if (i.lockYaw !== null) {
      this.face(i.lockYaw, 16, h);
      const f = wx * Math.sin(this.yaw) + wz * Math.cos(this.yaw); top = Math.min(top, f < -.3 ? T.back : f > .75 ? T.run * .86 : T.strafe);
      tx = wx * top; tz = wz * top;
    } else {
      const sp = Math.hypot(v.x, v.z);
      if (mag) this.face(Math.atan2(wx, wz), sp > T.run + .5 ? T.turnSprint : T.turn, h);
      // Move along the facing, not the stick: this gives curved, weighted turns instead of sliding sideways.
      const off = mag ? Math.abs(wrap(Math.atan2(wx, wz) - this.yaw)) : 0, k = mag ? clamp(1.15 - off * .62, .12, 1) : 0;
      tx = Math.sin(this.yaw) * top * k; tz = Math.cos(this.yaw) * top * k;
    }
    const cur = Math.hypot(v.x, v.z), rate = mag === 0 || Math.hypot(tx, tz) < cur - .05 ? T.decel : sprint && cur > T.run - .2 ? T.sprintAccel : T.accel;
    const dx = tx - v.x, dz = tz - v.z, d = Math.hypot(dx, dz), m = rate * h;
    if (d <= m) { v.x = tx; v.z = tz; } else { v.x += dx / d * m; v.z += dz / d * m; }
  }

  private airborne(h: number, i: MoveInput, wx: number, wz: number, mag: number) {
    const T = TUNE, v = this.vel; this.air += h;
    if (this.jumpBuf > 0 && this.air < T.coyote && !this.rose && this.jump()) return;
    if (this.rose && !i.jump && v.y > 0) { v.y *= T.jumpCut; this.rose = false; }     // short hop
    // Glide: press jump again in the air and hold it.
    if (this.state === 'air' && this.jumpBuf > 0 && v.y < 1 && this.air > .18 && this.spend(4)) { this.jumpBuf = 0; this.set('glide'); }
    const glide = this.state === 'glide', cap = glide ? T.glide.speed : Math.max(T.run, Math.hypot(v.x, v.z));
    if (glide && (!i.jump || !this.drain(T.glide.cost * h))) this.set('air');
    if (mag) {
      if (i.lockYaw === null) this.face(Math.atan2(wx, wz), glide ? 3.4 : T.turnAir, h);
      v.x += wx * T.airAccel * mag * h; v.z += wz * T.airAccel * mag * h;
      const sp = Math.hypot(v.x, v.z); if (sp > cap) { v.x *= cap / sp; v.z *= cap / sp; }
    }
    if (this.state === 'glide') v.y += (-T.glide.fall - v.y) * damp(7, h);
    else v.y = Math.max(-T.terminal, v.y - (v.y > 0 ? T.gravity : T.fallGravity) * h);
    if (mag > .4 && v.y < 4.5) this.tryMantle(wx, wz);
  }

  private drain(n: number) { this.stamina -= n; this.regenWait = TUNE.stamina.delay; if (this.stamina <= 0) { this.stamina = 0; this.exhausted = true; return false; } return true; }
  private jump() { if (!this.spend(TUNE.stamina.jump)) return false; this.jumpBuf = 0; this.vel.y = TUNE.jump; this.air = 0; this.rose = true; this.set('air'); return true; }
  private slide() { if (!this.spend(TUNE.slide.cost)) return false; this.dodgeBuf = 0; this.set('slide'); return true; }
  private dodge(wx: number, wz: number, mag: number) {
    const back = mag < .2, R = back ? TUNE.backstep : TUNE.roll; if (!this.spend(R.cost)) return false;
    this.dodgeBuf = 0; if (back) { this.dirX = -Math.sin(this.yaw); this.dirZ = -Math.cos(this.yaw); } else { this.dirX = wx; this.dirZ = wz; this.yaw = Math.atan2(wx, wz); }
    this.set(back ? 'backstep' : 'roll'); return true;
  }
  private tryMantle(wx: number, wz: number): boolean {
    const M = TUNE.mantle, top = this.world.ledge?.(this.pos, wx, wz, M.reach, M.maxUp); if (top == null || top - this.pos.y < .3 || top - this.pos.y > M.maxUp) return false;
    this.from.x = this.pos.x; this.from.y = this.pos.y; this.from.z = this.pos.z; const r = M.reach + TUNE.radius * .6;
    this.to.x = this.pos.x + wx * r; this.to.y = top; this.to.z = this.pos.z + wz * r; this.dirX = wx; this.dirZ = wz; this.yaw = Math.atan2(wx, wz); this.set('mantle'); return true;
  }

  private face(y: number, rate: number, h: number) { const d = wrap(y - this.yaw), m = rate * h * clamp(Math.abs(d) * 2.4, .25, 1); this.yaw = wrap(this.yaw + clamp(d, -m, m)); }

  private integrate(h: number, wx: number, wz: number, mag: number) {
    const T = TUNE, v = this.vel, d = this.d, o = this.o, p = this.pos, air = this.state === 'air' || this.state === 'glide';
    d.x = v.x * h; d.y = air ? v.y * h : 0; d.z = v.z * h;
    const hit = this.world.slide(p, d, T.radius, T.height, o), ax = v.x, az = v.z;
    if (hit) { const mx = (o.x - p.x) / h, mz = (o.z - p.z) / h; v.x = mx; v.z = mz; }
    p.x = o.x; p.y = o.y; p.z = o.z;
    const g = this.world.ground(p.x, p.z, p.y, this.n);
    if (air) {
      if (v.y <= 0 && p.y <= g) { p.y = g; this.land(-v.y); }
    } else if (g >= p.y - T.step) {                       // follow steps and slopes without hopping
      p.y += (g - p.y) * (g > p.y ? damp(26, h) : damp(34, h)); if (Math.abs(g - p.y) < .002) p.y = g;
    } else { this.air = 0; this.rose = false; v.y = 0; this.set('air'); }
    if (hit && this.state === 'ground' && mag > .7 && ax * wx + az * wz > 1.2) this.tryMantle(wx, wz);
    this.finish(h, hit ? 0 : ax, hit ? 0 : az);
  }

  private land(speed: number) {
    const o = this.out; o.landed = speed; o.squash = clamp((speed - 3) / 14, .12, 1); this.vel.y = 0; this.set('ground');
    if (speed > TUNE.landHard) { if (this.dodgeBuf > 0) return; this.recover = TUNE.landRecover; this.vel.x *= .4; this.vel.z *= .4; }  // roll on landing to keep speed
  }

  private lvx = 0; private lvz = 0;
  private finish(h: number, _x: number, _z: number) {
    const o = this.out, v = this.vel, sp = Math.hypot(v.x, v.z), s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    o.speed = sp; o.grounded = this.state !== 'air' && this.state !== 'glide' && this.state !== 'mantle';
    const f = v.x * s + v.z * c, r = -v.x * c + v.z * s; o.strafeX = clamp(r / TUNE.strafe, -1, 1); o.strafeY = clamp(f / TUNE.run, -1, 1);
    const turn = wrap(this.yaw - this.lastYaw) / h, a = ((v.x - this.lvx) * s + (v.z - this.lvz) * c) / h; this.lastYaw = this.yaw; this.lvx = v.x; this.lvz = v.z;
    o.lean += (clamp(-turn * sp * .0105, -.30, .30) - o.lean) * damp(9, h);
    o.pitch += (clamp(a * .0048, -.16, .16) - o.pitch) * damp(8, h);
    o.squash *= Math.exp(-9 * h);
    if (o.grounded && this.state === 'ground' && sp > .25) {
      const len = 1.15 + sp * .27, b = o.stride; o.stride = (o.stride + sp * h / len) % 1;   // metres per full cycle grow with speed
      if (o.stride < b) o.step = 1; else if (b < .5 && o.stride >= .5) o.step = 2;
    } else if (sp <= .25) o.stride += ((o.stride < .5 ? 0 : 1) - o.stride) * damp(6, h) % 1;
  }
}
