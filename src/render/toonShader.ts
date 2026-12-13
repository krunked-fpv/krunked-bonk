/**
 * KRUNKEDBONK — Valheim / PS1 Crunchy Pixel-Art Low-Poly Cel, Terrain, Lighting,
 * Weapon Slash, Cyclone Vortex, Runic Decal & Painterly Cel-Cloud Sky Shaders
 *
 * Art Direction:
 * - Crisp hand-painted pixel-art texture fidelity (NearestFilter) driven by warm/cool cel lighting
 * - 4-slot real-time dynamic point lights (weapons, shrines, lamps, boss cores, impact flashes)
 * - Clean subtle Fresnel rim separation and sharp thin black inverted-hull outlines
 * - Cohesive earthy biome terrain: chunky Valheim pixel moss + organic dirt clearings (Forest),
 *   soft sunlit golden dunes (Desert), moody slate flagstones (Graveyard), stepped volcanic stone (FinalBoss)
 * - Stylized multi-layer cel-cloud Sky Dome with atmospheric horizon mountain silhouettes
 */

import * as THREE from 'three';

export interface MkToonLightingState {
  sunDirection: THREE.Vector3;
  sunColor: THREE.Color;
  ambientColor: THREE.Color;
  shadowTint: THREE.Color;
  highlightTint: THREE.Color;
  skyTint: THREE.Color;
  groundTint: THREE.Color;
}

export const MAX_DYNAMIC_POINT_LIGHTS = 4;

/**
 * Shared global shader uniforms referenced by all MK-Toon, Terrain, and Outline materials.
 * Updating these mutates every active material in O(1) with ZERO allocations.
 */
export const SHARED_TOON_UNIFORMS = {
  uSunDir: { value: new THREE.Vector3(0.45, 0.82, 0.35).normalize() },
  uSunColor: { value: new THREE.Color(1.0, 0.96, 0.84) },
  uAmbientColor: { value: new THREE.Color(0.75, 0.75, 0.75) },
  uShadowTint: { value: new THREE.Color(0.16, 0.22, 0.44) },
  uHighlightTint: { value: new THREE.Color(1.0, 0.96, 0.84) },
  uSkyTint: { value: new THREE.Color(0.24, 0.72, 0.88) },
  uGroundTint: { value: new THREE.Color(0.18, 0.38, 0.32) },
  uCelBands: { value: 3.0 },
  uTime: { value: 0.0 },
  uWindDir: { value: new THREE.Vector2(0.84, 0.54) },
  /** 4 real-time dynamic point lights: xyz = worldPos, w = range (0 = disabled) */
  uPointLightPos: {
    value: [
      new THREE.Vector4(0, 0, 0, 0),
      new THREE.Vector4(0, 0, 0, 0),
      new THREE.Vector4(0, 0, 0, 0),
      new THREE.Vector4(0, 0, 0, 0),
    ],
  },
  /** 4 real-time dynamic point light colors: rgb = linear color, w = intensity */
  uPointLightCol: {
    value: [
      new THREE.Vector4(1, 0.7, 0.3, 0),
      new THREE.Vector4(0.3, 0.85, 1, 0),
      new THREE.Vector4(1, 0.4, 0.2, 0),
      new THREE.Vector4(0.8, 0.4, 1, 0),
    ],
  },
};

export const SHARED_OUTLINE_UNIFORMS = {
  uGlobalThickness: { value: 1.0 },
  uOutlineEnabled: { value: 1.0 },
  uBiomeInkTint: { value: new THREE.Color(0x090814) },
  /** Drawing-buffer pixel size (1/w, 1/h) so inverted-hull ink lines stay screen-consistent. */
  uInvViewport: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
  /** Ink line pixel scale relative to a 720p reference buffer height. */
  uOutlinePxScale: { value: 1.0 },
};

/**
 * Shared real-time sun shadow-map uniforms. xyz = world-space center of the camera-following
 * shadow frustum, w = radius at which cast shadows fade out (avoids a hard frustum edge pop).
 */
export const SHARED_SHADOW_UNIFORMS = {
  uShadowFadeSphere: { value: new THREE.Vector4(0, 0, 0, 60) },
  /** 0..1 strength of real cast shadows (0 disables sampling cost-free on the GPU side). */
  uShadowStrength: { value: 1.0 },
};

/** Update the screen-consistent outline viewport (call on resize; zero allocations). */
export function setGlobalOutlineViewport(bufferWidth: number, bufferHeight: number): void {
  const w = Math.max(1, bufferWidth);
  const h = Math.max(1, bufferHeight);
  SHARED_OUTLINE_UNIFORMS.uInvViewport.value.set(1 / w, 1 / h);
  SHARED_OUTLINE_UNIFORMS.uOutlinePxScale.value = Math.max(0.6, Math.min(3.0, h / 720));
}

/** Update the camera-following shadow fade sphere (zero allocations). */
export function setGlobalShadowFade(x: number, y: number, z: number, radius: number, strength = 1): void {
  SHARED_SHADOW_UNIFORMS.uShadowFadeSphere.value.set(x, y, z, radius);
  SHARED_SHADOW_UNIFORMS.uShadowStrength.value = strength;
}

/**
 * Three.js light/shadow uniform block required by `lights: true` ShaderMaterials so the
 * renderer can feed directional shadow maps into our custom MK-Toon shaders.
 */
function createLightUniforms(): Record<string, THREE.IUniform> {
  return {
    ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights),
    uShadowFadeSphere: SHARED_SHADOW_UNIFORMS.uShadowFadeSphere,
    uShadowStrength: SHARED_SHADOW_UNIFORMS.uShadowStrength,
  };
}

/**
 * Update a single real-time dynamic point light slot [0..3] with ZERO allocations.
 */
export function setGlobalPointLight(
  index: number,
  x: number,
  y: number,
  z: number,
  range: number,
  r: number,
  g: number,
  b: number,
  intensity: number,
): void {
  if (index < 0 || index >= MAX_DYNAMIC_POINT_LIGHTS) return;
  SHARED_TOON_UNIFORMS.uPointLightPos.value[index]!.set(x, y, z, range);
  SHARED_TOON_UNIFORMS.uPointLightCol.value[index]!.set(r, g, b, intensity);
}

/**
 * Update global MK-Toon lighting uniforms in-place (zero allocations).
 */
export function setGlobalToonLighting(params: {
  sunDirX: number;
  sunDirY: number;
  sunDirZ: number;
  sunR: number;
  sunG: number;
  sunB: number;
  ambientR: number;
  ambientG: number;
  ambientB: number;
  shadowR: number;
  shadowG: number;
  shadowB: number;
  highlightR: number;
  highlightG: number;
  highlightB: number;
  skyR?: number;
  skyG?: number;
  skyB?: number;
  groundR?: number;
  groundG?: number;
  groundB?: number;
  inkR?: number;
  inkG?: number;
  inkB?: number;
}): void {
  SHARED_TOON_UNIFORMS.uSunDir.value
    .set(params.sunDirX, params.sunDirY, params.sunDirZ)
    .normalize();
  SHARED_TOON_UNIFORMS.uSunColor.value.setRGB(params.sunR, params.sunG, params.sunB);
  SHARED_TOON_UNIFORMS.uAmbientColor.value.setRGB(
    params.ambientR,
    params.ambientG,
    params.ambientB,
  );
  SHARED_TOON_UNIFORMS.uShadowTint.value.setRGB(params.shadowR, params.shadowG, params.shadowB);
  SHARED_TOON_UNIFORMS.uHighlightTint.value.setRGB(
    params.highlightR,
    params.highlightG,
    params.highlightB,
  );
  if (params.skyR !== undefined && params.skyG !== undefined && params.skyB !== undefined) {
    SHARED_TOON_UNIFORMS.uSkyTint.value.setRGB(params.skyR, params.skyG, params.skyB);
  }
  if (
    params.groundR !== undefined &&
    params.groundG !== undefined &&
    params.groundB !== undefined
  ) {
    SHARED_TOON_UNIFORMS.uGroundTint.value.setRGB(params.groundR, params.groundG, params.groundB);
  }
  if (params.inkR !== undefined && params.inkG !== undefined && params.inkB !== undefined) {
    SHARED_OUTLINE_UNIFORMS.uBiomeInkTint.value.setRGB(params.inkR, params.inkG, params.inkB);
  }
}

export function setGlobalToonSettings(params: {
  celBands: 2 | 3;
  outlineEnabled: boolean;
  outlineThickness: number;
}): void {
  SHARED_TOON_UNIFORMS.uCelBands.value = params.celBands;
  SHARED_OUTLINE_UNIFORMS.uOutlineEnabled.value = params.outlineEnabled ? 1.0 : 0.0;
  SHARED_OUTLINE_UNIFORMS.uGlobalThickness.value = Math.max(0.25, params.outlineThickness);
}

export function setGlobalToonTime(timeSec: number): void {
  SHARED_TOON_UNIFORMS.uTime.value = timeSec;
}

