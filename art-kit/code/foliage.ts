/**
 * Sacred Holes interactive foliage: brush through it, slash it, burn it.
 * One draw call per patch. The shader extends MeshStandardMaterial, so your lights, fog and tone mapping still apply.
 *   const f = new Foliage(THREE, { minX, minZ, size: 64, height: (x,z)=>y, density: (x,z)=>0..1 });
 *   scene.add(f.mesh);
 *   each frame: f.touch(player.x, player.z, .55, vel.x, vel.z); f.update(dt, windX, windZ, rain);
 *   on a sword swing: f.cut(x, z, yaw, reach, arc, bladeY)   // returns tufts cut: drop loot, sparks, sound
 *   fire: f.ignite(x, z, radius)                              // spreads by itself, rain slows it
 */
import type * as T3 from 'three';
export interface FoliageOptions {
  minX: number; minZ: number; size: number;
  height(x: number, z: number): number;
  density(x: number, z: number): number;      // 0 none, 1 full. Keep paths and the arena clear.
  count?: number; seed?: number; bladeHeight?: number;
  reedRatio?: number;                          // share of fibre-optic reeds that light up when touched
  onBurnt?(x: number, z: number): void;
}
const G = 256;                                 // cells per side; 64 m gives 25 cm cells

export class Foliage {
  mesh: T3.InstancedMesh; burning = 0;
  private push = new Float32Array(G * G * 3);  // x, z, glow
  private pushTex: T3.DataTexture; private stateTex: T3.DataTexture;
  private pushPx = new Uint8Array(G * G * 4); private statePx = new Uint8Array(G * G * 4); // R height left, G fire, B char
  private fuel = new Float32Array(G * G); private fire = new Float32Array(G * G); private grow = new Float32Array(G * G);
  private tufts = new Uint8Array(G * G); private live = new Set<number>(); private hot = new Set<number>();
  private u: Record<string, { value: any }>; private cell: number; private fireT = 0; private time = 0; private rnd: () => number;
  private o: FoliageOptions;

  constructor(THREE: typeof T3, o: FoliageOptions) {
    this.o = o; this.cell = o.size / G; let s = o.seed ?? 11; this.rnd = () => ((s = Math.imul(s ^ (s >>> 15), 2246822519) + 0x6d2b79f5 | 0) >>> 0) / 4294967296;
    const tex = (d: Uint8Array) => { const t = new THREE.DataTexture(d, G, G, THREE.RGBAFormat); t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t; };
    this.pushPx.fill(128); for (let i = 0; i < G * G; i++) { this.pushPx[i * 4 + 2] = 0; this.statePx[i * 4] = 255; }
    this.pushTex = tex(this.pushPx); this.stateTex = tex(this.statePx);

    // tuft: 5 curved blades, 3 segments each
    const pos: number[] = [], bl: number[] = [], ix: number[] = [], B = 5, S = 3;
    for (let b = 0; b < B; b++) {
      const a = b * 2.399, r = .05 + .07 * (b / B), h = .72 + .28 * ((b * 7 % 5) / 4), w = .021, cx = Math.cos(a), sx = Math.sin(a), out = .20 + .1 * (b % 3);
      for (let k = 0; k <= S; k++) { const t = k / S, y = t * h, q = r + out * t * t, ww = w * (1 - t * .92); for (const e of [-1, 1]) { pos.push(cx * q - sx * ww * e, y, sx * q + cx * ww * e); bl.push(t, b / B); } }
      const z = b * (S + 1) * 2; for (let k = 0; k < S; k++) { const p = z + k * 2; ix.push(p, p + 1, p + 2, p + 1, p + 3, p + 2); }
    }
    const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('blade', new THREE.Float32BufferAttribute(bl, 2));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => i % 3 === 1 ? 1 : 0), 3)); g.setIndex(ix);
    const max = o.count ?? 26000, M = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new THREE.Vector3(), C = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0), extra = new Float32Array(max * 2), H = o.bladeHeight ?? .62;
    this.u = { fPush: { value: this.pushTex }, fState: { value: this.stateTex }, fBox: { value: new THREE.Vector3(o.minX, o.minZ, 1 / o.size) }, fTime: { value: 0 }, fWind: { value: new THREE.Vector2(.5, .2) } };
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .62, side: THREE.DoubleSide });
    mat.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, this.u);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
