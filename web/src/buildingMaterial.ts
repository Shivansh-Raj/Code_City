import { riskPalette } from "./palette";
import * as THREE from "three";

/**
 * Building material: MeshStandardMaterial patched with
 *  - procedural windows (lit probability = functions / cells, so lit windows ≈ number of functions),
 *  - risk tint (cool -> amber -> red), static lean + sway for high risk,
 *  - damage: dead and flickering windows,
 *  - optional risk heat-map layer.
 * Per-instance attributes: aInfo(p_lit, risk01, seed, 0), aDmg(dead, flicker), aGrid(colsX, colsZ, floors), aDim(w, h, d).
 */
export interface BuildingUniforms { uTime: { value: number }; uHeat: { value: number }; uSway: { value: number }; uWindows: { value: number }; uWatch: { value: THREE.Color }; uHigh: { value: THREE.Color } }

export function makeBuildingMaterial(): { material: THREE.MeshStandardMaterial; uniforms: BuildingUniforms } {
  const uniforms: BuildingUniforms = { uTime: { value: 0 }, uHeat: { value: 0 }, uSway: { value: 1 }, uWindows: { value: 1 }, uWatch: riskPalette.uWatch, uHigh: riskPalette.uHigh };
  const material = new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.2 });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>
        attribute vec4 aInfo; attribute vec2 aDmg; attribute vec3 aGrid; attribute vec3 aDim;
        uniform float uTime; uniform float uSway;
        varying vec3 vOP; varying vec3 vON; varying vec4 vInfo; varying vec2 vDmg; varying vec3 vGrid;`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        vOP = position; vON = normal; vInfo = aInfo; vDmg = aDmg; vGrid = aGrid;
        float rk = clamp((aInfo.y - 0.6) / 0.4, 0.0, 1.0);          // only high/critical buildings move
        float ang = rk * 0.018 + uSway * rk * 0.010 * sin(uTime * (0.7 + rk) + aInfo.z * 6.2831);
        transformed.x += ang * position.y * aDim.y / aDim.x;`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
        uniform float uTime; uniform float uHeat; uniform float uWindows; uniform vec3 uWatch; uniform vec3 uHigh;
        varying vec3 vOP; varying vec3 vON; varying vec4 vInfo; varying vec2 vDmg; varying vec3 vGrid;
        float hash3(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        vec3 heatColor(float r){
          vec3 c = mix(vec3(0.10,0.45,0.55), uWatch, smoothstep(0.30, 0.45, r));
          c = mix(c, mix(uWatch, uHigh, 0.6), smoothstep(0.55, 0.70, r));
          return mix(c, uHigh, smoothstep(0.78, 0.92, r));
        }`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        diffuseColor.rgb = mix(diffuseColor.rgb, heatColor(vInfo.y) * 0.85, uHeat);`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        { // rim light: a cool edge glow on silhouettes so towers separate from the dark ground and fog (never amber/red)
          float rim = pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), 3.0);
          totalEmissiveRadiance += mix(vec3(0.28, 0.5, 1.0), diffuseColor.rgb, 0.45) * rim * 0.30;
        }
        totalEmissiveRadiance += (vec3(0.25, 0.7, 1.0) * max(vInfo.w, 0.0) + vec3(1.0, 0.18, 0.1) * max(-vInfo.w, 0.0)) * 0.9; // live-change pulse (cyan = new/edited, red = deleted)
        {
          vec3 n = normalize(vON);
          if (uWindows > 0.5 && abs(n.y) < 0.5 && vInfo.x > 0.0) {
            bool onX = abs(n.x) > 0.5;
            float u = onX ? vOP.z : vOP.x;
            float cols = onX ? vGrid.y : vGrid.x;
            vec2 g = vec2(u * cols, vOP.y * vGrid.z);
            vec2 cell = floor(g); vec2 f = fract(g);
            float face = n.x > 0.5 ? 0.0 : (n.x < -0.5 ? 1.0 : (n.z > 0.5 ? 2.0 : 3.0));
            float h1 = hash3(vec3(cell, face + vInfo.z * 17.0));
            float h2 = hash3(vec3(cell.yx, face * 3.1 + vInfo.z * 5.0));
            bool inWin = f.x > 0.22 && f.x < 0.78 && f.y > 0.24 && f.y < 0.76;
            if (inWin) {
              vec3 cool = mix(vColor.rgb / max(max(vColor.r, vColor.g), max(vColor.b, 0.001)), vec3(1.0), 0.55);
              if (h1 < vInfo.x) {
                vec3 col = mix(cool, uWatch, smoothstep(0.33, 0.50, vInfo.y));
                col = mix(col, uHigh, smoothstep(0.58, 0.80, vInfo.y));
                float inten = 1.15 + 0.6 * h2;
                if (h2 < vDmg.x) inten = 0.0;                                            // broken (dead) window
                else if (h2 < vDmg.x + vDmg.y) inten *= step(0.5, sin(uTime * (8.0 + h1 * 9.0) + h1 * 40.0)); // flickering
                totalEmissiveRadiance += col * inten;
              } else {
                totalEmissiveRadiance += cool * 0.06;                                    // unlit glass: keeps the window grid readable
              }
            }
          }
        }`);
  };
  return { material, uniforms };
}

export interface WindowGrid { colsX: number; colsZ: number; floors: number; pLit: number }

/** Window grid for a building: lit windows ≈ number of functions (pLit = functions / cells). */
export function windowGrid(w: number, h: number, d: number, functions: number): WindowGrid {
  if (functions <= 0) return { colsX: 1, colsZ: 1, floors: 1, pLit: 0 };
  let colsX = Math.max(1, Math.round(w / 1.6)), colsZ = Math.max(1, Math.round(d / 1.6)), floors = Math.max(1, Math.round(h / 1.35));
  for (let i = 0; i < 6 && 2 * (colsX + colsZ) * floors < functions; i++) { colsX = Math.ceil(colsX * 1.4); colsZ = Math.ceil(colsZ * 1.4); floors = Math.ceil(floors * 1.2); }
  const cells = 2 * (colsX + colsZ) * floors;
  return { colsX, colsZ, floors, pLit: Math.min(1, functions / cells) };
}