export interface MkToonMaterialOptions {
  color?: THREE.ColorRepresentation;
  map?: THREE.Texture | null;
  uvScale?: [number, number];
  vertexColors?: boolean;
  rimColor?: THREE.ColorRepresentation;
  rimStrength?: number;
  rimPower?: number;
  rimThreshold?: number;
  emissive?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  opacity?: number;
  transparent?: boolean;
  depthWrite?: boolean;
  side?: THREE.Side;
  blending?: THREE.Blending;
  /** Enables GPU vertex wind sway weighted by uv.y^2 (for instanced grass/foliage). */
  windStrength?: number;
  /** Optional flat shading via screen-space derivatives (crisp low-poly planes). */
  flatShading?: boolean;
  /** Texture detail influence [0..1] when blended with vertex/base color. Default 1.0. */
  mapStrength?: number;
  /** Specular/gloss highlight band boost [0..1] for metallic/ice/slime surfaces. */
  gloss?: number;
  /** Comic pen-and-ink shadow hatching intensity [0..1]. Default 0.38. */
  hatchStrength?: number;
  /** Instanced ground dressing: blades smoothly shrink into the turf toward this camera distance (0 = off). */
  grassFadeDistance?: number;
}

const POINT_LIGHTS_GLSL = /* glsl */ `
uniform vec4 uPointLightPos[4];
uniform vec4 uPointLightCol[4];

vec3 evalDynamicPointLights(vec3 worldPos, vec3 N, vec3 albedo) {
  vec3 accum = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    float range = uPointLightPos[i].w;
    if (range > 0.01) {
      vec3 toLight = uPointLightPos[i].xyz - worldPos;
      float dist = length(toLight);
      if (dist < range) {
        vec3 lDir = toLight / max(dist, 0.001);
        float atten = 1.0 - smoothstep(0.0, range, dist);
        atten *= atten;
        float ndl = max(dot(N, lDir) * 0.65 + 0.35, 0.0);
        // Subtle cel step on point-light pools for cohesive comic look
        float stepNdl = mix(ndl, smoothstep(0.22, 0.68, ndl), 0.45);
        accum += albedo * uPointLightCol[i].rgb * uPointLightCol[i].w * atten * stepNdl;
      }
    }
  }
  return accum;
}
`;

const INK_HATCH_GLSL = /* glsl */ `
// Crisp world-triplanar pen-and-ink diagonal cross-hatching in deep shadows (Hades / Mignola aesthetic)
float evalComicHatch(vec3 worldPos, vec3 N, float shadowDepth) {
  if (shadowDepth < 0.05) return 1.0;
  vec3 an = abs(N);
  vec2 p = an.y > 0.65
    ? worldPos.xz
    : (an.x > an.z ? worldPos.zy : worldPos.xy);
  float d1 = sin((p.x + p.y) * 28.0);
  float d2 = sin((p.x - p.y) * 28.0);
  float line1 = smoothstep(-0.72, -0.32, d1);
  float line2 = smoothstep(-0.82, -0.45, d2);
  float hatch = mix(1.0, line1, smoothstep(0.15, 0.65, shadowDepth) * 0.42);
  hatch *= mix(1.0, line2, smoothstep(0.62, 0.96, shadowDepth) * 0.28);
  return hatch;
}
`;

/**
 * Real directional sun shadow-map sampling for custom MK-Toon ShaderMaterials (requires `lights: true`
 * + the Three.js light uniform block). Shadows fade out smoothly at the edge of the camera-following
 * shadow frustum so there is never a hard pop line.
 */
const SUN_SHADOW_FRAG_GLSL = /* glsl */ `
#include <packing>
#include <shadowmap_pars_fragment>
uniform vec4 uShadowFadeSphere;
uniform float uShadowStrength;

float sampleSunShadow(vec3 worldPos) {
  float s = 1.0;
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
    if (uShadowStrength > 0.001) {
      DirectionalLightShadow dls = directionalLightShadows[ 0 ];
      s = getShadow( directionalShadowMap[ 0 ], dls.shadowMapSize, dls.shadowIntensity, dls.shadowBias, dls.shadowRadius, vDirectionalShadowCoord[ 0 ] );
      float edgeFade = smoothstep(uShadowFadeSphere.w * 0.72, uShadowFadeSphere.w, length(worldPos.xz - uShadowFadeSphere.xz));
      s = mix(s, 1.0, max(edgeFade, 1.0 - uShadowStrength));
    }
  #endif
  return s;
}
`;

/**
 * Shared punchy MK-Toon Gooch/Cel ramp: cool Gooch shadow -> crisp terminator band -> warm sunlit key.
 * `shadow` is the cast-shadow visibility [0..1]; cast shadows snap crisply into the shadow band.
 */
const MK_CEL_RAMP_GLSL = /* glsl */ `
float mkCelLightBand(float ndl, float bands) {
  float hl = ndl * 0.5 + 0.5;
  if (bands < 2.5) {
    return smoothstep(0.46, 0.52, hl);
  }
  return smoothstep(0.38, 0.44, hl) * 0.42 + smoothstep(0.58, 0.64, hl) * 0.58;
}

vec3 mkGoochCel(vec3 albedo, float band, vec3 sunColor, vec3 highlightTint, vec3 ambientColor, vec3 shadowTint) {
  // Cool Gooch shadow keeps form readable (never muddy black), warm key light pops the sunlit planes.
  vec3 coolShadow = albedo * (shadowTint * 1.22 + ambientColor * 0.34);
  vec3 warmLit = albedo * (sunColor * 1.04 + highlightTint * 0.06);
  // Slightly saturated terminator band (painterly subsurface warmth on the light/shadow edge)
  vec3 terminator = mix(coolShadow, warmLit, 0.56);
  float lum = dot(terminator, vec3(0.299, 0.587, 0.114));
  terminator = mix(vec3(lum), terminator, 1.14);
  if (band < 0.42) {
    return mix(coolShadow, terminator, band / 0.42);
  }
  return mix(terminator, warmLit, (band - 0.42) / 0.58);
}
`;

const MK_TOON_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
#include <shadowmap_pars_vertex>

uniform float uTime;
uniform vec2 uWindDir;
uniform float uWindStrength;
uniform vec2 uUvScale;
uniform float uGrassFadeDist;

varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec2 vUv;
varying vec3 vTintColor;
varying float vLocalY;

