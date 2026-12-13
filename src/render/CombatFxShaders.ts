/**
 * KRUNKEDBONK — Combat FX ShaderMaterials (Sprint 3A visual facelift)
 *
 * Restrained, readable stylized combat shaders (no additive white-out blobs):
 * - Fresnel hex-rune Energy Barrier (Citadel Overlord pylon shield)
 * - Faceted cel-lit Obsidian / Ice Crystal shards with emissive tips (instanced ground ruptures)
 * - Crisp instanced hazard ground Telegraph decals (thin bright rim + filling danger wash)
 * - Screen-consistent Pylon Tether beams (crisp core + soft falloff + flowing pulses)
 * - Rune Charge Ring ground discs (shrines / pylons / lamps / pressure plates) with angular fill sweep
 * - Soft crest Shock Ring + Light Pillar VFX (normal-blended, HDR crest kept under control)
 *
 * Every material includes the fog + colorspace chunks, supports instancing where it is used on an
 * InstancedMesh and animates off the shared `SHARED_TOON_UNIFORMS.uTime` clock.
 */

import * as THREE from 'three';
import { SHARED_TOON_UNIFORMS } from './toonShader';

const HEX_GLSL = /* glsl */ `
// Returns xy = local cell offset, z = distance to cell edge (0 at edge, ~0.5 center), w unused.
vec4 kbHexGrid(vec2 uv) {
  const vec2 r = vec2(1.0, 1.7320508);
  vec2 h = r * 0.5;
  vec2 a = mod(uv, r) - h;
  vec2 b = mod(uv - h, r) - h;
  vec2 gv = dot(a, a) < dot(b, b) ? a : b;
  vec2 q = abs(gv);
  float hd = max(dot(q, vec2(0.5, 0.8660254)), q.x);
  return vec4(gv, 0.5 - hd, 0.0);
}
float kbHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
`;

// ============================================================================
// 1. FRESNEL HEX-RUNE ENERGY BARRIER
// ============================================================================

/**
 * Sleek translucent energy barrier: near-transparent center, crisp glowing fresnel rim,
 * faint animated hexagon lattice with twinkling rune cells and a slow scan band.
 * `uHitFlash` follows the MK-Toon naming so `setMkToonHitFlash` flares the shield on hits.
 */
export function createEnergyBarrierMaterial(
  color: THREE.ColorRepresentation = 0xff5a1f,
  rimColor: THREE.ColorRepresentation = 0xffc23d,
  opacity = 1.0,
): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uColor: { value: new THREE.Color(color) },
      uRimColor: { value: new THREE.Color(rimColor) },
      uOpacity: { value: opacity },
      uHitFlash: { value: 0.0 },
      uTime: SHARED_TOON_UNIFORMS.uTime,
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      varying vec3 vObjPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vObjPos = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      uniform vec3 uColor;
      uniform vec3 uRimColor;
      uniform float uOpacity;
      uniform float uHitFlash;
      uniform float uTime;
      varying vec3 vObjPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      ${HEX_GLSL}
      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndv = abs(dot(N, V));
        float fres = pow(1.0 - ndv, 3.0);
        float rimCore = smoothstep(0.78, 0.98, 1.0 - ndv);

        vec3 d = normalize(vObjPos);
        float lon = atan(d.z, d.x);
        float lat = asin(clamp(d.y, -1.0, 1.0));
        const float CELLS = 22.0;
        vec2 huv = vec2(lon, lat) * (CELLS / 6.2831853);
        huv.x += uTime * 0.12;
        vec4 hx = kbHexGrid(huv);
        float edge = hx.z;
        float w = fwidth(edge) * 1.25 + 0.012;
        float line = 1.0 - smoothstep(0.0, w, edge);
        float poleFade = 1.0 - smoothstep(0.82, 0.97, abs(d.y));
        line *= poleFade;

        vec2 cellId = huv - hx.xy;
        float h = kbHash12(floor(cellId * 2.0 + 0.5));
        float cellPulse = smoothstep(0.9, 1.0, sin(uTime * 1.9 + h * 41.0)) * poleFade;

        float y01 = d.y * 0.5 + 0.5;
        float scanPos = fract(uTime * 0.2);
        float band = exp(-pow((y01 - scanPos) * 11.0, 2.0));
        float ripple = 0.5 + 0.5 * sin(dot(d, vec3(0.6, 0.8, 0.2)) * 18.0 - uTime * 3.2);

        float alpha = 0.018
          + fres * 0.5
          + rimCore * 0.28
          + line * (0.095 + fres * 0.45) * (0.75 + 0.25 * ripple)
          + band * (0.05 + line * 0.25)
          + cellPulse * 0.06
          + uHitFlash * (0.12 + fres * 0.3);
        if (!gl_FrontFacing) alpha *= 0.4;
        alpha = clamp(alpha * uOpacity, 0.0, 0.92);
        if (alpha < 0.004) discard;

        vec3 col = mix(uColor, uRimColor, clamp(fres * 1.4 + line * 0.35, 0.0, 1.0));
        col += uRimColor * (line * 0.45 + band * 0.25 + cellPulse * 0.35);
        col = mix(col, vec3(1.4, 0.87, 0.26), rimCore);
        col *= 1.0 + rimCore * 0.7 + uHitFlash * 0.6;
        gl_FragColor = vec4(col, alpha);
        #include <fog_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    fog: true,
  });
  mat.forceSinglePass = true;
  return mat;
}