attribute vec2 blade; attribute vec2 extra; uniform sampler2D fPush, fState; uniform vec3 fBox; uniform float fTime; uniform vec2 fWind; varying vec4 vF; varying vec3 vS;`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
vec3 fRoot = instanceMatrix[3].xyz; vec2 fUv = (fRoot.xz - fBox.xy) * fBox.z; vec3 fP = texture2D(fPush, fUv).xyz; vec3 fS = texture2D(fState, fUv).xyz; vec2 fB = (fP.xy - .50196) * 2.;`)
      .replace('#include <project_vertex>', `
float t = blade.x, keep = max(fS.x, .10); vec3 wp = (instanceMatrix * vec4(transformed * vec3(1., keep, 1.), 1.)).xyz; float hgt = max(wp.y - fRoot.y, 0.);
float gust = sin(dot(fRoot.xz, normalize(fWind + 1e-4)) * .55 - fTime * 1.9) * .5 + .5, flut = sin(fTime * 6.5 + extra.x * 6.28 + blade.y * 9.);
vec2 bend = fWind * (.18 + .62 * gust * gust) + vec2(flut, -flut) * .035 * (1. + length(fWind)); float pushLen = length(fB); bend = mix(bend, fB * 1.75, smoothstep(.02, .35, pushLen));
bend *= t * t; float bl = min(length(bend), 1.45); vec2 bd = bl > 1e-4 ? bend / length(bend) : vec2(0.);   // rotate about the root, so blades never stretch
wp.xz += bd * sin(bl) * hgt; wp.y = fRoot.y + hgt * cos(bl);
vF = vec4(t, extra.y, fP.z, extra.x); vS = fS; vec4 mvPosition = viewMatrix * vec4(wp, 1.); gl_Position = projectionMatrix * mvPosition;`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec4 vF; varying vec3 vS; uniform float fTime;`)
      .replace('#include <color_fragment>', `
vec3 ash = mix(vec3(.010, .017, .018), mix(vec3(.045, .085, .075), vec3(.12, .105, .07), vF.w * .7), vF.x); diffuseColor.rgb = mix(ash, vec3(.008, .007, .007), vS.z); diffuseColor.rgb *= .35 + .65 * vF.x;`)
      .replace('#include <emissivemap_fragment>', `
float reed = step(.5, vF.y) * (1. - vS.z), tip = smoothstep(.55, 1., vF.x); vec3 neon = mix(vec3(.02, .75, 1.), vec3(1., .06, .5), step(.6, fract(vF.w * 7.3)));
totalEmissiveRadiance += neon * reed * (tip * .55 + vF.z * (.35 + tip * 4.));
float em = vS.y * (.55 + .45 * sin(fTime * 17. + vF.w * 40. + vF.x * 6.)); totalEmissiveRadiance += vec3(3.2, .75, .08) * em * smoothstep(.0, .5, vF.x + vS.y * .3);`);
    };
    mat.customProgramCacheKey = () => 'sacred-foliage-1';
    this.mesh = new THREE.InstancedMesh(g as any, mat, max); let n = 0;
    for (let tries = 0; n < max && tries < max * 12; tries++) {
      const x = o.minX + this.rnd() * o.size, z = o.minZ + this.rnd() * o.size, d = o.density(x, z); if (d <= 0 || this.rnd() > d) continue;
      const k = H * (.65 + this.rnd() * .7) * (.7 + .3 * d); P.set(x, o.height(x, z), z); Q.setFromAxisAngle(Y, this.rnd() * 6.283); C.set(1, k, 1); M.compose(P, Q, C); this.mesh.setMatrixAt(n, M);
      extra[n * 2] = this.rnd(); extra[n * 2 + 1] = this.rnd() < (o.reedRatio ?? .07) ? 1 : 0; const c = this.at(x, z); if (c >= 0) { this.tufts[c] = Math.min(255, this.tufts[c] + 1); this.fuel[c] = 1; } n++;
    }
    this.mesh.count = n; g.setAttribute('extra', new THREE.InstancedBufferAttribute(extra, 2)); this.mesh.frustumCulled = false; this.mesh.receiveShadow = true; this.mesh.castShadow = false;
  }
  private at(x: number, z: number) { const i = Math.floor((x - this.o.minX) / this.cell), j = Math.floor((z - this.o.minZ) / this.cell); return i < 0 || j < 0 || i >= G || j >= G ? -1 : j * G + i; }
  private each(x: number, z: number, r: number, f: (c: number, dx: number, dz: number, d: number) => void) {
    const C = this.cell, a = Math.max(0, Math.floor((x - r - this.o.minX) / C)), b = Math.min(G - 1, Math.floor((x + r - this.o.minX) / C)), c = Math.max(0, Math.floor((z - r - this.o.minZ) / C)), d = Math.min(G - 1, Math.floor((z + r - this.o.minZ) / C));
    for (let j = c; j <= d; j++) for (let i = a; i <= b; i++) { const dx = this.o.minX + (i + .5) * C - x, dz = this.o.minZ + (j + .5) * C - z, l = Math.hypot(dx, dz); if (l <= r) f(j * G + i, dx, dz, l); }
  }
  /** Anything that moves: player, enemies, a roll (bigger r), a landing (r 1.4, vx=vz=0). */
  touch(x: number, z: number, r: number, vx = 0, vz = 0) {
    const sp = Math.min(1, Math.hypot(vx, vz) / 6), P = this.push;
    this.each(x, z, r + .25, (c, dx, dz, d) => {
      const w = 1 - d / (r + .25), k = Math.min(1, w * 1.7), i = c * 3, L = d || 1, px = (dx / L * .8 + vx * .07) * k, pz = (dz / L * .8 + vz * .07) * k;
      if (px * px + pz * pz > P[i] * P[i] + P[i + 1] * P[i + 1] * .8) { P[i] += (px - P[i]) * .5; P[i + 1] += (pz - P[i + 1]) * .5; } P[i + 2] = Math.max(P[i + 2], k * (.35 + .65 * sp)); this.live.add(c);
    });
  }
  /** Sword arc. yaw 0 faces +Z. Returns tufts cut. */
  cut(x: number, z: number, yaw: number, reach = 1.9, arc = 2.4, bladeY = .16): number {
    let n = 0; const fx = Math.sin(yaw), fz = Math.cos(yaw), cos = Math.cos(arc / 2), keep = Math.max(.1, Math.min(1, bladeY / (this.o.bladeHeight ?? .62)));
    this.each(x, z, reach, (c, dx, dz, d) => { if (d > .25 && (dx * fx + dz * fz) / d < cos) return; if (this.statePx[c * 4] > keep * 255 + 20 && this.tufts[c]) { n += this.tufts[c]; } if (this.statePx[c * 4] > keep * 255) { this.statePx[c * 4] = keep * 255; this.grow[c] = 0; this.dirty = true; }
      this.push[c * 3] += fz * .5; this.push[c * 3 + 1] -= fx * .5; this.push[c * 3 + 2] = 1; this.live.add(c); });
    return n;
  }
  ignite(x: number, z: number, r = .5) { this.each(x, z, r, c => { if (this.fuel[c] > .1 && !this.fire[c]) { this.fire[c] = .05; this.hot.add(c); } }); }
  /** Fire strength 0..1 at a point, for damage and light. */
  heat(x: number, z: number) { const c = this.at(x, z); return c < 0 ? 0 : this.fire[c]; }
  private dirty = false;
  update(dt: number, windX = .5, windZ = .2, rain = 0) {
    this.time += dt; this.u.fTime.value = this.time; this.u.fWind.value.set(windX, windZ);
    if (this.live.size) {                                       // springy recovery, only where something happened
      const a = Math.exp(-2.6 * dt), g = Math.exp(-1.5 * dt), P = this.push;
      for (const c of this.live) { const i = c * 3; P[i] *= a; P[i + 1] *= a; P[i + 2] *= g; if (Math.abs(P[i]) + Math.abs(P[i + 1]) + P[i + 2] < .015) { P[i] = P[i + 1] = P[i + 2] = 0; this.live.delete(c); }
        this.pushPx[c * 4] = 128 + Math.max(-1, Math.min(1, P[i])) * 127; this.pushPx[c * 4 + 1] = 128 + Math.max(-1, Math.min(1, P[i + 1])) * 127; this.pushPx[c * 4 + 2] = Math.min(1, P[i + 2]) * 255; }
      this.pushTex.needsUpdate = true;
    }
    this.fireT += dt; if (this.hot.size && this.fireT > .06) {
      const h = this.fireT; this.fireT = 0; this.burning = this.hot.size; const w = Math.hypot(windX, windZ) || 1;
      for (const c of [...this.hot]) {
        this.fire[c] = Math.min(1, this.fire[c] + h * 2.2); this.fuel[c] -= h * (.42 + rain * .5);
        if (this.fire[c] > .45) for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
          const n = c + i + j * G; if (n < 0 || n >= G * G || Math.abs(n % G - c % G) > 1 || this.fire[n] || this.fuel[n] <= .1) continue;
          if (this.rnd() < h * (1.5 + 1.6 * (i * windX + j * windZ) / w) * (1 - rain * .72)) { this.fire[n] = .05; this.hot.add(n); }
        }
        const p = c * 4; if (this.fuel[c] <= 0) { this.fire[c] = 0; this.fuel[c] = 0; this.hot.delete(c); this.o.onBurnt?.(this.o.minX + (c % G + .5) * this.cell, this.o.minZ + (Math.floor(c / G) + .5) * this.cell); }
        this.statePx[p + 1] = this.fire[c] * 255; this.statePx[p + 2] = Math.max(this.statePx[p + 2], (1 - this.fuel[c]) * 255); this.statePx[p] = Math.min(this.statePx[p], 55 + this.fuel[c] * 200);
      }
      this.burning = this.hot.size; this.dirty = true;
    }
    if (this.dirty) { this.stateTex.needsUpdate = true; this.dirty = false; }
  }
  /** Call when the player rests at a checkpoint: everything grows back, like the enemies. */
  reset() { this.push.fill(0); this.live.clear(); this.hot.clear(); this.fire.fill(0); this.burning = 0; for (let c = 0; c < G * G; c++) { this.fuel[c] = this.tufts[c] ? 1 : 0; const p = c * 4; this.pushPx[p] = this.pushPx[p + 1] = 128; this.pushPx[p + 2] = 0; this.statePx[p] = 255; this.statePx[p + 1] = this.statePx[p + 2] = 0; } this.pushTex.needsUpdate = this.stateTex.needsUpdate = true; }
}