void main() {
  vUv = uv * uUvScale;
  vLocalY = position.y;

  vec3 tint = vec3(1.0);
  #ifdef USE_COLOR
    tint *= color.rgb;
  #endif
  #ifdef USE_INSTANCING_COLOR
    tint *= instanceColor.rgb;
  #endif
  vTintColor = tint;

  vec3 transformed = position;
  vec3 objectNormal = normal;

  #ifdef USE_INSTANCING
    mat4 instMat = instanceMatrix;
    vec4 worldPos4 = modelMatrix * instMat * vec4(transformed, 1.0);
    mat3 normalMat = mat3(modelMatrix) * mat3(instMat);
  #else
    vec4 worldPos4 = modelMatrix * vec4(transformed, 1.0);
    mat3 normalMat = mat3(modelMatrix);
  #endif

  if (uWindStrength > 0.0001) {
    float bend = clamp(uv.y, 0.0, 1.0);
    bend = bend * bend;
    float phase = uTime * 2.55 + worldPos4.x * 0.23 + worldPos4.z * 0.19;
    float gust = sin(uTime * 0.85 + worldPos4.x * 0.055 + worldPos4.z * 0.04) * 0.5 + 0.5;
    float wave = sin(phase) * 0.58 + sin(phase * 1.9 + 1.3) * 0.28 + gust * 0.34;
    float sway = wave * uWindStrength * bend;
    worldPos4.x += uWindDir.x * sway;
    worldPos4.z += uWindDir.y * sway;
    worldPos4.y -= abs(sway) * 0.18;
  }

  if (uGrassFadeDist > 0.0) {
    #ifdef USE_INSTANCING
      float originY = (modelMatrix * instMat * vec4(0.0, 0.0, 0.0, 1.0)).y;
    #else
      float originY = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).y;
    #endif
    float camD = length(worldPos4.xz - cameraPosition.xz);
    float keep = 1.0 - smoothstep(uGrassFadeDist * 0.68, uGrassFadeDist * 0.97, camD);
    worldPos4.y = originY + (worldPos4.y - originY) * keep;
  }

  vWorldPos = worldPos4.xyz;
  vWorldNormal = normalize(normalMat * objectNormal);

  vec4 mvPosition = viewMatrix * worldPos4;
  gl_Position = projectionMatrix * mvPosition;

  // Real sun shadow-map coordinates (Three.js shadow chunk integration)
  vec4 worldPosition = worldPos4;
  vec3 transformedNormal = normalize(mat3(viewMatrix) * vWorldNormal);
  #include <shadowmap_vertex>

  #include <fog_vertex>
}
`;

const MK_TOON_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <fog_pars_fragment>

uniform vec3 uBaseColor;
uniform sampler2D uMap;
uniform float uHasMap;
uniform float uMapStrength;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbientColor;
uniform vec3 uShadowTint;
uniform vec3 uHighlightTint;
uniform vec3 uSkyTint;
uniform vec3 uGroundTint;
uniform float uCelBands;
uniform vec3 uRimColor;
uniform float uRimStrength;
uniform float uRimPower;
uniform float uRimThreshold;
uniform vec3 uEmissive;
uniform float uEmissiveIntensity;
uniform float uHitFlash;
uniform float uOpacity;
uniform float uGloss;
uniform float uFlatShading;
uniform float uWindStrength;
uniform float uHatchStrength;

varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec2 vUv;
varying vec3 vTintColor;
varying float vLocalY;

${POINT_LIGHTS_GLSL}
${INK_HATCH_GLSL}
${SUN_SHADOW_FRAG_GLSL}
${MK_CEL_RAMP_GLSL}

void main() {
  vec3 N;
  if (uFlatShading > 0.5) {
    N = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
    if (!gl_FrontFacing) N = -N;
  } else {
    N = normalize(vWorldNormal);
    if (!gl_FrontFacing && uWindStrength < 0.0001) N = -N;
  }

  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);

  vec3 albedo = uBaseColor * vTintColor;
  if (uHasMap > 0.5) {
    vec4 texel = texture2D(uMap, vUv);
    if (texel.a < 0.1) discard;
    albedo *= mix(vec3(1.0), texel.rgb, uMapStrength);
  }

  // Punchy MK-Toon Gooch/Cel: 2-3 crisp bands, real cast shadows snap into the cool shadow band.
  float ndl = dot(N, L);
  // Grass/foliage cards use up-normals: soften so blades never flip to full shadow by facing.
  if (uWindStrength > 0.0001) ndl = max(ndl, 0.35);
  float sunVis = sampleSunShadow(vWorldPos);
  float groundAo = mix(0.86, 1.02, smoothstep(-0.05, 1.15, vLocalY));

  float cel = mkCelLightBand(ndl, uCelBands) * smoothstep(0.28, 0.62, sunVis);
  vec3 litColor = mkGoochCel(albedo, cel, uSunColor, uHighlightTint, uAmbientColor, uShadowTint);

  // Hatching kept optional (default 0.0) so crunchy PS1 pixel textures stay clean and legible
  if (uHatchStrength > 0.01 && uWindStrength < 0.001) {
    float shadowDepth = clamp(1.0 - cel * 1.85, 0.0, 1.0);
    float hatch = evalComicHatch(vWorldPos, N, shadowDepth);
    litColor *= mix(1.0, hatch, uHatchStrength);
  }

  litColor *= groundAo;

  // Hemisphere sky/ground bounce for grounded 3D readability
  float hemiFactor = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 hemiBounce = mix(uGroundTint, uSkyTint, hemiFactor) * albedo * 0.10;
  litColor += hemiBounce;

  // Real-time dynamic point lights (staves, fireballs, lamps, shrines, pylons!)
  litColor += evalDynamicPointLights(vWorldPos, N, albedo);

  // Crisp specular highlight band on armor, steel, sunglasses, ice & slime
  if (uGloss > 0.01) {
    vec3 H = normalize(L + V);
    float ndh = max(dot(N, H), 0.0);
    float specMain = smoothstep(0.94, 0.975, ndh) * uGloss;
    float specBroad = smoothstep(0.68, 0.74, ndh) * uGloss * 0.20;
    litColor += uHighlightTint * (specMain * 0.69 + specBroad) * mix(vec3(0.36), albedo, 0.45);
  }

  // Warm sunlit rim on the key side (crisp cel step), cool sky counter-rim on the shadow side.
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = pow(1.0 - ndv, uRimPower);
  float sunGate = smoothstep(-0.20, 0.48, ndl) * smoothstep(0.2, 0.6, sunVis);
  float keyRimStep = smoothstep(uRimThreshold, uRimThreshold + 0.06, fresnel * (0.20 + 0.80 * sunGate));
  vec3 keyRimTint = mix(uRimColor, uSunColor * vec3(1.08, 0.98, 0.84), 0.55);
  litColor += keyRimTint * keyRimStep * (uRimStrength * 0.70) * (0.35 + 0.65 * sunGate);

  // Cool Gooch counter-rim so the shadow side keeps a crisp readable silhouette
  float backRimStep = smoothstep(0.58, 0.68, fresnel * (1.0 - sunGate));
  litColor += (uSkyTint * 0.62 + vec3(0.04, 0.06, 0.12)) * backRimStep * (uRimStrength * 0.30);

  // HDR Emissive accents (values > 1.0 trigger subtle selective bloom on eyes/runes/lasers)
  litColor += uEmissive * uEmissiveIntensity;

  // Crisp arcade hit-flash override
  if (uHitFlash > 0.001) {
    litColor = mix(litColor, vec3(1.18, 1.06, 0.92), clamp(uHitFlash * 0.62, 0.0, 0.62));
  }

  gl_FragColor = vec4(litColor, uOpacity);

  #include <fog_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * Create a custom MK-Toon Hades Inked/Cel ShaderMaterial referencing global lighting uniforms.
 */
export function createMkToonMaterial(options: MkToonMaterialOptions = {}): THREE.ShaderMaterial {
  const baseColor = new THREE.Color(options.color ?? 0xffffff);
  const rimColor = new THREE.Color(options.rimColor ?? 0xe2f7ff);
  const emissive = new THREE.Color(options.emissive ?? 0x000000);
  const uvScale = options.uvScale ?? [1, 1];

  const uniforms: Record<string, THREE.IUniform> = {
    ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
    ...createLightUniforms(),
    uBaseColor: { value: baseColor },
    uMap: { value: options.map ?? null },
    uHasMap: { value: options.map ? 1.0 : 0.0 },
    uMapStrength: { value: options.mapStrength ?? 1.0 },
    uUvScale: { value: new THREE.Vector2(uvScale[0], uvScale[1]) },
    uSunDir: SHARED_TOON_UNIFORMS.uSunDir,
    uSunColor: SHARED_TOON_UNIFORMS.uSunColor,
    uAmbientColor: SHARED_TOON_UNIFORMS.uAmbientColor,
    uShadowTint: SHARED_TOON_UNIFORMS.uShadowTint,
    uHighlightTint: SHARED_TOON_UNIFORMS.uHighlightTint,
    uSkyTint: SHARED_TOON_UNIFORMS.uSkyTint,
    uGroundTint: SHARED_TOON_UNIFORMS.uGroundTint,
    uCelBands: SHARED_TOON_UNIFORMS.uCelBands,
    uTime: SHARED_TOON_UNIFORMS.uTime,
    uWindDir: SHARED_TOON_UNIFORMS.uWindDir,
    uPointLightPos: SHARED_TOON_UNIFORMS.uPointLightPos,
    uPointLightCol: SHARED_TOON_UNIFORMS.uPointLightCol,
    uWindStrength: { value: options.windStrength ?? 0.0 },
    uGrassFadeDist: { value: options.grassFadeDistance ?? 0.0 },
    uRimColor: { value: rimColor },
    uRimStrength: { value: options.rimStrength ?? 0.38 },
    uRimPower: { value: options.rimPower ?? 2.6 },
    uRimThreshold: { value: options.rimThreshold ?? 0.4 },
    uEmissive: { value: emissive },
    uEmissiveIntensity: { value: options.emissiveIntensity ?? 0.0 },
    uHitFlash: { value: 0.0 },
    uOpacity: { value: options.opacity ?? 1.0 },
    uGloss: { value: options.gloss ?? 0.0 },
    uFlatShading: { value: options.flatShading ? 1.0 : 0.0 },
    uHatchStrength: { value: options.hatchStrength ?? 0.0 },
  };

  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: MK_TOON_VERTEX_SHADER,
    fragmentShader: MK_TOON_FRAGMENT_SHADER,
    fog: true,
    lights: true,
    transparent: options.transparent ?? false,
    depthWrite: options.depthWrite ?? !(options.transparent ?? false),
    side: options.side ?? THREE.FrontSide,
    vertexColors: options.vertexColors ?? false,
    blending: options.blending ?? THREE.NormalBlending,
  });
}

// ============================================================================
// DEDICATED HADES PAINTERLY TRIPLANAR TERRAIN SHADER (ZERO TILING / ZERO JAGGIES)
// ============================================================================

export interface MkTerrainMaterialOptions {
  groundMap: THREE.Texture | null;
  cliffMap: THREE.Texture | null;
  rimColor?: THREE.ColorRepresentation;
  rimStrength?: number;
  biomeMode?: 0 | 1 | 2 | 3; // 0=Forest, 1=Desert, 2=Graveyard, 3=FinalBossMap
  arenaRadius?: number;
  /** World meters covered by one ground texture tile (crisp pixel texel density). */
  groundTileMeters?: number;
  /** World meters covered by one cliff texture tile. */
  cliffTileMeters?: number;
}

/** Average linear-ish RGB of a DataTexture (used to fade NearestFilter detail at distance, no shimmer). */
export function computeTextureAverage(tex: THREE.Texture | null, out = new THREE.Color(0.8, 0.8, 0.8)): THREE.Color {
  const img = tex?.image as { data?: ArrayLike<number>; width?: number; height?: number } | undefined;
  if (!img || !img.data || !img.width || !img.height) return out;
  const data = img.data;
  const n = img.width * img.height;
  let r = 0;
  let g = 0;
  let b = 0;
  for (let i = 0; i < n; i++) {
    r += data[i * 4]!;
    g += data[i * 4 + 1]!;
    b += data[i * 4 + 2]!;
  }
  // Textures are sRGB-tagged; approximate the GPU's sRGB->linear decode for the averaged texel.
  const toLin = (c: number) => Math.pow(c / (255 * n), 2.2);
  out.setRGB(toLin(r), toLin(g), toLin(b), THREE.LinearSRGBColorSpace);
  return out;
}

const MK_TERRAIN_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <fog_pars_vertex>
#include <shadowmap_pars_vertex>

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vTintColor;

void main() {
  #ifdef USE_COLOR
    vTintColor = color.rgb;
  #else
    vTintColor = vec3(1.0);
  #endif

  vec4 worldPos4 = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos4.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);

  vec4 mvPosition = viewMatrix * worldPos4;
  gl_Position = projectionMatrix * mvPosition;

  vec4 worldPosition = worldPos4;
  vec3 transformedNormal = normalize(mat3(viewMatrix) * vWorldNormal);
  #include <shadowmap_vertex>

  #include <fog_vertex>
}
`;

