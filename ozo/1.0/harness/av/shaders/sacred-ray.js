// Minimal sacred raymarch kernel for stress (cost centre of folof sacred `kifs` / `platonic` / `tesseract`).
// Product path (read-only): ~/viviv/ozo/modules/folof/sacred.ts
// Why heavy: up to 72 raymarch steps × expensive SDF (KIFS 5 folds or tesseract 16×4 capsules) + 4-sample normals.

export const PARAMS = {
  fold: { min: 0, max: 1, value: 0.4 },
  size: { min: 0.3, max: 1.5, value: 0.85 },
  spin: { min: 0, max: 2, value: 0.35 },
  glow: { min: 0, max: 2, value: 1.0 },
  film: { min: 0, max: 1, value: 0.7 },
  morph: { min: 0, max: 1, value: 0.35 },
};

export const FS = `#version 300 es
precision highp float;
out vec4 o;
uniform vec2 uRes;
uniform float uTime;
uniform float uRms;
uniform float uLow;
uniform float uHigh;
uniform float uKick;
uniform float p_fold;
uniform float p_size;
uniform float p_spin;
uniform float p_glow;
uniform float p_film;
uniform float p_morph;

mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

float sdBox3(vec3 p, float s) {
  vec3 q = abs(p) - vec3(s);
  return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0);
}

float sdOcta(vec3 p, float s) {
  p = abs(p);
  return (p.x + p.y + p.z - s) * 0.57735027;
}

float sdKifs(vec3 p, float fold, float t) {
  const float SC = 3.0;
  vec3 off = vec3(1.0);
  float s = 1.0;
  for (int i = 0; i < 5; i++) {
    p = abs(p);
    if (p.x < p.y) p.xy = p.yx;
    if (p.x < p.z) p.xz = p.zx;
    if (p.y < p.z) p.yz = p.zy;
    p.xy *= rot(fold * 0.35 + t * 0.015);
    p.yz *= rot(fold * 0.2);
    p = p * SC - off * (SC - 1.0);
    if (p.z < -0.5 * off.z * (SC - 1.0)) p.z += off.z * (SC - 1.0);
    s *= SC;
  }
  return sdBox3(p, 1.0) / s;
}

float mapScene(vec3 p) {
  float fold = clamp(p_fold + uLow * 0.45, 0.0, 1.0);
  float s = p_size * (1.0 + uKick * 0.15);
  float dA = sdOcta(p, s);
  float dB = sdKifs(p / s, fold, uTime) * s;
  return mix(dA, dB, clamp(p_morph, 0.0, 1.0));
}

vec3 calcNormal(vec3 p) {
  const vec2 e = vec2(1.0, -1.0) * 0.0012;
  return normalize(
    e.xyy * mapScene(p + e.xyy) +
    e.yyx * mapScene(p + e.yyx) +
    e.yxy * mapScene(p + e.yxy) +
    e.xxx * mapScene(p + e.xxx)
  );
}

vec3 spectral(float t) {
  return 0.5 + 0.5 * cos(6.28318 * (t + vec3(0.0, 0.33, 0.67)));
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  float ang = uTime * 0.25 * p_spin;
  vec3 ro = vec3(sin(ang) * 3.4, 0.55, cos(ang) * 3.4);
  vec3 fw = normalize(-ro);
  vec3 rt = normalize(cross(vec3(0.0, 1.0, 0.0), fw));
  vec3 up = cross(fw, rt);
  vec3 rd = normalize(uv.x * rt + uv.y * up + 2.2 * fw);

  float t = 0.0;
  float glow = 0.0;
  bool hit = false;
  for (int i = 0; i < 72; i++) {
    float d = mapScene(ro + rd * t);
    glow += exp(-max(d, 0.0) * 18.0) * 0.012;
    if (d < 0.0015 * t) { hit = true; break; }
    t += d * 0.8;
    if (t > 22.0) break;
  }

  vec3 col = vec3(0.02, 0.02, 0.03);
  if (hit) {
    vec3 pos = ro + rd * t;
    vec3 n = calcNormal(pos);
    vec3 v = -rd;
    float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
    float thick = p_film + uHigh * 0.45 + dot(n, vec3(0.3, 0.6, 0.2)) * 0.3;
    col = spectral(thick * 2.0 + (1.0 - dot(n, v)) * 1.5) * (0.18 + 0.7 * fres);
    col += spectral(uRms + uTime * 0.02) * fres * 0.25;
  }
  col += spectral(0.6 + uLow) * glow * p_glow;
  o = vec4(col, 1.0);
}
`;