// ============================================================================
// 2. FACETED CEL-LIT CRYSTAL / OBSIDIAN SHARDS (instanced ground ruptures)
// ============================================================================

/**
 * Faceted crystal shard material: crisp 2-band cel lighting off the shared sun, specular facet glints,
 * tinted fresnel and an emissive gradient that glows hottest at the shard tips (`uHeight` = geometry
 * height in local units). Body tint = vertex color * instanceColor.
 */
export function createCrystalShardMaterial(
  glowColor: THREE.ColorRepresentation = 0xff6a1f,
  glowIntensity = 1.4,
  height = 1.0,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uGlowColor: { value: new THREE.Color(glowColor) },
      uGlowIntensity: { value: glowIntensity },
      uHeight: { value: height },
      uSunDir: SHARED_TOON_UNIFORMS.uSunDir,
      uSunColor: SHARED_TOON_UNIFORMS.uSunColor,
      uAmbientColor: SHARED_TOON_UNIFORMS.uAmbientColor,
      uShadowTint: SHARED_TOON_UNIFORMS.uShadowTint,
      uTime: SHARED_TOON_UNIFORMS.uTime,
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      uniform float uHeight;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vTint;
      varying float vH;
      void main() {
        vec3 tint = vec3(1.0);
        #ifdef USE_COLOR
          tint *= color.rgb;
        #endif
        #ifdef USE_INSTANCING_COLOR
          tint *= instanceColor.rgb;
        #endif
        vTint = tint;
        vH = clamp(position.y / max(uHeight, 0.001), 0.0, 1.0);
        #ifdef USE_INSTANCING
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          mat3 nm = mat3(modelMatrix) * mat3(instanceMatrix);
        #else
          vec4 wp = modelMatrix * vec4(position, 1.0);
          mat3 nm = mat3(modelMatrix);
        #endif
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(nm * normal);
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      uniform vec3 uGlowColor;
      uniform float uGlowIntensity;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uAmbientColor;
      uniform vec3 uShadowTint;
      uniform float uTime;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vTint;
      varying float vH;
      void main() {
        vec3 N = normalize(vWorldNormal);
        if (!gl_FrontFacing) N = -N;
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);
        float ndl = dot(N, L);
        float cel = smoothstep(-0.05, 0.05, ndl) * 0.55 + smoothstep(0.5, 0.6, ndl) * 0.45;
        vec3 albedo = vTint;
        vec3 shadowCol = albedo * (uShadowTint * 0.85 + uAmbientColor * 0.3);
        vec3 litCol = albedo * mix(uAmbientColor, uSunColor, 0.75) * 1.12;
        vec3 col = mix(shadowCol, litCol, cel);
        vec3 H = normalize(L + V);
        col += uSunColor * smoothstep(0.94, 0.975, max(dot(N, H), 0.0)) * 0.55;
        float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
        col += uGlowColor * fres * 0.3;
        float tip = smoothstep(0.58, 1.0, vH);
        float base = 1.0 - smoothstep(0.0, 0.14, vH);
        float flicker = 0.85 + 0.15 * sin(uTime * 9.0 + vWorldPos.x * 1.7 + vWorldPos.z * 1.3);
        col += uGlowColor * (tip * 1.35 + base * 0.45) * uGlowIntensity * flicker;
        gl_FragColor = vec4(col, 1.0);
        #include <fog_fragment>
        #include <colorspace_fragment>
      }
    `,
    vertexColors: true,
    fog: true,
  });
}

// ============================================================================
// 3. INSTANCED HAZARD GROUND TELEGRAPH DECAL
// ============================================================================

/**
 * Crisp danger telegraph for enemy ground hazards. Expects a flat unit disc (XZ, radius 1) on an
 * InstancedMesh with instanceColor (danger tint) and an InstancedBufferAttribute `aParams`:
 * x = telegraph progress [0..1] (fill grows rim-ward and sharpens), y = post-eruption [0..1] (fade-out +
 * shock crest), z = seed, w = style (0 = rupture spikes w/ ground cracks, 1 = slam/blast shock).
 */
export function createHazardTelegraphMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uTime: SHARED_TOON_UNIFORMS.uTime,
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      attribute vec4 aParams;
      varying vec2 vLocal;
      varying vec4 vParams;
      varying vec3 vInstColor;
      void main() {
        vLocal = position.xz;
        vParams = aParams;
        vec3 ic = vec3(1.0, 0.3, 0.12);
        #ifdef USE_INSTANCING_COLOR
          ic = instanceColor.rgb;
        #endif
        vInstColor = ic;
        #ifdef USE_INSTANCING
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        #else
          vec4 wp = modelMatrix * vec4(position, 1.0);
        #endif
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      uniform float uTime;
      varying vec2 vLocal;
      varying vec4 vParams;
      varying vec3 vInstColor;
      void main() {
        float r = length(vLocal);
        if (r > 1.0) discard;
        float prog = clamp(vParams.x, 0.0, 1.0);
        float post = clamp(vParams.y, 0.0, 1.0);
        float seed = vParams.z;
        float style = vParams.w;
        float aa = fwidth(r) * 1.5 + 0.002;

        // Thin crisp outer rim (always on) + inner guide ring
        float rimW = 0.055;
        float rim = smoothstep(1.0, 1.0 - aa, r) * smoothstep(1.0 - rimW - aa, 1.0 - rimW, r);
        float guide = 1.0 - smoothstep(0.0, 0.012 + aa, abs(r - 0.9));

        // Rotating hazard ticks between rim & guide ring
        float ang = atan(vLocal.y, vLocal.x);
        float tickA = fract(ang * (16.0 / 6.2831853) + uTime * 0.35 * (style > 0.5 ? -1.0 : 1.0));
        float ticks = step(0.55, tickA) * step(0.91, r) * step(r, 0.95);

        // Fill grows from center to the rim as the eruption approaches
        float fillR = mix(0.12, 1.0, prog);
        float inFill = 1.0 - smoothstep(fillR - aa, fillR + aa, r);
        float front = (1.0 - smoothstep(0.0, 0.028 + aa, abs(r - fillR))) * step(prog, 0.995);
        float stripes = step(0.5, fract((vLocal.x - vLocal.y) * 3.2 + uTime * 1.2));

        // Radial ground cracks for rupture style
        float crackAng = ang * 7.0 + seed * 6.2831853;
        float crackJag = sin(r * 15.0 + seed * 11.0) * 0.18;
        float crack = (1.0 - smoothstep(0.0, 0.06 + aa * 3.0, abs(sin(crackAng + crackJag)))) * inFill * step(0.18, r) * (1.0 - style);

        float urgency = smoothstep(0.7, 1.0, prog);
        float blink = 0.5 + 0.5 * sin(uTime * 34.0);

        float alpha = rim * (0.78 + 0.22 * urgency)
          + guide * 0.22
          + ticks * 0.32
          + inFill * (0.14 + 0.26 * prog) * (0.78 + 0.22 * stripes)
          + front * (0.35 + 0.4 * prog)
          + crack * (0.25 + 0.45 * prog);
        alpha *= 1.0 + urgency * blink * 0.25;

        // Post-eruption: scorched fade + expanding shock crest (slams/blasts)
        float shockR = mix(0.2, 1.05, post);
        float shock = (1.0 - smoothstep(0.0, 0.06 + aa, abs(r - shockR))) * (1.0 - post) * style;
        alpha = mix(alpha, alpha * 0.35, smoothstep(0.0, 0.25, post)) * (1.0 - post * 0.85) + shock * 0.75;
        alpha = clamp(alpha, 0.0, 0.9);
        if (alpha < 0.01) discard;

        vec3 hot = vInstColor * 1.35 + vec3(0.12, 0.06, 0.0);
        vec3 deep = vInstColor * 0.55;
        vec3 col = mix(deep, hot, clamp(rim + front + ticks + shock + crack * 0.6 + urgency * 0.25, 0.0, 1.0));
        gl_FragColor = vec4(col, alpha);
        #include <fog_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    fog: true,
  });
}

// ============================================================================
// 4. SCREEN-CONSISTENT PYLON TETHER BEAM
// ============================================================================

/**
 * Tether beam for an open unit cylinder (radius 1, height 1, centered) oriented so +Y points from the
 * source to the target and scaled (any, length, any). The vertex shader rebuilds the radius in world
 * space as max(uRadius, distance * uMinAngular) so the beam stays readable at 30–60 m without ever
 * filling the screen up close. Flowing pulses travel source -> target.
 */
export function createTetherBeamMaterial(
  color: THREE.ColorRepresentation = 0xff2a55,
  opacity = 1.0,
  radius = 0.3,
  minAngular = 0.0028,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: opacity },
      uRadius: { value: radius },
      uMinAngular: { value: minAngular },
      uFlowSpeed: { value: 9.0 },
      uTime: SHARED_TOON_UNIFORMS.uTime,
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      uniform float uRadius;
      uniform float uMinAngular;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vRadialW;
      varying float vLen;
      varying float vCamDist;
      void main() {
        vUv = uv;
        vec4 axisW = modelMatrix * vec4(0.0, position.y, 0.0, 1.0);
        vec3 radial = vec3(position.x, 0.0, position.z);
        vec3 radialW = normalize(mat3(modelMatrix) * (length(radial) > 0.0001 ? radial : vec3(1.0, 0.0, 0.0)));
        float camDist = length(cameraPosition - axisW.xyz);
        float rad = max(uRadius, camDist * uMinAngular);
        vec4 wp = vec4(axisW.xyz + radialW * rad, 1.0);
        vWorldPos = wp.xyz;
        vRadialW = radialW;
        vLen = length(modelMatrix[1].xyz);
        vCamDist = camDist;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uFlowSpeed;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vRadialW;
      varying float vLen;
      varying float vCamDist;
      void main() {
        vec3 N = normalize(vRadialW);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndv = abs(dot(N, V));
        float core = smoothstep(0.86, 0.97, ndv);
        float glow = pow(ndv, 2.4);
        float along = vUv.y * vLen;
        float packets = smoothstep(0.81, 0.94, sin(along * 0.68 - uTime * uFlowSpeed));
        float shimmer = 0.85 + 0.15 * sin(along * 2.3 - uTime * 17.0);
        float endFade = smoothstep(0.0, 0.035, vUv.y) * (1.0 - smoothstep(0.965, 1.0, vUv.y));
        // Kept just under the HDR bloom threshold (~1.0): the post bloom otherwise smears a long beam
        // into a screen-wide haze. Readability comes from the crisp core + packets, not from bloom.
        vec3 hotCore = mix(uColor, vec3(1.0, 0.97, 0.9), 0.5) * 1.02;
        vec3 col = mix(uColor * (0.78 + packets * 0.22), hotCore, max(core, packets * 0.72));
        // Fade out when the beam sweeps right past the camera so it never fills the screen
        float nearFade = 0.12 + 0.88 * smoothstep(4.0, 22.0, vCamDist);
        float alpha = (glow * 0.4 * shimmer + core * 0.85 + packets * glow * 0.4) * endFade * nearFade * uOpacity;
        alpha = clamp(alpha, 0.0, 0.95);
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, alpha);
        #include <fog_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    fog: true,
  });
}

// ============================================================================
// 5. RUNE CHARGE RING (shrines / pylons / lamps / pressure plates)
// ============================================================================

/**
 * Flat unit-disc rune charge ring: crisp double rim, engraved glyph band that lights up clockwise with
 * `uProgress`, faint sigil + interior wash. `uActive` [0..1] adds a gentle breathing pulse (idle prompt).
 */
export function createChargeRingMaterial(
  color: THREE.ColorRepresentation = 0x4df5ff,
  fillColor: THREE.ColorRepresentation = 0xffe45e,
  opacity = 1.0,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uColor: { value: new THREE.Color(color) },
      uFillColor: { value: new THREE.Color(fillColor) },
      uOpacity: { value: opacity },
      uProgress: { value: 0.0 },
      uActive: { value: 1.0 },
      uTime: SHARED_TOON_UNIFORMS.uTime,
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      varying vec2 vLocal;
      void main() {
        vLocal = position.xz;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      uniform vec3 uColor;
      uniform vec3 uFillColor;
      uniform float uOpacity;
      uniform float uProgress;
      uniform float uActive;
      uniform float uTime;
      varying vec2 vLocal;
      ${HEX_GLSL}
      void main() {
        float r = length(vLocal);
        if (r > 1.0) discard;
        float aa = fwidth(r) * 1.5 + 0.002;
        float a01 = fract(atan(vLocal.x, vLocal.y) / 6.2831853 + 1.0);
        float prog = clamp(uProgress, 0.0, 1.0);
        float filled = step(a01, prog);

        float outer = smoothstep(1.0, 1.0 - aa, r) * smoothstep(0.955 - aa, 0.955, r);
        float inner = 1.0 - smoothstep(0.0, 0.01 + aa, abs(r - 0.8));

        // Engraved glyph band (24 rune cells between r=0.82..0.93)
        float bandMask = step(0.825, r) * step(r, 0.93);
        float cells = 24.0;
        float cell = floor(a01 * cells);
        float cu = fract(a01 * cells);
        float cv = (r - 0.825) / 0.105;
        float hA = kbHash12(vec2(cell, 3.0));
        float hB = kbHash12(vec2(cell, 7.0));
        float stem = step(0.38, cu) * step(cu, 0.62);
        float bar = step(abs(cv - (0.25 + 0.5 * hA)), 0.1) * step(0.18, cu) * step(cu, 0.82);
        float notch = step(abs(cv - 0.5), 0.34) * step(abs(cu - (0.2 + 0.6 * hB)), 0.08);
        float glyph = clamp(stem * step(0.15, cv) * step(cv, 0.85) * step(0.35, hB) + bar + notch, 0.0, 1.0) * bandMask;

        // Inscribed hexagram sigil + slow rotation
        float sAng = atan(vLocal.y, vLocal.x) - uTime * 0.25;
        float starR = 0.5 + 0.12 * cos(sAng * 6.0);
        float sigil = (1.0 - smoothstep(0.0, 0.012 + aa, abs(r - starR))) * 0.5;

        float sweepHead = (1.0 - smoothstep(0.0, 0.012, abs(a01 - prog))) * step(0.01, prog) * step(prog, 0.995) * step(r, 0.95);
        float wash = (1.0 - smoothstep(0.2, 0.8, r)) * 0.08 + filled * step(r, 0.8) * 0.12;
        float breathe = 0.85 + 0.15 * sin(uTime * 3.4) * uActive;

        vec3 base = uColor;
        vec3 fill = uFillColor;
        float alpha = outer * 0.9 * breathe
          + inner * 0.45
          + glyph * mix(0.22, 0.95, filled)
          + sigil * (0.35 + 0.5 * prog)
          + wash * (0.4 + prog)
          + sweepHead * 0.9;
        alpha = clamp(alpha * uOpacity, 0.0, 0.92);
        if (alpha < 0.01) discard;
        vec3 col = mix(base, fill, clamp(filled * (glyph + wash * 4.0) + sweepHead, 0.0, 1.0));
        col *= 1.0 + (outer * 0.35 + glyph * filled * 0.45 + sweepHead * 0.6);
        gl_FragColor = vec4(col, alpha);
        #include <fog_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    fog: true,
  });
}

// ============================================================================
// 6. SOFT-CREST SHOCK RING + LIGHT PILLAR (VfxPool, instanced, normal blending)
// ============================================================================

/** Instanced flat expanding shock ring: crisp crest + soft trailing wash, instanceColor carries tint*fade. */
export function createSoftShockRingMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uTime: SHARED_TOON_UNIFORMS.uTime,
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      varying vec2 vLocal;
      varying vec3 vInstColor;
      void main() {
        vLocal = position.xz;
        vec3 ic = vec3(1.0);
        #ifdef USE_INSTANCING_COLOR
          ic = instanceColor.rgb;
        #endif
        vInstColor = ic;
        #ifdef USE_INSTANCING
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        #else
          vec4 wp = modelMatrix * vec4(position, 1.0);
        #endif
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      uniform float uTime;
      varying vec2 vLocal;
      varying vec3 vInstColor;
      void main() {
        float r = length(vLocal);
        float aa = fwidth(r) * 1.5 + 0.002;
        float fade = clamp(max(vInstColor.r, max(vInstColor.g, vInstColor.b)), 0.0, 1.0);
        vec3 tint = vInstColor / max(fade, 0.001);
        float crest = smoothstep(1.0, 1.0 - aa, r) * smoothstep(0.86 - aa, 0.9, r);
        float wash = smoothstep(0.56, 0.9, r) * (1.0 - smoothstep(0.9, 1.0, r));
        float ang = atan(vLocal.y, vLocal.x);
        float notches = 0.75 + 0.25 * step(0.0, sin(ang * 14.0 + uTime * 6.0));
        float alpha = (crest * 0.9 + wash * 0.28 * notches) * fade;
        if (alpha < 0.01) discard;
        vec3 col = mix(tint * 0.85, tint * 1.3 + vec3(0.08), crest);
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.9));
        #include <fog_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    fog: true,
  });
}

/**
 * Instanced vertical light pillar (open cylinder, uv.y 0 bottom -> 1 top): crisp bright core line,
 * soft falloff, rising streaks and a top fade. instanceColor carries tint*fade (no white-out).
 */
export function createLightPillarMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uTime: SHARED_TOON_UNIFORMS.uTime,
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vInstColor;
      void main() {
        vUv = uv;
        vec3 ic = vec3(1.0);
        #ifdef USE_INSTANCING_COLOR
          ic = instanceColor.rgb;
        #endif
        vInstColor = ic;
        #ifdef USE_INSTANCING
          vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
          mat3 nm = mat3(modelMatrix) * mat3(instanceMatrix);
        #else
          vec4 wp = modelMatrix * vec4(position, 1.0);
          mat3 nm = mat3(modelMatrix);
        #endif
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(nm * normal);
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vInstColor;
      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndv = abs(dot(N, V));
        float fade = clamp(max(vInstColor.r, max(vInstColor.g, vInstColor.b)), 0.0, 1.0);
        vec3 tint = vInstColor / max(fade, 0.001);
        float core = smoothstep(0.8, 0.96, ndv);
        float glow = pow(ndv, 2.0);
        float streak = 0.75 + 0.25 * sin(vUv.y * 40.0 + vUv.x * 18.85 - uTime * 14.0);
        float vFade = smoothstep(0.0, 0.06, vUv.y) * (1.0 - smoothstep(0.35, 1.0, vUv.y));
        float alpha = (glow * 0.42 * streak + core * 0.6) * vFade * fade;
        if (alpha < 0.01) discard;
        vec3 col = mix(tint, mix(tint, vec3(1.0), 0.35) * 1.4, core);
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.9));
        #include <fog_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    fog: true,
  });
}