const MK_TERRAIN_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <fog_pars_fragment>

uniform vec3 uBaseColor;
uniform sampler2D uMap;
uniform float uHasMap;
uniform sampler2D uCliffMap;
uniform float uHasCliffMap;
uniform vec3 uMapAvg;
uniform vec3 uCliffAvg;
uniform vec2 uMapSize;
uniform vec2 uCliffSize;
uniform float uGroundTile;
uniform float uCliffTile;
uniform float uBiomeMode;
uniform float uArenaRadius;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbientColor;
uniform vec3 uShadowTint;
uniform vec3 uHighlightTint;
uniform vec3 uSkyTint;
uniform vec3 uGroundTint;
uniform float uCelBands;
uniform vec3 uRimColor;
uniform float uRimStrength;
uniform vec3 uEmissive;
uniform float uEmissiveIntensity;
uniform float uTime;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vTintColor;

${POINT_LIGHTS_GLSL}
${SUN_SHADOW_FRAG_GLSL}
${MK_CEL_RAMP_GLSL}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm2(vec2 p) {
  float v = 0.0;
  v += valueNoise(p) * 0.55;
  v += valueNoise(p * 2.13 + vec2(11.7, 5.3)) * 0.30;
  v += valueNoise(p * 4.41 - vec2(4.1, 8.9)) * 0.15;
  return v;
}

vec2 rot2(vec2 p, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}

// Crisp NearestFilter pixel texel up close, smoothly resolved to the texture's average color once a
// texel becomes smaller than ~1.5 screen pixels (kills distance shimmer/moire without mipmaps).
vec3 sampleCrisp(sampler2D tex, vec2 uv, vec2 texSize, vec3 avg) {
  vec3 t = texture2D(tex, uv).rgb;
  vec2 fw = fwidth(uv) * texSize;
  float footprint = max(fw.x, fw.y);
  return mix(t, avg, smoothstep(0.85, 2.4, footprint));
}

float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

