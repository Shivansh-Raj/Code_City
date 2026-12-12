import { riskPalette } from "./palette";
import * as THREE from "three";

export interface Emitter { x: number; y: number; z: number; sev: number }
export interface Beacon { x: number; y: number; z: number; risk: number }

/** Smoke (medium damage) and sparks (severe) above damaged buildings. Severity comes from real issues; see main.ts for the mapping. */
export function makeDamage(emitters: Emitter[], uTime: { value: number }): { smoke: THREE.Points; sparks: THREE.Points } {
  const build = (kind: "smoke" | "spark") => {
    const sel = emitters.filter((e) => (kind === "smoke" ? e.sev >= 3 : e.sev >= 6));
    const per = kind === "smoke" ? 14 : 10, n = sel.length * per;
    const base = new Float32Array(n * 3), seed = new Float32Array(n * 2), POS = new Float32Array(n * 3);
    let k = 0, s = kind === "smoke" ? 99 : 4242; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (const e of sel) for (let j = 0; j < per; j++, k++) { base.set([e.x, e.y, e.z], k * 3); seed.set([rnd(), Math.min(1, e.sev / 12)], k * 2); }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(POS, 3)); g.setAttribute("aBase", new THREE.BufferAttribute(base, 3)); g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 2));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    const smoke = kind === "smoke";
    return new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: smoke ? THREE.NormalBlending : THREE.AdditiveBlending, uniforms: { uTime, uWatch: riskPalette.uWatch, uHigh: riskPalette.uHigh },
      vertexShader: smoke ? `attribute vec3 aBase; attribute vec2 aSeed; uniform float uTime; varying float vA;
        void main(){ float t = fract(uTime*0.10 + aSeed.x); vec3 p = aBase + vec3(sin(aSeed.x*40.0 + t*3.0)*1.4*t, t*7.0, cos(aSeed.x*31.0 + t*2.0)*1.4*t);
          vec4 mv = modelViewMatrix*vec4(p,1.0); gl_Position = projectionMatrix*mv; gl_PointSize = (3.0 + t*10.0) * (200.0 / -mv.z); vA = (1.0 - t) * (0.10 + 0.22*aSeed.y); }`
        : `attribute vec3 aBase; attribute vec2 aSeed; uniform float uTime; varying float vA;
        void main(){ float t = fract(uTime*0.8 + aSeed.x*3.1); float a = aSeed.x*6.2831*5.0; vec3 p = aBase + vec3(cos(a)*1.8*t, 3.2*t - 4.5*t*t + 0.3, sin(a)*1.8*t);
          vec4 mv = modelViewMatrix*vec4(p,1.0); gl_Position = projectionMatrix*mv; gl_PointSize = 2.2 * (200.0 / -mv.z); vA = (1.0 - t); }`,
      fragmentShader: smoke ? "varying float vA; void main(){ float d = length(gl_PointCoord-0.5); if(d>0.5) discard; gl_FragColor = vec4(0.42,0.44,0.52, vA*(1.0-d*2.0)); }"
        : "varying float vA; void main(){ float d = length(gl_PointCoord-0.5); if(d>0.5) discard; gl_FragColor = vec4(3.0,1.5,0.35, vA*(1.0-d*1.6)); }",
    }));
  };
  return { smoke: build("smoke"), sparks: build("spark") };
}

/** Pulsing roof beacons on high-risk buildings (amber for high, red for critical). */
export function makeBeacons(beacons: Beacon[], uTime: { value: number }): THREE.Points {
  const n = beacons.length, POS = new Float32Array(n * 3), base = new Float32Array(n * 3), info = new Float32Array(n * 2);
  beacons.forEach((b, i) => { base.set([b.x, b.y, b.z], i * 3); info.set([b.risk, (i * 0.37) % 1], i * 2); });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(POS, 3)); g.setAttribute("aBase", new THREE.BufferAttribute(base, 3)); g.setAttribute("aInfo", new THREE.BufferAttribute(info, 2));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  return new THREE.Points(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime },
    vertexShader: `attribute vec3 aBase; attribute vec2 aInfo; uniform float uTime; varying float vP; varying float vR;
      void main(){ vP = 0.5 + 0.5*sin(uTime*(2.0 + aInfo.x*3.0) + aInfo.y*6.28); vR = aInfo.x;
        vec4 mv = modelViewMatrix*vec4(aBase + vec3(0.0,0.8,0.0),1.0); gl_Position = projectionMatrix*mv; gl_PointSize = (4.5 + 4.0*vP) * (200.0 / -mv.z); }`,
    fragmentShader: `uniform vec3 uWatch; uniform vec3 uHigh; varying float vP; varying float vR; void main(){ float d = length(gl_PointCoord-0.5); if(d>0.5) discard;
      vec3 c = 3.0 * mix(uWatch, uHigh, smoothstep(0.7,0.85,vR)); gl_FragColor = vec4(c, (0.35+0.65*vP)*(1.0-d*2.0)); }`,
  }));
}
