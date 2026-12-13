import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";

export function makeComposer(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.42, 0.45, 0.92);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  return { composer, bloom };
}

/** Gradient night sky dome + stars. Fixed, not data: purely atmosphere. */
export function makeSky(radius: number): THREE.Object3D {
  const g = new THREE.Group();
  const skyU = { uTop: { value: new THREE.Color(0.012, 0.02, 0.06) }, uMid: { value: new THREE.Color(0.03, 0.05, 0.13) }, uHor: { value: new THREE.Color(0.10, 0.12, 0.26) } };
  g.userData.sky = skyU;
  const dome = new THREE.Mesh(new THREE.SphereGeometry(radius, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: skyU,
    vertexShader: "varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
    fragmentShader: `uniform vec3 uTop; uniform vec3 uMid; uniform vec3 uHor; varying vec3 vP; void main(){ float h = normalize(vP).y;
      vec3 c = mix(uHor, uMid, smoothstep(0.0, 0.25, h)); c = mix(c, uTop, smoothstep(0.2, 0.8, h)); gl_FragColor = vec4(c, 1.0); }`,
  }));
  g.add(dome);
  const n = 700, pos = new Float32Array(n * 3);
  let s = 12345; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); // deterministic stars
  for (let i = 0; i < n; i++) {
    const th = rnd() * Math.PI * 2, ph = Math.acos(0.05 + rnd() * 0.95), r = radius * 0.95;
    pos.set([r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph), r * Math.sin(ph) * Math.sin(th)], i * 3);
  }
  const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.add(new THREE.Points(geo, new THREE.PointsMaterial({ color: "#aab8ff", size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0.7, fog: false })));
  return g;
}

/** Slow drifting light motes above the city (ambient particles). */
export function makeMotes(bounds: { x: number; z: number; w: number; d: number }, uTime: { value: number }): THREE.Points {
  const n = 500, pos = new Float32Array(n * 3), seed = new Float32Array(n);
  let s = 777; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < n; i++) { pos.set([bounds.x + rnd() * bounds.w, 2 + rnd() * 40, bounds.z + rnd() * bounds.d], i * 3); seed[i] = rnd(); }
  const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(pos, 3)); geo.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime },
    vertexShader: `attribute float aSeed; uniform float uTime; varying float vA;
      void main(){ vec3 p = position; p.x += sin(uTime*0.15 + aSeed*30.0)*3.0; p.y += sin(uTime*0.2 + aSeed*17.0)*2.0; p.z += cos(uTime*0.12 + aSeed*23.0)*3.0;
        vec4 mv = modelViewMatrix * vec4(p,1.0); gl_Position = projectionMatrix * mv; gl_PointSize = (1.5 + aSeed*2.0) * (160.0 / -mv.z); vA = 0.25 + 0.35*aSeed; }`,
    fragmentShader: "varying float vA; void main(){ float d = length(gl_PointCoord-0.5); if(d>0.5) discard; gl_FragColor = vec4(0.45,0.75,1.0, vA*(1.0-d*2.0)); }",
  });
  return new THREE.Points(geo, mat);
}