void main() {
  vec3 flatN = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));
  if (!gl_FrontFacing) flatN = -flatN;
  vec3 smoothN = normalize(vWorldNormal);
  vec3 N = normalize(mix(smoothN, flatN, 0.30));

  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);
  vec2 wp = vWorldPos.xz;

  // ---- Anti-tiling world-space ground detail: two rotated scales picked by an organic noise mask ----
  vec3 groundTex = vec3(1.0);
  float avgL = 1.0;
  if (uHasMap > 0.5) {
    vec2 uvA = wp / uGroundTile;
    vec2 uvB = rot2(wp, 0.6435) / (uGroundTile * 1.37) + vec2(0.37, 0.61);
    vec3 gA = sampleCrisp(uMap, uvA, uMapSize, uMapAvg);
    vec3 gB = sampleCrisp(uMap, uvB, uMapSize, uMapAvg);
    float pick = smoothstep(0.47, 0.53, fbm2(wp * 0.055 + vec2(7.3, -2.9)));
    groundTex = mix(gA, gB, pick);
    avgL = max(luma(uMapAvg), 0.08);
  }
  // Normalize around the texture's average so the biome vertex palette keeps its exact value/hue identity
  vec3 groundDetail = groundTex / avgL;

  // ---- Triplanar-style cliff strata (dominant-axis projection, crisp pixel stone) ----
  vec3 absN = abs(N);
  vec2 cliffUv = absN.x > absN.z
    ? vec2(vWorldPos.z, vWorldPos.y) / uCliffTile
    : vec2(vWorldPos.x, vWorldPos.y) / uCliffTile;
  vec3 cliffDetail = groundDetail;
  if (uHasCliffMap > 0.5) {
    cliffDetail = sampleCrisp(uCliffMap, cliffUv, uCliffSize, uCliffAvg) / max(luma(uCliffAvg), 0.08);
  }

  // Slope mask: 0 = walkable floor, 1 = steep cliff/rock wall
  float slopeMask = smoothstep(0.30, 0.54, 1.0 - clamp(N.y, 0.0, 1.0));
  vec3 detail = mix(groundDetail, cliffDetail, slopeMask);

  // Organic macro value/hue patches so huge floors never read as a repeating carpet
  float macroA = fbm2(wp * 0.031);
  float macroB = fbm2(wp * 0.083 + vec2(17.3, 9.1));
  float macroShade = 0.88 + macroA * 0.22 + (macroB - 0.5) * 0.08;

  float texWeight = uBiomeMode > 0.5 && uBiomeMode < 1.5 ? 0.84 : uBiomeMode > 2.5 ? 0.80 : 0.88;
  vec3 albedo = uBaseColor * vTintColor * mix(vec3(1.0), detail, texWeight) * macroShade;
  vec3 extraEmissive = vec3(0.0);

  if (uBiomeMode > 2.5) {
    // FINAL BOSS CITADEL: carved obsidian slab rings with deep seams + gold inlay battle rings + molten rim
    float r = length(wp);
    float ang = atan(wp.y, wp.x);
    float ringW = 5.2;
    float ringIdx = floor(r / ringW);
    float segs = max(10.0, floor(6.2831853 * (ringIdx + 0.5) * ringW / 4.6));
    float angT = (ang / 6.2831853 + 0.5) * segs + hash21(vec2(ringIdx, 3.1)) * 7.0;
    float radialSeam = abs(fract(r / ringW) - 0.5);
    float angularSeam = abs(fract(angT) - 0.5);
    float seamW = 0.018 + 0.006 * step(r, 8.0);
    float seam = max(1.0 - smoothstep(0.5 - seamW * 2.2, 0.5 - seamW, 0.5 - radialSeam),
                     (1.0 - smoothstep(0.5 - seamW * 2.6, 0.5 - seamW * 1.2, 0.5 - angularSeam)) * step(4.0, r));
    float slabId = hash21(vec2(ringIdx, floor(angT)));
    // Bevelled slab edges catch the light on one side, darken on the other (carved relief read)
    float bevel = smoothstep(0.38, 0.48, fract(r / ringW)) * (1.0 - smoothstep(0.48, 0.5, fract(r / ringW)));
    albedo *= (0.82 + slabId * 0.30) * (1.0 + bevel * 0.10);
    albedo *= 1.0 - clamp(seam, 0.0, 1.0) * 0.62 * (1.0 - slopeMask);

    // Central rune sigil + gold inlay battle rings (crisp metallic bands)
    float d1 = abs(r - 22.0);
    float d2 = abs(r - 48.0);
    float d3 = abs(r - (uArenaRadius - 3.6));
    float ringDist = min(d1, min(d2, d3));
    float goldBand = 1.0 - smoothstep(0.22, 0.30, ringDist);
    float goldInner = 1.0 - smoothstep(0.05, 0.09, ringDist);
    float sigilR = abs(r - 7.0);
    float sigil = (1.0 - smoothstep(0.10, 0.16, sigilR)) +
      (1.0 - smoothstep(0.06, 0.10, abs(r - 5.6 - 0.5 * cos(ang * 7.0)))) * step(r, 7.2);
    // Eleven lozenge seals, cut into the inner edge of the arena rings.
    float sealR = r < 33.0 ? 19.8 : 45.8;
    vec2 seal = vec2((fract(ang * (11.0 / 6.2831853) + 0.5) - 0.5) * sealR * (6.2831853 / 11.0), r - sealR);
    float stamp = abs(length(seal) - 1.54);
    float rune = abs(abs(seal.x) + abs(seal.y) * 0.64 - 0.69);
    sigil += 1.0 - smoothstep(0.055, 0.12, min(stamp, min(rune, max(abs(seal.x), abs(seal.y) - 1.36))));
    vec3 gold = vec3(0.98, 0.66, 0.22);
    albedo = mix(albedo, gold * (0.85 + 0.15 * slabId), clamp(goldBand + sigil * 0.85, 0.0, 1.0) * (1.0 - slopeMask));
    albedo = mix(albedo, gold * 1.25, goldInner * 0.6);
    extraEmissive += vec3(1.0, 0.42, 0.10) * sigil * 0.16;

    // Glowing molten fissures strictly hugging the outer abyss edge
    float chasmMask = smoothstep(uArenaRadius - 2.4, uArenaRadius + 0.6, r);
    float crackNoise = fbm2(wp * 0.24 + vec2(uTime * 0.05, -uTime * 0.04));
    float magmaVeins = smoothstep(0.46, 0.70, crackNoise) * chasmMask;
    extraEmissive += vec3(1.30, 0.28, 0.06) * (chasmMask * 0.24 + magmaVeins * 0.72);
  } else if (uBiomeMode > 0.5 && uBiomeMode < 1.5) {
    // DESERT: warm wind-carved dunes with crisp ripple bands that follow the dune flow
    float warp = fbm2(wp * 0.048) * 5.2;
    float duneFlow = sin((vWorldPos.x * 0.17 + vWorldPos.z * 0.11) + warp) * 0.5 + 0.5;
    // Resolve the short ripples only while the camera covers enough pixels per crest.
    float phase = dot(wp, vec2(2.4, 4.6)) + warp * 5.4 + duneFlow * 2.0 + macroB * 7.0;
    float rippleFade = 1.0 - smoothstep(0.5, 2.1, fwidth(phase));
    float crest = smoothstep(0.68, 0.82, sin(phase));
    float trough = smoothstep(0.36, 0.55, sin(phase - 0.96));
    float wind = dot(N.xz, normalize(L.xz));
    float lee = 1.0 - smoothstep(-0.17, -0.045, wind + (duneFlow - 0.5) * 0.12);
    float lip = smoothstep(0.05, 0.21, wind);
    albedo *= mix(vec3(1.0), vec3(0.72, 0.39, 0.54), lee);
    albedo += vec3(0.032, 0.012, 0.066) * lee;
    albedo *= (0.84 + 0.21 * duneFlow + 0.19 * lip) * (1.0 + rippleFade * (0.11 * crest - 0.18 * trough));
  } else if (uBiomeMode > 1.5 && uBiomeMode < 2.5) {
    // GRAVEYARD: haunted cobblestone avenues with mossy grave-earth between the plots
    vec2 cell = abs(fract((wp + 10.0) / 20.0) - 0.5) * 20.0;
    float laneD = min(cell.x, cell.y);
    float isAvenue = (1.0 - smoothstep(2.15, 2.45, laneD)) * (1.0 - slopeMask);
    float curbEdge = (1.0 - smoothstep(0.10, 0.26, abs(laneD - 2.32))) * (1.0 - slopeMask);
    vec3 cobble = vec3(1.0);
    if (uHasCliffMap > 0.5) {
      cobble = sampleCrisp(uCliffMap, wp / 3.2, uCliffSize, uCliffAvg) / max(luma(uCliffAvg), 0.08);
    }
    float laneWear = 0.86 + 0.24 * fbm2(wp * 0.21);
    vec3 cobbleCol = vec3(0.049, 0.055, 0.079) * cobble * laneWear;
    float wet = smoothstep(1.24, 1.7, luma(cobble)) * smoothstep(0.38, 0.58, macroB);
    extraEmissive += vec3(0.018, 0.032, 0.048) * wet * isAvenue * pow(1.0 - abs(dot(N,V)), 2.0);
    albedo = mix(albedo, cobbleCol, isAvenue * 0.92);
    albedo *= (1.0 - curbEdge * 0.42);
  } else {
    // FOREST: emerald turf with organic loam clearings and mossy creases at cliff lips
    float dirtNoise = fbm2(wp * 0.068 + vec2(3.4, -2.1));
    float fleck = (luma(detail) - 1.0) * 0.23;
    float meadow = smoothstep(0.36, 0.61, macroB * 0.73 + macroA * 0.27 + fleck);
    vec3 turf = mix(vec3(0.46, 0.68, 1.16), vec3(1.63, 1.22, 0.76), meadow);
    albedo *= mix(turf, vec3(1.0), slopeMask);

    // Braided worn tracks, broken up with moss islands and chipped texel edges.
    float path = abs(wp.x + sin(wp.y * 0.18) * 2.2 + (macroB - 0.5) * 5.0);
    float wear = 1.0 - smoothstep(0.52, 1.75, path + fleck * 3.0);
    float yard = 1.0 - smoothstep(1.8, 4.9, length(wp) + (dirtNoise - 0.5) * 4.2);
    float dirt = max(max(0.86 * yard, wear * (0.51 + macroA)), smoothstep(0.59, 0.74, dirtNoise + fleck));
    vec3 loam = vec3(0.235, 0.128, 0.059) * (0.56 + 0.52 * luma(detail));
    albedo = mix(albedo, loam, smoothstep(0.15, 1.0, dirt) * (1.0 - slopeMask) * 0.85);
    float crease = smoothstep(0.08, 0.27, 1.0 - N.y);
    float moss = smoothstep(0.38, 0.64, macroB + fleck + 0.11 * sin(vWorldPos.y * 3.0));
    albedo *= mix(vec3(1.0), mix(vec3(0.72, 0.78, 0.91), vec3(0.36, 0.64, 0.38), moss), crease);
  }

  // ---- Punchy cel/Gooch terrain lighting with real cast shadows ----
  float ndl = dot(N, L);
  float sunVis = sampleSunShadow(vWorldPos);
  float cel = mkCelLightBand(ndl, uCelBands) * smoothstep(0.28, 0.62, sunVis);
  vec3 litColor = mkGoochCel(albedo, cel, uSunColor, uHighlightTint, uAmbientColor, uShadowTint);

  float hemiFactor = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
  litColor += mix(uGroundTint, uSkyTint, hemiFactor) * albedo * 0.10;

  litColor += evalDynamicPointLights(vWorldPos, N, albedo);

  // Keep the key shadow legible against light meadow and sand.
  litColor *= mix(vec3(0.65, 0.78, 0.93), vec3(1.0), smoothstep(0.34, 0.78, sunVis));

  // Hillcrest ridge sheen (weighted off flat ground)
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = pow(1.0 - ndv, 4.0);
  float ridgeGate = mix(0.08, 0.85, slopeMask);
  float rimStep = smoothstep(0.54, 0.66, fresnel * (smoothstep(-0.2, 0.5, ndl) * 0.7 + 0.3)) * ridgeGate;
  litColor += uRimColor * rimStep * (uRimStrength * 0.65);

  litColor += uEmissive * uEmissiveIntensity + extraEmissive;

  gl_FragColor = vec4(litColor, 1.0);

  #include <fog_fragment>
  #include <colorspace_fragment>
}
`;

function textureSize(tex: THREE.Texture | null): THREE.Vector2 {
  const img = tex?.image as { width?: number; height?: number } | undefined;
  return new THREE.Vector2(img?.width || 64, img?.height || 64);
}

/** Refresh terrain texture uniforms (texture, size, average) after a custom pack swap. */
export function setMkTerrainTextures(
  mat: THREE.ShaderMaterial,
  groundMap: THREE.Texture | null,
  cliffMap: THREE.Texture | null,
): void {
  const u = mat.uniforms;
  if (u.uMap) u.uMap.value = groundMap;
  if (u.uHasMap) u.uHasMap.value = groundMap ? 1.0 : 0.0;
  if (u.uCliffMap) u.uCliffMap.value = cliffMap;
  if (u.uHasCliffMap) u.uHasCliffMap.value = cliffMap ? 1.0 : 0.0;
  if (u.uMapAvg) computeTextureAverage(groundMap, u.uMapAvg.value as THREE.Color);
  if (u.uCliffAvg) computeTextureAverage(cliffMap, u.uCliffAvg.value as THREE.Color);
  if (u.uMapSize) (u.uMapSize.value as THREE.Vector2).copy(textureSize(groundMap));
  if (u.uCliffSize) (u.uCliffSize.value as THREE.Vector2).copy(textureSize(cliffMap));
}

export function createMkTerrainMaterial(options: MkTerrainMaterialOptions): THREE.ShaderMaterial {
  const rimColor = new THREE.Color(options.rimColor ?? 0xb8f2ff);
  const uniforms: Record<string, THREE.IUniform> = {
    ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
    ...createLightUniforms(),
    uBaseColor: { value: new THREE.Color(0xffffff) },
    uMap: { value: options.groundMap ?? null },
    uHasMap: { value: options.groundMap ? 1.0 : 0.0 },
    uCliffMap: { value: options.cliffMap ?? null },
    uHasCliffMap: { value: options.cliffMap ? 1.0 : 0.0 },
    uMapAvg: { value: computeTextureAverage(options.groundMap) },
    uCliffAvg: { value: computeTextureAverage(options.cliffMap) },
    uMapSize: { value: textureSize(options.groundMap) },
    uCliffSize: { value: textureSize(options.cliffMap) },
    uGroundTile: { value: options.groundTileMeters ?? 6.0 },
    uCliffTile: { value: options.cliffTileMeters ?? 6.5 },
    uBiomeMode: { value: options.biomeMode ?? 0 },
    uArenaRadius: { value: options.arenaRadius ?? 110 },
    uSunDir: SHARED_TOON_UNIFORMS.uSunDir,
    uSunColor: SHARED_TOON_UNIFORMS.uSunColor,
    uAmbientColor: SHARED_TOON_UNIFORMS.uAmbientColor,
    uShadowTint: SHARED_TOON_UNIFORMS.uShadowTint,
    uHighlightTint: SHARED_TOON_UNIFORMS.uHighlightTint,
    uSkyTint: SHARED_TOON_UNIFORMS.uSkyTint,
    uGroundTint: SHARED_TOON_UNIFORMS.uGroundTint,
    uCelBands: SHARED_TOON_UNIFORMS.uCelBands,
    uTime: SHARED_TOON_UNIFORMS.uTime,
    uPointLightPos: SHARED_TOON_UNIFORMS.uPointLightPos,
    uPointLightCol: SHARED_TOON_UNIFORMS.uPointLightCol,
    uRimColor: { value: rimColor },
    uRimStrength: { value: options.rimStrength ?? 0.16 },
    uEmissive: { value: new THREE.Color(0x000000) },
    uEmissiveIntensity: { value: 0.0 },
  };

  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: MK_TERRAIN_VERTEX_SHADER,
    fragmentShader: MK_TERRAIN_FRAGMENT_SHADER,
    fog: true,
    lights: true,
    vertexColors: true,
  });
}

// ============================================================================
// HADES CALLIGRAPHIC ENERGY BEAM, SHOCKWAVE, SLASH ARC, RUNE & CYCLONE SHADERS
// ============================================================================

export function createEnergyBeamMaterial(
  color: THREE.ColorRepresentation = 0x5cf7ff,
  opacity = 0.72,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: opacity },
      uTime: SHARED_TOON_UNIFORMS.uTime,
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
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
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      varying vec3 vInstColor;
      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float core = pow(abs(dot(N, V)), 1.45);
        float vFade = smoothstep(0.0, 0.12, vUv.y) * (1.0 - smoothstep(0.45, 1.0, vUv.y));
        float helix = 0.78 + 0.22 * sin(vUv.y * 28.0 + vUv.x * 12.566 - uTime * 13.0);
        vec3 baseCol = uColor * vInstColor;
        // HDR hot center drives lush bloom!
        vec3 col = mix(baseCol * 1.25, vec3(1.85, 1.82, 1.65), pow(core, 2.2) * 0.65) * helix;
        float alpha = core * vFade * uOpacity;
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, alpha);
        #include <fog_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    fog: true,
  });
}

export function createShockwaveRingMaterial(
  color: THREE.ColorRepresentation = 0xffd84d,
  opacity = 0.9,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: opacity },
      uTime: SHARED_TOON_UNIFORMS.uTime,
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      varying vec2 vLocalXZ;
      varying vec3 vInstColor;
      void main() {
        vLocalXZ = position.xz;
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
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uTime;
      varying vec2 vLocalXZ;
      varying vec3 vInstColor;
      void main() {
        float r = length(vLocalXZ);
        float ang = atan(vLocalXZ.y, vLocalXZ.x);
        // Calligraphic starburst shockwave crest with radiant notched rune rays!
        float rays = 0.82 + 0.18 * sin(ang * 12.0 + uTime * 9.0);
        float outerEdge = 1.0 - smoothstep(0.92, 1.0, r);
        float innerTail = smoothstep(0.56, 0.92, r);
        float crest = smoothstep(0.84, 0.94, r) * outerEdge;
        float innerRune = (1.0 - smoothstep(0.015, 0.045, abs(r - 0.74))) * (0.45 + 0.55 * step(0.0, sin(ang * 16.0)));
        vec3 baseCol = uColor * vInstColor * 1.25;
        vec3 col = mix(baseCol, vec3(1.9, 1.82, 1.5), crest * 0.65) * rays;
        float alpha = clamp((innerTail * outerEdge + innerRune * 0.55) * uOpacity, 0.0, 1.0);
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, alpha);
        #include <fog_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    fog: true,
  });
}

/**
 * Hades-style calligraphic tapered weapon slash arc shader:
 * razor-sharp glowing blade crest, vibrant saturated smear body, dry-brush streaks & dark ink border.
 */
export function createSlashArcMaterial(
  color: THREE.ColorRepresentation = 0xff5a36,
  opacity = 0.95,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: opacity },
      uTime: SHARED_TOON_UNIFORMS.uTime,
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      varying vec2 vUv;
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
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vInstColor;
      void main() {
        // vUv.x runs along arc [0..1], vUv.y runs inner [0] -> outer leading edge [1]
        float arcTaper = sin(clamp(vUv.x, 0.0, 1.0) * 3.14159265);
        float tipSharp = pow(max(arcTaper, 0.0), 0.55);
        float dryBrush = 0.65 + 0.35 * sin(vUv.x * 26.0 + vUv.y * 8.0);
        float brush = vUv.y * (0.72 + dryBrush * 0.28) - (1.0 - tipSharp) * 0.48;
        float innerCut = smoothstep(0.12, 0.21, brush);
        float outerCut = 1.0 - smoothstep(0.91, 1.0, vUv.y);
        float alpha = innerCut * outerCut * tipSharp * uOpacity;
        if (alpha < 0.02) discard;

        // Crisp dark ink back-trail rim + incandescent white-hot leading blade crest!
        float hotEdge = smoothstep(0.76, 0.93, vUv.y) * outerCut;
        vec3 baseCol = uColor * vInstColor * 1.45;
        vec3 col = mix(baseCol, vec3(2.1, 2.0, 1.75), hotEdge * 0.88);
        col = mix(vec3(0.016,0.009,0.032), col, smoothstep(0.26,0.31,brush));
        alpha *= min(1.0, max(max(vInstColor.r, vInstColor.g), vInstColor.b) * 2.0);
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

/**
 * Engraved Runic Magic Circle ground decal shader for Auras, Shrines, Pylons & Lamps
 * (replaces generic flat translucent circles with ornate glowing rotating sigils!).
 */
export function createRuneDiscMaterial(
  color: THREE.ColorRepresentation = 0xffd84d,
  opacity = 0.82,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uBaseColor: { value: new THREE.Color(color) },
      uEmissive: { value: new THREE.Color(color) },
      uOpacity: { value: opacity },
      uFillProgress: { value: 1.0 },
      uTime: SHARED_TOON_UNIFORMS.uTime,
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      varying vec2 vLocalXZ;
      void main() {
        vLocalXZ = position.xz;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      uniform vec3 uBaseColor;
      uniform vec3 uEmissive;
      uniform float uOpacity;
      uniform float uFillProgress;
      uniform float uTime;
      varying vec2 vLocalXZ;
      void main() {
        float r = length(vLocalXZ);
        if (r > 1.0) discard;
        float ang = atan(vLocalXZ.y, vLocalXZ.x);

        // Double engraved outer ring + rotating geometric rune ticks + inner sacred polygon
        float outerRing = (1.0 - smoothstep(0.025, 0.055, abs(r - 0.94))) * 1.15;
        float innerRing = (1.0 - smoothstep(0.014, 0.032, abs(r - 0.80))) * 0.75;
        float rotAng = ang + uTime * 0.75;
        float ticks = step(0.25, sin(rotAng * 18.0)) * smoothstep(0.80, 0.84, r) * (1.0 - smoothstep(0.90, 0.94, r));

        // Subtle inscribed hexagonal star
        float starR = 0.56 + 0.14 * cos((ang - uTime * 0.45) * 6.0);
        float starLine = (1.0 - smoothstep(0.015, 0.035, abs(r - starR))) * 0.58;

        // Soft pulsing interior energy wash weighted by fillProgress
        float interior = (1.0 - smoothstep(0.0, 0.94, r)) * 0.22 * uFillProgress;
        float fillRing = (1.0 - smoothstep(0.015, 0.04, abs(r - max(0.05, uFillProgress * 0.92)))) * step(0.02, uFillProgress) * step(uFillProgress, 0.99);

        float pattern = clamp(outerRing + innerRing + ticks * 0.65 + starLine + interior + fillRing, 0.0, 1.35);
        vec3 col = mix(uBaseColor, uEmissive * 1.55, 0.55);
        col = mix(col, vec3(1.8, 1.75, 1.55), clamp(outerRing * 0.45 + fillRing * 0.6, 0.0, 0.75));
        float alpha = clamp(pattern * uOpacity, 0.0, 0.95);
        if (alpha < 0.015) discard;

        gl_FragColor = vec4(col, alpha);
        #include <fog_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    fog: true,
  });
}

/**
 * Swirling translucent wind-carved cyclone shader for Desert Tornadoes & Tornado weapon funnels
 * (replaces opaque beige traffic cones!).
 */
export function createTornadoVortexMaterial(
  color: THREE.ColorRepresentation = 0xe8b86d,
  accent: THREE.ColorRepresentation = 0xfff0c2,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uColor: { value: new THREE.Color(color) },
      uAccent: { value: new THREE.Color(accent) },
      uTime: SHARED_TOON_UNIFORMS.uTime,
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec3 p = position;
        // Organic whipping twist along funnel height
        float sway = uv.y * uv.y;
        p.x += sin(uTime * 2.8 + uv.y * 4.5) * 0.85 * sway;
        p.z += cos(uTime * 2.4 + uv.y * 4.0) * 0.85 * sway;
        vec4 wp = modelMatrix * vec4(p, 1.0);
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
      uniform vec3 uAccent;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float edge = pow(1.0 - abs(dot(N, V)), 0.75);
        float spiralA = sin(vUv.x * 18.8495 - vUv.y * 16.0 - uTime * 9.5);
        float spiralB = sin(vUv.x * 31.4159 - vUv.y * 26.0 - uTime * 14.0 + 1.4);
        float bands = spiralA * 0.72 + spiralB * 0.28;
        float ribbon = smoothstep(0.18, 0.26, bands);
        float ink = max(smoothstep(0.77, 0.9, edge), 1.0 - smoothstep(0.035, 0.105, abs(bands - 0.08)));
        float vFade = smoothstep(0.0, 0.055, vUv.y) * (1.0 - smoothstep(0.81, 1.0, vUv.y));
        float alpha = (0.62 + ribbon * 0.19 + ink * 0.19) * vFade;
        if (alpha < 0.03) discard;
        vec3 col = mix(uColor * vec3(0.32, 0.21, 0.41), uAccent, ribbon * 0.76);
        gl_FragColor = vec4(mix(col, vec3(0.096, 0.034, 0.06), ink), alpha);
        #include <fog_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
  });
}

/**
 * Generates a rich soft radial-gradient ground contact shadow texture (zero external files).
 */
let cachedSoftShadowTex: THREE.DataTexture | null = null;
export function getSoftContactShadowTexture(): THREE.DataTexture {
  if (cachedSoftShadowTex) return cachedSoftShadowTex;
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const r = Math.hypot(dx, dy);
      const t = Math.max(0, 1 - r);
      const alpha = Math.pow(t, 1.55) * 0.78 + (r < 0.55 ? 0.22 * (1 - r / 0.55) : 0);
      const idx = (y * size + x) * 4;
      data[idx] = 8;
      data[idx + 1] = 8;
      data[idx + 2] = 20;
      data[idx + 3] = Math.min(255, Math.round(alpha * 255));
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  cachedSoftShadowTex = tex;
  return tex;
}

/**
 * Helper to update texture on an MK-Toon material cleanly without reallocation.
 */
export function setMkToonTexture(mat: THREE.ShaderMaterial, tex: THREE.Texture | null): void {
  const uMap = mat.uniforms.uMap;
  const uHasMap = mat.uniforms.uHasMap;
  if (uMap) uMap.value = tex;
  if (uHasMap) uHasMap.value = tex ? 1.0 : 0.0;
}

/**
 * Helper to set hit-flash intensity [0..1] on an MK-Toon material.
 */
export function setMkToonHitFlash(mat: THREE.ShaderMaterial, amount: number): void {
  const u = mat.uniforms.uHitFlash;
  if (u) u.value = amount;
}

// ============================================================================
// BACKSIDE INVERTED-HULL BIOME-HARMONIZED INK OUTLINE SHADER
// ============================================================================

const OUTLINE_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <fog_pars_vertex>

uniform float uThickness;
uniform float uGlobalThickness;
uniform float uOutlineEnabled;
uniform vec2 uInvViewport;
uniform float uOutlinePxScale;

void main() {
  #ifdef USE_INSTANCING
    mat4 worldMat = modelMatrix * instanceMatrix;
    mat3 normalMat = mat3(modelMatrix) * mat3(instanceMatrix);
  #else
    mat4 worldMat = modelMatrix;
    mat3 normalMat = mat3(modelMatrix);
  #endif

  vec4 worldPos = worldMat * vec4(position, 1.0);
  vec3 worldNormal = normalize(normalMat * normal);

  vec4 mvPosition = viewMatrix * worldPos;
  float viewDepth = max(-mvPosition.z, 0.05);

  // Screen-consistent ink weight: thickness param (authored ~0.03-0.09) maps to ~1.6-4.5 px at 720p,
  // tapering gently past 40 m and fading out entirely in deep fog. Close-up props never become slabs.
  float px = clamp(uThickness / 0.048, 0.55, 2.2) * 2.15 * uOutlinePxScale * uGlobalThickness;
  px *= mix(1.0, 0.55, smoothstep(40.0, 110.0, viewDepth));
  px *= 1.0 - smoothstep(110.0, 160.0, viewDepth);
  // Very near the lens, don't let hull extrusion exceed a small world-space cap (avoids ballooning).
  float worldCap = uThickness * 2.5;

  mvPosition.z -= 0.004 * uOutlineEnabled;
  vec4 clipPos = projectionMatrix * mvPosition;
  vec3 viewN = normalize(mat3(viewMatrix) * worldNormal);
  vec2 clipN = vec2(viewN.x * projectionMatrix[0][0], viewN.y * projectionMatrix[1][1]);
  float clipLen = max(length(clipN), 1e-4);
  vec2 dirNdc = clipN / clipLen * min(1.0, length(viewN.xy) * 1.6);
  // NDC offset for px pixels, capped to the world-space thickness budget at this depth
  vec2 ndcOffset = dirNdc * px * 2.0 * uInvViewport;
  float maxNdc = worldCap * clipLen / viewDepth;
  float offLen = length(ndcOffset);
  if (offLen > maxNdc && offLen > 1e-6) ndcOffset *= maxNdc / offLen;
  clipPos.xy += ndcOffset * clipPos.w * uOutlineEnabled;
  gl_Position = clipPos;

  #include <fog_vertex>
}
`;

