// Minimal chrome-voxel DDA kernel for stress (cost centre of folof `voxel` / voxel-shell).
// Product path (read-only): ~/viviv/ozo/modules/folof/voxel.ts
// Why heavy: per-pixel Amanatides–Woo grid walk up to VOXEL_STEPS[2]=64 cells, box hit + Fresnel chrome.

export const PARAMS = {
  quality: { min: 0, max: 2, value: 2 },
  height: { min: 1, max: 8, value: 4 },
  density: { min: 0.05, max: 1, value: 0.34 },
  glow: { min: 0, max: 2, value: 0.9 },
  vine: { min: 0, max: 1, value: 0.7 },
  reflect: { min: 0, max: 1.5, value: 1 },
};

export const FS = `#version 300 es
precision highp float;
out vec4 o;
uniform vec2 uRes;
uniform float uTime;
uniform float uRms;
uniform float uLow;
uniform float uKick;
uniform float p_quality;
uniform float p_height;
uniform float p_density;
uniform float p_glow;
uniform float p_vine;
uniform float p_reflect;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float heightAt(vec2 c) {
  float n = hash21(c);
  if (n > p_density) return 0.0;
  return (0.35 + 0.65 * hash21(c + 17.0)) * p_height * (1.0 + uLow * 0.35);
}

bool hitBox(vec3 ro, vec3 rd, vec3 bmin, vec3 bmax, out float tHit, out vec3 n) {
  vec3 inv = 1.0 / rd;
  vec3 t0 = (bmin - ro) * inv;
  vec3 t1 = (bmax - ro) * inv;
  vec3 tmin = min(t0, t1);
  vec3 tmax = max(t0, t1);
  float tNear = max(max(tmin.x, tmin.y), tmin.z);
  float tFar = min(min(tmax.x, tmax.y), tmax.z);
  if (tNear > tFar || tFar < 0.0) return false;
  tHit = tNear > 0.0 ? tNear : tFar;
  vec3 p = ro + rd * tHit;
  vec3 c = (bmin + bmax) * 0.5;
  vec3 d = abs(p - c) / max(bmax - bmin, vec3(1e-4));
  n = d.x > d.y && d.x > d.z ? vec3(sign(p.x - c.x), 0.0, 0.0)
    : d.y > d.z ? vec3(0.0, sign(p.y - c.y), 0.0)
    : vec3(0.0, 0.0, sign(p.z - c.z));
  return true;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  float ang = 0.785 + uTime * 0.05;
  vec3 ro = vec3(sin(ang) * 14.0, 9.0, cos(ang) * 14.0);
  vec3 ta = vec3(0.0, 2.0, 0.0);
  vec3 fw = normalize(ta - ro);
  vec3 rt = normalize(cross(fw, vec3(0.0, 1.0, 0.0)));
  vec3 up = cross(rt, fw);
  vec3 rd = normalize(uv.x * rt + uv.y * up + 1.6 * fw);

  // orthographic-ish DDA on XZ grid (avoid local name o; shadows out colour)
  float cell = 1.0;
  vec2 pos = ro.xz / cell;
  vec2 id = floor(pos);
  vec2 delta = abs(1.0 / max(abs(rd.xz), vec2(1e-5)));
  vec2 stepv = sign(rd.xz);
  vec2 tmax = (stepv * (0.5 - fract(pos)) + 0.5) * delta;
  int steps = int(p_quality + 0.5) == 0 ? 24 : int(p_quality + 0.5) == 1 ? 40 : 64;
  float bestT = 1e9;
  vec3 bestN = vec3(0.0, 1.0, 0.0);
  bool hit = false;
  for (int i = 0; i < 64; i++) {
    if (i >= steps) break;
    float h = heightAt(id);
    if (h > 0.05) {
      vec3 bmin = vec3(id.x * cell + 0.08, 0.0, id.y * cell + 0.08);
      vec3 bmax = vec3((id.x + 1.0) * cell - 0.08, h, (id.y + 1.0) * cell - 0.08);
      float t; vec3 n;
      if (hitBox(ro, rd, bmin, bmax, t, n) && t < bestT) {
        bestT = t; bestN = n; hit = true;
      }
    }
    if (tmax.x < tmax.y) { id.x += stepv.x; tmax.x += delta.x; }
    else { id.y += stepv.y; tmax.y += delta.y; }
  }

  vec3 sky = mix(vec3(0.02, 0.01, 0.05), vec3(0.35, 0.22, 0.7), 0.5 + 0.5 * rd.y);
  sky += vec3(0.4, 0.7, 1.0) * uKick * 0.25;
  vec3 col = sky;
  if (hit) {
    vec3 p = ro + rd * bestT;
    vec3 rf = reflect(rd, bestN);
    float fres = pow(1.0 - max(dot(-rd, bestN), 0.0), 3.0);
    vec3 chrome = mix(vec3(0.08, 0.07, 0.12), sky * 1.4, 0.35 + fres * p_reflect);
    chrome += vec3(0.55, 0.45, 1.0) * p_glow * (0.15 + uRms * 0.4);
    float vineMask = smoothstep(0.0, 0.15, fract(p.y * 2.0 + hash21(floor(p.xz)) * 3.0)) * p_vine;
    chrome = mix(chrome, vec3(0.25, 0.85, 0.45), vineMask * 0.35);
    col = chrome;
  }
  o = vec4(col, 1.0);
}
`;