const OUTLINE_FRAGMENT_SHADER = /* glsl */ `
#include <common>
#include <fog_pars_fragment>

uniform vec3 uOutlineColor;
uniform vec3 uBiomeInkTint;
uniform float uOutlineEnabled;

void main() {
  if (uOutlineEnabled < 0.5) discard;
  // Crisp solid dark ink outline
  vec3 ink = mix(uOutlineColor, uBiomeInkTint, 0.25) * 0.55;
  gl_FragColor = vec4(ink, 1.0);
  #include <fog_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * Create a BackSide inverted-hull crisp ink outline ShaderMaterial.
 */
export function createOutlineMaterial(
  thickness = 0.042,
  color: THREE.ColorRepresentation = 0x080712,
): THREE.ShaderMaterial {
  const outlineColor = new THREE.Color(color);

  return new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uThickness: { value: thickness },
      uGlobalThickness: SHARED_OUTLINE_UNIFORMS.uGlobalThickness,
      uOutlineEnabled: SHARED_OUTLINE_UNIFORMS.uOutlineEnabled,
      uBiomeInkTint: SHARED_OUTLINE_UNIFORMS.uBiomeInkTint,
      uInvViewport: SHARED_OUTLINE_UNIFORMS.uInvViewport,
      uOutlinePxScale: SHARED_OUTLINE_UNIFORMS.uOutlinePxScale,
      uOutlineColor: { value: outlineColor },
    },
    vertexShader: OUTLINE_VERTEX_SHADER,
    fragmentShader: OUTLINE_FRAGMENT_SHADER,
    side: THREE.BackSide,
    fog: true,
    depthWrite: true,
  });
}

/**
 * Computes a cloned BufferGeometry with position-welded smooth averaged normals
 * specifically for seamless inverted-hull ink outlines around stylized meshes.
 */
export function createSmoothOutlineGeometry(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const posAttr = source.getAttribute('position');
  if (!posAttr) return geo;

  const posCopy = new Float32Array(posAttr.array.length);
  posCopy.set(posAttr.array as Float32Array);
  geo.setAttribute('position', new THREE.BufferAttribute(posCopy, 3));

  if (source.index) {
    geo.setIndex(source.index.clone());
  }

  geo.computeVertexNormals();
  const normAttr = geo.getAttribute('normal');
  const count = posAttr.count;

  const accum = new Map<string, [number, number, number]>();
  const keys = new Array<string>(count);

  for (let i = 0; i < count; i++) {
    const qx = Math.round(posAttr.getX(i) * 500);
    const qy = Math.round(posAttr.getY(i) * 500);
    const qz = Math.round(posAttr.getZ(i) * 500);
    const key = `${qx},${qy},${qz}`;
    keys[i] = key;

    const nx = normAttr.getX(i);
    const ny = normAttr.getY(i);
    const nz = normAttr.getZ(i);
    const cur = accum.get(key);
    if (cur) {
      cur[0] += nx;
      cur[1] += ny;
      cur[2] += nz;
    } else {
      accum.set(key, [nx, ny, nz]);
    }
  }

  const smoothNormals = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const sum = accum.get(keys[i]!)!;
    const len = Math.hypot(sum[0], sum[1], sum[2]) || 1;
    smoothNormals[i * 3] = sum[0] / len;
    smoothNormals[i * 3 + 1] = sum[1] / len;
    smoothNormals[i * 3 + 2] = sum[2] / len;
  }

  geo.setAttribute('normal', new THREE.BufferAttribute(smoothNormals, 3));
  geo.computeBoundingSphere();
  return geo;
}

// ============================================================================
// MYTHIC PAINTERLY HADES SKY DOME (DRAMATIC CLOUDS, GOD RAYS, CONSTELLATIONS, ECLIPSE)
// ============================================================================

export function createSkyDomeMaterial(
  topColor: THREE.ColorRepresentation = 0x104088,
  midColor: THREE.ColorRepresentation = 0x2692c8,
  horizonColor: THREE.ColorRepresentation = 0x8ce2e8,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTopColor: { value: new THREE.Color(topColor) },
      uMidColor: { value: new THREE.Color(midColor) },
      uHorizonColor: { value: new THREE.Color(horizonColor) },
      uSunDir: SHARED_TOON_UNIFORMS.uSunDir,
      uSunColor: SHARED_TOON_UNIFORMS.uSunColor,
      uTime: SHARED_TOON_UNIFORMS.uTime,
      uDarkness: { value: 0.0 },
      uNightAmount: { value: 0.0 },
      /** 0=Forest, 1=Desert, 2=Graveyard (giant harvest moon), 3=FinalBossMap (eclipsed obsidian sun!) */
      uBiomeMode: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTopColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uTime;
      uniform float uDarkness;
      uniform float uNightAmount;
      uniform float uBiomeMode;
      varying vec3 vDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(234.34, 435.345));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      float smoothNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        v += smoothNoise(p) * 0.50;
        v += smoothNoise(p * 2.07 + vec2(3.7, 1.9)) * 0.27;
        v += smoothNoise(p * 4.21 - vec2(2.1, 4.3)) * 0.14;
        v += smoothNoise(p * 8.17 + vec2(6.4, -1.7)) * 0.09;
        return v;
      }

      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, 0.0, 1.0);
        float lightKeep = clamp(1.0 - uDarkness, 0.0, 1.0);
        vec3 sunDir = normalize(uSunDir);
        float sunDot = max(dot(d, sunDir), 0.0);

        // 1. Rich painterly 3-stop mythic sky gradient + sunward scattering warmth
        vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.28, h));
        col = mix(col, uTopColor, smoothstep(0.22, 0.82, h));

        // Atmospheric horizon mist & golden-hour directional scattering
        float horizonBand = exp(-abs(d.y - 0.02) * 8.5) * lightKeep;
        vec3 scatterCol = mix(uHorizonColor, uSunColor, 0.42 + 0.35 * pow(sunDot, 2.0));
        col += scatterCol * horizonBand * 0.32;

        // 2. Subtle cosmic nebula / aurora veil & refined natural starfield on night/twilight stages (ZERO grid dots!)
        if (uNightAmount > 0.08 && d.y > 0.02 && lightKeep > 0.05) {
          vec2 skyPlane = d.xz / (d.y + 0.38);
          // Painterly cosmic nebula band
          float nebA = fbm(skyPlane * 1.15 + vec2(0.4, uTime * 0.004));
          float nebB = fbm(skyPlane * 2.4 - vec2(1.8, -0.7));
          float nebulaMask = smoothstep(0.46, 0.82, nebA * 0.65 + nebB * 0.35) * smoothstep(0.06, 0.38, d.y);
          vec3 nebCol = uBiomeMode > 2.5
            ? mix(vec3(0.55, 0.12, 0.34), vec3(0.95, 0.48, 0.18), nebB)
            : mix(vec3(0.28, 0.18, 0.58), vec3(0.45, 0.72, 0.95), nebB);
          col += nebCol * nebulaMask * uNightAmount * 0.36 * lightKeep;

          // Delicate varied-scale pinpoint constellations with jittered positions (NEVER uniform dots!)
          vec2 starGrid = skyPlane * 34.0;
          vec2 cell = floor(starGrid);
          vec2 local = fract(starGrid);
          float rnd = hash21(cell);
          if (rnd > 0.945) {
            vec2 jitter = vec2(hash21(cell + 13.7), hash21(cell + 47.2)) * 0.68 + 0.16;
            float dist = length(local - jitter);
            float mag = pow((rnd - 0.945) / 0.055, 1.5);
            float radius = mix(0.035, 0.095, mag);
            float starCore = 1.0 - smoothstep(radius * 0.25, radius, dist);
            float twinkle = 0.68 + 0.32 * sin(uTime * (1.8 + rnd * 4.5) + rnd * 55.0);
            float starFade = smoothstep(0.08, 0.34, d.y);
            vec3 starCol = mix(vec3(0.85, 0.92, 1.0), vec3(1.0, 0.92, 0.78), hash21(cell + 91.1));
            col += starCol * starCore * (0.35 + 0.75 * mag) * twinkle * starFade * uNightAmount * lightKeep;
          }
        }

        // 3. Stylized Celestial Centerpiece (clean warm desert sun, cratered harvest moon, crimson volcanic boss sky!)
        vec3 sunRight = normalize(cross(vec3(0.0, 1.0, 0.0), sunDir));
        vec3 sunUp = cross(sunDir, sunRight);
        vec2 sunLocal = vec2(dot(d, sunRight), dot(d, sunUp));

        if (uBiomeMode > 2.5) {
          // FINAL BOSS SKY: Blazing scarlet-crimson sky with swirling dark volcanic cloud bands!
          float corona = pow(sunDot, 10.0) * 0.42 + pow(sunDot, 36.0) * 0.62;
          float eclipseCore = smoothstep(0.985, 0.990, sunDot);
          col += vec3(1.25, 0.34, 0.12) * corona * lightKeep;
          col = mix(col, vec3(0.18, 0.02, 0.03), eclipseCore * 0.85 * lightKeep);
        } else if (uBiomeMode > 1.5 && uBiomeMode < 2.5) {
          // GRAVEYARD: Giant pale silver-violet Harvest Moon!
          float moonHalo = pow(sunDot, 12.0) * 0.28 + pow(sunDot, 38.0) * 0.36;
          float moonDisc = smoothstep(0.980, 0.984, sunDot) * lightKeep;
          float crater = fbm(sunLocal * 20.0 + vec2(2.4, -1.1));
          vec3 moonSurf = mix(vec3(0.78, 0.76, 0.92), vec3(1.06, 1.04, 1.12), smoothstep(0.36, 0.66, crater));
          col += vec3(0.68, 0.58, 0.95) * moonHalo * lightKeep;
          col = mix(col, moonSurf, moonDisc);
        } else if (uBiomeMode > 0.5 && uBiomeMode < 1.5) {
          // DESERT: Large warm pale sunlit desert disc glowing softly through golden haze!
          float wideGlow = pow(sunDot, 4.0) * 0.26 * lightKeep;
          float sunHalo = pow(sunDot, 18.0) * 0.44 * lightKeep;
          float sunDisc = smoothstep(0.986, 0.990, sunDot) * lightKeep;
          col += uSunColor * (wideGlow + sunHalo);
          col = mix(col, vec3(1.18, 1.14, 0.98), sunDisc);
        } else {
          // FOREST: Clean atmospheric sun glow
          float sunHalo = pow(sunDot, 18.0) * 0.30 * lightKeep;
          float sunDisc = smoothstep(0.992, 0.9945, sunDot) * lightKeep;
          col += uSunColor * sunHalo;
          col = mix(col, vec3(1.18, 1.14, 0.98), sunDisc);
        }

        // 4. Bold Stylized Painterly Flat-Cel Cloud Cutouts (crisp graphic sky silhouettes!)
        if (d.y > 0.025 && lightKeep > 0.05) {
          vec2 uvC = d.xz / (d.y + 0.32) * 0.72;
          uvC.x += uTime * 0.008;
          uvC.y += uTime * 0.0025;
          float cShape = fbm(uvC);
          float cDetail = fbm(uvC * 2.1 + vec2(4.2, -2.7));
          float cloudDensity = cShape * 0.74 + cDetail * 0.26;

          float elevFade = smoothstep(0.03, 0.16, d.y) * (1.0 - smoothstep(0.72, 0.96, d.y));
          // Crisp graphic cel-cutout cloud edges!
          float cloudBandA = smoothstep(0.48, 0.515, cloudDensity) * elevFade;
          float cloudBandB = smoothstep(0.57, 0.605, cloudDensity) * elevFade;

          vec3 cloudColA;
          vec3 cloudColB;
          if (uBiomeMode > 2.5) {
            // Blazing dark-crimson swirling storm clouds over red boss sky!
            cloudColA = vec3(0.46, 0.06, 0.06);
            cloudColB = vec3(0.28, 0.03, 0.04);
          } else if (uBiomeMode > 0.5 && uBiomeMode < 1.5) {
            // Warm cream-peach desert clouds
            cloudColA = mix(uMidColor, vec3(1.0, 0.95, 0.80), 0.45);
            cloudColB = mix(uHorizonColor, vec3(1.0, 0.98, 0.88), 0.62);
          } else {
            // Crisp cyan-teal / violet layered stylized sky clouds
            cloudColA = mix(uMidColor, uHorizonColor, 0.52);
            cloudColB = mix(uHorizonColor, vec3(0.86, 0.95, 0.98), 0.42 - uNightAmount * 0.28);
          }
          col = mix(col, cloudColA, cloudBandA * (uBiomeMode > 2.5 ? 0.72 : 0.62) * lightKeep);
          col = mix(col, cloudColB, cloudBandB * (uBiomeMode > 2.5 ? 0.76 : 0.68) * lightKeep);
        }

        // 5. Atmospheric Smooth Distant Mountain/Hill Horizon Silhouettes!
        if (d.y < 0.22) {
          float az = atan(d.z, d.x);
          float ridgeFar;
          float ridgeNear;
          if (uBiomeMode > 2.5) {
            ridgeFar = 0.062 + pow(abs(sin(az * 7.0 + 0.5)), 2.5) * 0.055 + sin(az * 17.0) * 0.012;
            ridgeNear = 0.034 + pow(abs(cos(az * 11.0 - 0.8)), 3.0) * 0.038;
          } else if (uBiomeMode > 0.5 && uBiomeMode < 1.5) {
            float mesa = floor((sin(az * 5.0 + 0.4) * 0.5 + 0.5) * 3.0) * 0.022;
            ridgeFar = 0.036 + mesa + sin(az * 9.0) * 0.012;
            ridgeNear = 0.022 + sin(az * 10.0 + 1.3) * 0.012;
          } else {
            // Sweeping atmospheric distant hills (matches iconic teal & violet forested horizons!)
            ridgeFar = 0.072 + sin(az * 4.0 + 0.7) * 0.036 + sin(az * 9.0 - 1.2) * 0.018;
            ridgeNear = 0.038 + cos(az * 7.0 + 2.1) * 0.022 + sin(az * 13.0 + 0.4) * 0.010;
          }

          float farMask = 1.0 - smoothstep(ridgeFar - 0.005, ridgeFar + 0.005, d.y);
          float nearMask = 1.0 - smoothstep(ridgeNear - 0.004, ridgeNear + 0.004, d.y);
          vec3 farCol = mix(uHorizonColor, uTopColor, 0.58) * 0.62;
          vec3 nearCol = mix(uHorizonColor, uTopColor, 0.74) * 0.42;
          col = mix(col, farCol, farMask * 0.72 * lightKeep);
          col = mix(col, nearCol, nearMask * 0.82 * lightKeep);
        }

        // Smooth darkness veil for Big Bob Darkness / Blind challenge
        col = mix(col, vec3(0.015, 0.011, 0.028), clamp(uDarkness * 0.94, 0.0, 0.96));

        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
}
