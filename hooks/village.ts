import {
  abs,
  buffer,
  clamp,
  composer,
  cos,
  dot,
  exp,
  floor,
  fract,
  length,
  max,
  min,
  mix,
  mod,
  normalize,
  picture,
  shader,
  sign,
  sin,
  size,
  smoothstep,
  sqrt,
  step,
  time,
  values,
  vec2,
  vec3,
  vec4,
} from 'claude-code/shader'
import type { Buffer } from 'claude-code/shader'

// 눈 내리는 마을. level: 5시간 사용량 = 눈이 쌓이는 높이, week: 주간 사용량 = 말뚝의 빨간 리본
// (둘 다 0~1, 모드가 넣어 줌)
const v = values({ level: [0, 1], week: [0, 1] })

const FLOOR = 40.0   // 집이 서 있는 땅 높이
const MAXD = 78.0    // 100%일 때 눈 깊이
const Y0 = 24.0      // 마을 그림이 담는 가장 낮은 높이
const SNOW = vec3(0.949, 0.965, 1.0)
const WIN = vec3(1.0, 0.843, 0.455)
const WARM = vec3(1.0, 0.77, 0.38)
const DARK = vec3(0.125, 0.149, 0.29)

const hash = (n: number): number => {
  return fract(sin(n * 12.9898) * 43758.5453)
}
const sdBox = (q: vec2, half_: vec2, r: number): number => {
  let d = vec2(abs(q) - half_ + r)
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r
}
// 꼭짓점이 (0,0), 밑변이 y=h, 밑변 반폭 w 인 이등변삼각형
const sdIso = (p: vec2, w: number, h: number): number => {
  let px = abs(p.x)
  let t1 = clamp((px * w + p.y * h) / (w * w + h * h), 0.0, 1.0)
  let ax = px - w * t1
  let ay = p.y - h * t1
  let t2 = clamp(px / w, 0.0, 1.0)
  let bx = px - w * t2
  let by = p.y - h
  return sqrt(min(ax * ax + ay * ay, bx * bx + by * by)) * sign(max(px * h - p.y * w, p.y - h))
}
const sdSeg = (q: vec2, a: vec2, b: vec2): number => {
  let pa = vec2(q - a)
  let ba = vec2(b - a)
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0))
}
const sdStar = (p0: vec2, r: number, rf: number): number => {
  let k1 = vec2(0.809016994, -0.587785252)
  let k2 = vec2(-0.809016994, -0.587785252)
  let p = vec2(abs(p0.x), p0.y)
  p = vec2(p - 2.0 * max(dot(k1, p), 0.0) * k1)
  p = vec2(p - 2.0 * max(dot(k2, p), 0.0) * k2)
  p = vec2(abs(p.x), p.y - r)
  let ba = vec2(rf * vec2(0.587785252, 0.809016994) - vec2(0.0, 1.0))
  let h = clamp(dot(p, ba) / dot(ba, ba), 0.0, r)
  return length(p - ba * h) * sign(p.y * ba.x - p.x * ba.y)
}
const cov = (d: number): number => {
  return smoothstep(0.6, -0.6, d)
}
const put = (dst: vec4, c: vec3, a: number): vec4 => {
  return vec4(dst.rgb * (1.0 - a) + c * a, dst.a + a * (1.0 - dst.a))
}

// ── 나무 ──
const tierD = (l: vec2, bottom: number, half_: number, tall: number, s: number): number => {
  return (sdIso(vec2(l.x, bottom + tall - l.y), half_, tall) - 3.0 / s) * s
}
const pineColor = (dst: vec4, q: vec2, base: vec2, s: number, green: vec3): vec4 => {
  let l = vec2((q - base) / s)
  let c = vec4(put(dst, vec3(0.227, 0.165, 0.165), cov(sdBox(vec2(l - vec2(0.0, 7.0)), vec2(3.0, 7.0), 0.0) * s)))
  c = vec4(put(c, vec3(green * (0.78 + 0.34 * clamp((l.y - 10.0) / 38.0, 0.0, 1.0))), cov(tierD(l, 10.0, 30.0, 38.0, s))))
  c = vec4(put(c, vec3(green * (0.78 + 0.34 * clamp((l.y - 34.0) / 34.0, 0.0, 1.0))), cov(tierD(l, 34.0, 24.0, 34.0, s))))
  c = vec4(put(c, vec3(green * (0.78 + 0.34 * clamp((l.y - 56.0) / 30.0, 0.0, 1.0))), cov(tierD(l, 56.0, 17.0, 30.0, s))))
  return c
}
const pineCover = (q: vec2, base: vec2, s: number): number => {
  let l = vec2((q - base) / s)
  return cov(min(min(tierD(l, 10.0, 30.0, 38.0, s), tierD(l, 34.0, 24.0, 34.0, s)), tierD(l, 56.0, 17.0, 30.0, s)))
}
// 층마다 위에서부터 얼마나 내려왔는지(0=꼭대기). 눈은 이 값이 작은 곳을 덮는다.
const capT = (l: vec2, bottom: number, half_: number, tall: number): number => {
  let t = (bottom + tall - l.y) / tall
  let xr = l.x / (half_ * max(t, 0.15))
  return t - 0.18 * abs(cos(xr * 4.712))
}
const pineCap = (acc: number, q: vec2, base: vec2, s: number): number => {
  let l = vec2((q - base) / s)
  let a = mix(acc, capT(l, 10.0, 30.0, 38.0), cov(tierD(l, 10.0, 30.0, 38.0, s)))
  a = mix(a, capT(l, 34.0, 24.0, 34.0), cov(tierD(l, 34.0, 24.0, 34.0, s)))
  a = mix(a, capT(l, 56.0, 17.0, 30.0), cov(tierD(l, 56.0, 17.0, 30.0, s)))
  return a
}

// ── 집 공통 부품 ──
const TRIM = vec3(0.96, 0.91, 0.80)
const ROOFC = vec3(0.27, 0.19, 0.26)
const ICE = vec3(0.84, 0.91, 1.0)
const box = (l: vec2, cx: number, cy: number, hx: number, hy: number, r: number): number => {
  return sdBox(vec2(l - vec2(cx, cy)), vec2(hx, hy), r)
}
const disc = (l: vec2, cx: number, cy: number, r: number): number => {
  return length(l - vec2(cx, cy)) - r
}
const glowAt = (l: vec2, cx: number, cy: number, r: number, a: number): number => {
  return a * max(0.0, 1.0 - length(l - vec2(cx, cy)) / r)
}
const bulbColor = (i: number): vec3 => {
  let m = mod(i, 4.0)
  return vec3(m < 0.5 ? vec3(1.0, 0.42, 0.37) : m < 1.5 ? vec3(1.0, 0.85, 0.37) : m < 2.5 ? vec3(0.43, 0.776, 1.0) : vec3(1.0, 0.604, 0.835))
}
const wallColor = (l: vec2, h: number, body: vec3): vec3 => {
  let c = vec3(body * (0.88 + 0.16 * clamp(l.y / h, 0.0, 1.0)))
  c = vec3(c * (1.0 - 0.07 * step(fract(l.y / 9.0), 0.12)))
  return vec3(c * (1.0 - 0.24 * smoothstep(h - 13.0, h, l.y)))
}
// 창: 크림색 틀, 가운데가 밝은 유리, 창살, 눈 얹힌 창턱
const windowAt = (dst: vec4, l: vec2, cx: number, cy: number, hx: number, hy: number): vec4 => {
  let wl = vec2(l - vec2(cx, cy))
  let c = vec4(put(dst, TRIM, cov(sdBox(wl, vec2(hx + 2.5, hy + 2.5), 3.0))))
  let glass = cov(sdBox(wl, vec2(hx, hy), 2.0))
  c = vec4(put(c, vec3(mix(vec3(0.93, 0.6, 0.24), vec3(0.98, 0.8, 0.42), clamp(1.15 - length(wl) / (hx + hy) * 1.5, 0.0, 1.0))), glass))
  c = vec4(put(c, TRIM, glass * step(min(abs(wl.x), abs(wl.y - hy * 0.12)), 0.9)))
  c = vec4(put(c, TRIM, cov(sdBox(vec2(wl - vec2(0.0, -hy - 3.6)), vec2(hx + 4.5, 1.8), 1.0))))
  c = vec4(put(c, SNOW, cov(sdBox(vec2(wl - vec2(0.0, -hy - 0.8)), vec2(hx + 3.5, 1.7), 1.7))))
  return c
}
const shutters = (dst: vec4, l: vec2, cx: number, cy: number, hx: number, hy: number, col: vec3): vec4 => {
  let wl = vec2(abs(l.x - cx) - (hx + 7.0), l.y - cy)
  return vec4(put(dst, vec3(col * (0.9 + 0.1 * step(0.5, fract(wl.y / 4.0)))), cov(sdBox(wl, vec2(3.6, hy + 1.5), 1.2))))
}
// 문: 둥근 틀, 나무 문, 손잡이, 리스
const doorAt = (dst: vec4, l: vec2, cx: number): vec4 => {
  let c = vec4(put(dst, TRIM, cov(box(l, cx, 17.0, 11.5, 21.5, 11.0))))
  let wood = vec3(vec3(0.38, 0.22, 0.17) * (1.0 - 0.12 * step(abs(l.x - cx), 0.7)))
  c = vec4(put(c, wood, cov(box(l, cx, 16.0, 9.0, 19.0, 8.5))))
  c = vec4(put(c, WIN, cov(disc(l, cx + 5.5, 13.0, 1.5))))
  c = vec4(put(c, vec3(0.17, 0.44, 0.29), cov(abs(disc(l, cx, 25.0, 4.6)) - 1.7)))
  c = vec4(put(c, vec3(0.9, 0.25, 0.22), cov(disc(l, cx, 20.4, 1.7))))
  return c
}
// 집 모서리의 눈 얹힌 덤불
const bushAt = (dst: vec4, l: vec2, cx: number, r: number): vec4 => {
  let d = disc(l, cx, r - 1.0, r)
  let c = vec4(put(dst, vec3(0.12, 0.31, 0.26), cov(d)))
  return vec4(put(c, SNOW, cov(max(d, r * 0.95 + 1.4 * sin(l.x * 0.9 + cx) - l.y))))
}
// 처마 끝 고드름
const icicle = (l: vec2, ix: number, topY: number, len: number): number => {
  return sdIso(vec2(l.x - ix, l.y - (topY - len)), 1.7, len)
}

// ── 박공집: 앞에서 본 세모 지붕 (floors: 1층 또는 2층) ──
const chimTop = (w: number, h: number, rh: number): number => {
  return h - 2.0 + (rh + 2.0) * (1.0 - 0.27 * w / (w * 0.5 + 10.0)) + 27.0
}
const cottage = (dst: vec4, q: vec2, x: number, w: number, h: number, rh: number, body: vec3, floors: number): vec4 => {
  let l = vec2(q.x - x, q.y - FLOOR)
  let ex = w * 0.5 + 10.0
  let cx = w * 0.27
  let ct = chimTop(w, h, rh)
  let c = vec4(put(dst, vec3(vec3(0.55, 0.3, 0.27) * (0.92 + 0.08 * step(0.5, fract(l.y / 5.0)))), cov(box(l, cx, ct - 23.0, 7.0, 16.0, 1.0))))
  c = vec4(put(c, vec3(0.4, 0.21, 0.2), cov(box(l, cx, ct - 8.0, 9.0, 2.5, 1.0))))
  c = vec4(put(c, SNOW, cov(box(l, cx, ct - 3.5, 9.5, 3.5, 3.5))))
  c = vec4(bushAt(c, l, -(w * 0.5 + 2.0), 10.0))
  c = vec4(bushAt(c, l, w * 0.5 + 3.0, 8.5))
  c = vec4(put(c, vec3(wallColor(l, h, body)), cov(sdBox(vec2(l - vec2(0.0, (h - 4.0) * 0.5)), vec2(w * 0.5, (h + 4.0) * 0.5), 5.0))))
  // 박공 벽
  let roofTri = sdIso(vec2(l.x, h + rh - l.y), ex, rh + 2.0)
  let gable = max(max(roofTri, abs(l.x) - w * 0.5), h - 1.0 - l.y)
  c = vec4(put(c, vec3(body * 1.07 * (1.0 - 0.05 * step(fract(l.x / 8.0), 0.14))), cov(gable)))
  c = vec4(put(c, TRIM, cov(box(l, 0.0, h, w * 0.5 + 1.5, 1.5, 1.0))))
  // 고드름, 지붕 널
  let eaveY = h - 6.5
  let ice = min(min(icicle(vec2(abs(l.x), l.y), ex - 4.0, eaveY, 8.0), icicle(vec2(abs(l.x), l.y), ex - 10.0, eaveY + 6.0, 5.5)), icicle(vec2(abs(l.x), l.y), ex - 16.0, eaveY + 12.5, 7.0))
  c = vec4(put(c, ICE, cov(ice)))
  let boards = min(sdSeg(l, vec2(-ex, h - 2.0), vec2(0.0, h + rh)), sdSeg(l, vec2(0.0, h + rh), vec2(ex, h - 2.0))) - 4.2
  c = vec4(put(c, ROOFC, cov(boards)))
  // 다락 창
  let ay = h + rh * 0.4
  c = vec4(put(c, TRIM, cov(disc(l, 0.0, ay, 8.5))))
  let aglass = cov(disc(l, 0.0, ay, 6.2))
  c = vec4(put(c, vec3(mix(vec3(0.93, 0.6, 0.24), vec3(0.98, 0.8, 0.42), clamp(1.0 - length(l - vec2(0.0, ay)) / 7.0, 0.0, 1.0))), aglass))
  c = vec4(put(c, TRIM, aglass * step(min(abs(l.x), abs(l.y - ay)), 0.8)))
  // 창과 문
  let wy = h - 28.0
  c = vec4(windowAt(c, l, -w * 0.27, wy, 9.0, 10.5))
  c = vec4(windowAt(c, l, w * 0.27, wy, 9.0, 10.5))
  if (floors > 1.5) {
    c = vec4(windowAt(c, l, -w * 0.31, wy - 46.0, 8.0, 10.0))
    c = vec4(windowAt(c, l, w * 0.31, wy - 46.0, 8.0, 10.0))
  }
  c = vec4(doorAt(c, l, 0.0))
  // 처마 전구
  for (let n = 0; n < 12; n++) {
    let i = (n)
    let sgn = i < 5.5 ? -1.0 : 1.0
    let f = (mod(i, 6.0) + 0.6) / 6.6
    c = vec4(put(c, vec3(bulbColor(i)), cov(disc(l, sgn * ex * (1.0 - f), h - 2.0 + (rh + 2.0) * f - 9.5, 2.1))))
  }
  return c
}
const cottageCover = (q: vec2, x: number, w: number, h: number, rh: number): number => {
  let l = vec2(q.x - x, q.y - FLOOR)
  return cov(min(sdBox(vec2(l - vec2(0.0, (h - 4.0) * 0.5)), vec2(w * 0.5, (h + 4.0) * 0.5), 5.0), sdIso(vec2(l.x, h + rh - l.y), w * 0.5 + 10.0, rh + 2.0) - 4.2))
}
// (지붕선까지 거리: 위쪽 +, 아래쪽 −, 처마 눈 방울 자리까지 거리)
const cottageRoof = (q: vec2, x: number, w: number, h: number, rh: number): vec2 => {
  let l = vec2(q.x - x, q.y - FLOOR)
  let ex = w * 0.5 + 10.0
  let d = min(sdSeg(l, vec2(-ex, h - 2.0), vec2(0.0, h + rh)), sdSeg(l, vec2(0.0, h + rh), vec2(ex, h - 2.0)))
  let lineY = h - 2.0 + (rh + 2.0) * max(0.0, 1.0 - abs(l.x) / ex)
  let lump = 1.0 + 0.2 * sin(l.x * 0.19 + x * 0.7) + 0.08 * sin(l.x * 0.47 + x)
  let ax = abs(l.x)
  let e = min(min(length(vec2(ax - 0.22 * ex, l.y - (h - 2.0 + 0.78 * (rh + 2.0)))), length(vec2(ax - 0.6 * ex, l.y - (h - 2.0 + 0.4 * (rh + 2.0))))), length(vec2(ax - 0.97 * ex, l.y - (h - 2.0))))
  return vec2(l.y > lineY ? d / lump : -d, e)
}
const cottageLight = (q: vec2, x: number, w: number, h: number, rh: number, floors: number): number => {
  let l = vec2(q.x - x, q.y - FLOOR)
  let wy = h - 28.0
  let g = max(glowAt(vec2(abs(l.x), l.y), w * 0.27, wy, 44.0, 0.34), glowAt(l, 0.0, h + rh * 0.4, 26.0, 0.22))
  if (floors > 1.5) g = max(g, glowAt(vec2(abs(l.x), l.y), w * 0.31, wy - 46.0, 42.0, 0.32))
  let ex = w * 0.5 + 10.0
  for (let n = 0; n < 12; n++) {
    let i = (n)
    let sgn = i < 5.5 ? -1.0 : 1.0
    let f = (mod(i, 6.0) + 0.6) / 6.6
    g = max(g, glowAt(l, sgn * ex * (1.0 - f), h - 2.0 + (rh + 2.0) * f - 9.5, 9.0, 0.3))
  }
  return g
}

// ── 옆으로 긴 집: 사다리꼴 기와지붕 ──
const lodgeRoofD = (l: vec2, w: number, h: number, rh: number): number => {
  let ex = w * 0.5 + 9.0
  let tw = w * 0.3
  let n = vec2(normalize(vec2(rh + 2.0, ex - tw)))
  return max(max(h - 2.0 - l.y, l.y - (h + rh)), dot(vec2(abs(l.x) - tw, l.y - (h + rh)), n))
}
const lodge = (dst: vec4, q: vec2, x: number, w: number, h: number, rh: number, body: vec3): vec4 => {
  let l = vec2(q.x - x, q.y - FLOOR)
  let ex = w * 0.5 + 9.0
  let cx = -w * 0.2
  let c = vec4(put(dst, vec3(vec3(0.55, 0.3, 0.27) * (0.92 + 0.08 * step(0.5, fract(l.y / 5.0)))), cov(box(l, cx, h + rh + 4.0, 7.0, 14.0, 1.0))))
  c = vec4(put(c, vec3(0.4, 0.21, 0.2), cov(box(l, cx, h + rh + 17.0, 9.0, 2.5, 1.0))))
  c = vec4(put(c, SNOW, cov(box(l, cx, h + rh + 21.5, 9.5, 3.5, 3.5))))
  c = vec4(bushAt(c, l, -(w * 0.5 + 3.0), 9.0))
  c = vec4(bushAt(c, l, w * 0.5 + 2.0, 10.5))
  c = vec4(put(c, vec3(wallColor(l, h, body)), cov(sdBox(vec2(l - vec2(0.0, (h - 4.0) * 0.5)), vec2(w * 0.5, (h + 4.0) * 0.5), 5.0))))
  let eaveY = h - 5.5
  let ice = min(min(icicle(vec2(abs(l.x), l.y), ex - 5.0, eaveY, 8.0), icicle(vec2(abs(l.x), l.y), ex - 12.0, eaveY, 5.0)), min(icicle(vec2(abs(l.x), l.y), ex - 30.0, eaveY, 6.5), icicle(vec2(abs(l.x), l.y), 8.0, eaveY, 5.0)))
  c = vec4(put(c, ICE, cov(ice)))
  // 기와: 줄마다 반 칸씩 어긋난다
  let row = floor((l.y - h) / 8.0)
  let tile = vec3(ROOFC * (1.0 + 0.16 * step(fract((l.y - h) / 8.0), 0.16) + 0.1 * step(fract(l.x / 11.0 + row * 0.5), 0.1)))
  c = vec4(put(c, tile, cov(lodgeRoofD(l, w, h, rh) - 3.0)))
  c = vec4(shutters(c, l, -w * 0.29, h - 27.0, 9.0, 10.5, vec3(body * 0.62)))
  c = vec4(shutters(c, l, w * 0.29, h - 27.0, 9.0, 10.5, vec3(body * 0.62)))
  c = vec4(windowAt(c, l, -w * 0.29, h - 27.0, 9.0, 10.5))
  c = vec4(windowAt(c, l, w * 0.29, h - 27.0, 9.0, 10.5))
  c = vec4(doorAt(c, l, 0.0))
  for (let n = 0; n < 9; n++) {
    let i = (n)
    c = vec4(put(c, vec3(bulbColor(i + 1.0)), cov(disc(l, (i - 4.0) * (ex - 8.0) / 4.0, h - 10.5 - 1.5 * cos((i - 4.0) * 3.14159), 2.1))))
  }
  return c
}
const lodgeCover = (q: vec2, x: number, w: number, h: number, rh: number): number => {
  let l = vec2(q.x - x, q.y - FLOOR)
  return cov(min(sdBox(vec2(l - vec2(0.0, (h - 4.0) * 0.5)), vec2(w * 0.5, (h + 4.0) * 0.5), 5.0), lodgeRoofD(l, w, h, rh) - 3.0))
}
const lodgeRoof = (q: vec2, x: number, w: number, h: number, rh: number): vec2 => {
  let l = vec2(q.x - x, q.y - FLOOR)
  let ex = w * 0.5 + 9.0
  let tw = w * 0.3
  let ax = abs(l.x)
  let d = min(min(sdSeg(l, vec2(-ex, h - 2.0), vec2(-tw, h + rh)), sdSeg(l, vec2(-tw, h + rh), vec2(tw, h + rh))), sdSeg(l, vec2(tw, h + rh), vec2(ex, h - 2.0)))
  let lineY = h - 2.0 + (rh + 2.0) * clamp((ex - ax) / (ex - tw), 0.0, 1.0)
  let lump = 1.0 + 0.2 * sin(l.x * 0.17 + x * 0.7) + 0.08 * sin(l.x * 0.43 + x)
  let face = -(h + rh - l.y) * 0.2 - 0.5 - 0.5 * sin(l.x * 0.33 + x)
  let hang = -(h - 2.0 - l.y) * 0.2 / (0.32 + 0.14 * sin(l.x * 0.31 + x) + 0.06 * sin(l.x * 0.83))
  let sd = l.y > lineY ? d / lump : (lodgeRoofD(l, w, h, rh) < 0.0 ? max(face, -d) : (ax < ex ? max(hang, -24.0) : -d))
  let e = length(vec2(ax - 0.97 * ex, l.y - (h - 2.0)))
  return vec2(sd, e)
}
const lodgeLight = (q: vec2, x: number, w: number, h: number): number => {
  let l = vec2(q.x - x, q.y - FLOOR)
  let g = glowAt(vec2(abs(l.x), l.y), w * 0.29, h - 27.0, 44.0, 0.34)
  let ex = w * 0.5 + 9.0
  for (let n = 0; n < 9; n++) {
    let i = (n)
    g = max(g, glowAt(l, (i - 4.0) * (ex - 8.0) / 4.0, h - 10.5 - 1.5 * cos((i - 4.0) * 3.14159), 9.0, 0.3))
  }
  return g
}
const nearer = (a: vec2, b: vec2): vec2 => {
  return vec2(abs(b.x) < abs(a.x) ? b.x : a.x, min(a.y, b.y))
}

// ── 가로등·말뚝 ──
const lampColor = (dst: vec4, q: vec2, x: number): vec4 => {
  let l = vec2(q.x - x, q.y - FLOOR)
  let c = vec4(put(dst, DARK, cov(sdBox(vec2(l - vec2(0.0, 50.0)), vec2(2.5, 54.0), 0.0))))
  c = vec4(put(c, DARK, cov(box(l, 0.0, 99.0, 5.0, 2.0, 1.0))))
  c = vec4(put(c, DARK, cov(sdBox(vec2(l - vec2(0.0, 113.0)), vec2(9.0, 11.0), 4.0))))
  c = vec4(put(c, vec3(mix(vec3(1.0, 0.8, 0.42), vec3(1.0, 0.95, 0.7), clamp(1.0 - length(l - vec2(0.0, 113.0)) / 9.0, 0.0, 1.0))), cov(sdBox(vec2(l - vec2(0.0, 113.0)), vec2(6.0, 8.0), 3.0))))
  c = vec4(put(c, DARK, cov(sdIso(vec2(l.x, 131.0 - l.y), 11.0, 7.0))))
  c = vec4(put(c, SNOW, cov(sdBox(vec2(l - vec2(0.0, 127.5)), vec2(11.5, 3.2), 3.2))))
  return c
}
const lampCover = (q: vec2, x: number): number => {
  let l = vec2(q.x - x, q.y - FLOOR)
  return cov(min(sdBox(vec2(l - vec2(0.0, 50.0)), vec2(2.5, 54.0), 0.0), sdBox(vec2(l - vec2(0.0, 116.0)), vec2(11.5, 15.0), 4.0)))
}
const stakeColor = (dst: vec4, q: vec2, x: number): vec4 => {
  let l = vec2(q.x - x, q.y - FLOOR)
  let body = cov(sdBox(vec2(l - vec2(0.0, (MAXD + 22.0) * 0.5)), vec2(5.0, (MAXD + 30.0) * 0.5), 3.0))
  let c = vec4(put(dst, vec3(vec3(0.541, 0.384, 0.259) * (1.0 - 0.12 * step(0.0, l.x - 1.5))), body))
  let k = (l.y - 8.0) / (MAXD * 0.25)
  let tick = step(abs(l.y - 8.0 - floor(k + 0.5) * MAXD * 0.25), 1.5) * step(0.5, k) * step(k, 4.5)
  c = vec4(put(c, vec3(mix(vec3(0.949, 0.902, 0.816), vec3(0.886, 0.341, 0.298), step(3.5, k))), body * tick))
  c = vec4(put(c, SNOW, cov(box(l, 0.0, MAXD + 27.0, 6.0, 3.0, 3.0))))
  return c
}
const stakeCover = (q: vec2, x: number): number => {
  let l = vec2(q.x - x, q.y - FLOOR)
  return cov(sdBox(vec2(l - vec2(0.0, (MAXD + 22.0) * 0.5)), vec2(5.0, (MAXD + 30.0) * 0.5), 3.0))
}

// ── 양쪽 여백의 마을 (q = 글 열 가장자리에서 바깥쪽 거리, 바닥에서 높이) ──
const G1 = vec3(0.122, 0.353, 0.314)
const G2 = vec3(0.137, 0.388, 0.337)
const RED = vec3(0.76, 0.29, 0.25)
const PERI = vec3(0.40, 0.50, 0.77)
const WOOD = vec3(0.62, 0.41, 0.27)
const SAGE = vec3(0.40, 0.56, 0.46)
const ROSE = vec3(0.72, 0.36, 0.48)
const groupColor = (q: vec2, side: number): vec4 => {
  let c = vec4(0.0)
  if (side < 0.5) {
    c = vec4(pineColor(c, q, vec2(322.0, FLOOR - 2.0), 1.5, G1))
    c = vec4(pineColor(c, q, vec2(380.0, FLOOR - 4.0), 1.0, G2))
    c = vec4(cottage(c, q, 440.0, 70.0, 98.0, 56.0, SAGE, 2.0))
    c = vec4(cottage(c, q, 208.0, 100.0, 76.0, 64.0, RED, 1.0))
    c = vec4(stakeColor(c, q, 284.0))
    c = vec4(pineColor(c, q, vec2(116.0, FLOOR - 2.0), 1.15, G2))
    c = vec4(lampColor(c, q, 16.0))
  } else {
    c = vec4(pineColor(c, q, vec2(214.0, FLOOR - 4.0), 0.95, G2))
    c = vec4(cottage(c, q, 448.0, 88.0, 70.0, 60.0, ROSE, 1.0))
    c = vec4(lodge(c, q, 284.0, 108.0, 58.0, 40.0, WOOD))
    c = vec4(cottage(c, q, 160.0, 76.0, 104.0, 58.0, PERI, 2.0))
    c = vec4(pineColor(c, q, vec2(372.0, FLOOR - 2.0), 1.3, G1))
    c = vec4(lampColor(c, q, 12.0))
  }
  return c
}
// (지붕 눈 거리, 불빛, 나무 눈, 처마 방울 거리)
const groupFields = (q: vec2, side: number): vec4 => {
  let rf = vec2(24.0, 24.0)
  let light = 0.0
  let cap = 1.0
  let front = 0.0
  if (side < 0.5) {
    cap = pineCap(cap, q, vec2(322.0, FLOOR - 2.0), 1.5)
    cap = pineCap(cap, q, vec2(380.0, FLOOR - 4.0), 1.0)
    cap = mix(cap, 1.0, max(cottageCover(q, 440.0, 70.0, 98.0, 56.0), cottageCover(q, 208.0, 100.0, 76.0, 64.0)))
    rf = vec2(nearer(vec2(cottageRoof(q, 440.0, 70.0, 98.0, 56.0)), vec2(cottageRoof(q, 208.0, 100.0, 76.0, 64.0))))
    light = max(cottageLight(q, 440.0, 70.0, 98.0, 56.0, 2.0), cottageLight(q, 208.0, 100.0, 76.0, 64.0, 1.0))
    front = max(pineCover(q, vec2(116.0, FLOOR - 2.0), 1.15), max(stakeCover(q, 284.0), lampCover(q, 16.0)))
    cap = mix(cap, 1.0, max(stakeCover(q, 284.0), lampCover(q, 16.0)))
    cap = pineCap(cap, q, vec2(116.0, FLOOR - 2.0), 1.15)
  } else {
    cap = pineCap(cap, q, vec2(214.0, FLOOR - 4.0), 0.95)
    cap = mix(cap, 1.0, max(max(cottageCover(q, 448.0, 88.0, 70.0, 60.0), lodgeCover(q, 284.0, 108.0, 58.0, 40.0)), cottageCover(q, 160.0, 76.0, 104.0, 58.0)))
    rf = vec2(nearer(vec2(nearer(vec2(cottageRoof(q, 448.0, 88.0, 70.0, 60.0)), vec2(lodgeRoof(q, 284.0, 108.0, 58.0, 40.0)))), vec2(cottageRoof(q, 160.0, 76.0, 104.0, 58.0))))
    light = max(max(cottageLight(q, 448.0, 88.0, 70.0, 60.0, 1.0), lodgeLight(q, 284.0, 108.0, 58.0)), cottageLight(q, 160.0, 76.0, 104.0, 58.0, 2.0))
    front = max(pineCover(q, vec2(372.0, FLOOR - 2.0), 1.3), lampCover(q, 12.0))
    cap = mix(cap, 1.0, lampCover(q, 12.0))
    cap = pineCap(cap, q, vec2(372.0, FLOOR - 2.0), 1.3)
  }
  rf = vec2(mix(rf, vec2(24.0, 24.0), front))
  return vec4(clamp(0.5 + rf.x / 48.0, 0.0, 1.0), clamp(light, 0.0, 1.0), clamp(cap, 0.0, 1.0), clamp(rf.y / 24.0, 0.0, 1.0))
}

// ── 눈 위에 서는 것: 눈사람, 불빛 트리 (l = 발밑 기준) ──
const snowmanColor = (l: vec2): vec4 => {
  let c = vec4(0.0)
  let brown = vec3(0.353, 0.239, 0.18)
  c = vec4(put(c, brown, cov(sdSeg(l, vec2(-19.0, 28.0), vec2(-36.0, 42.0)) - 1.25)))
  c = vec4(put(c, brown, cov(sdSeg(l, vec2(19.0, 28.0), vec2(36.0, 44.0)) - 1.25)))
  let ball = length(l - vec2(0.0, 20.0)) - 22.0
  c = vec4(put(c, vec3(0.969, 0.98, 1.0), cov(ball)))
  c = vec4(put(c, vec3(0.969, 0.98, 1.0), cov(length(l - vec2(0.0, 52.0)) - 15.0)))
  c = vec4(put(c, vec3(0.588, 0.667, 0.863), 0.35 * cov(max(ball, 21.0 - length(l - vec2(-6.0, 26.0))))))
  let red = vec3(0.839, 0.271, 0.235)
  c = vec4(put(c, red, cov(sdBox(vec2(l - vec2(0.0, 38.5)), vec2(15.0, 3.5), 3.5))))
  c = vec4(put(c, red, cov(sdBox(vec2(l - vec2(9.5, 31.0)), vec2(3.5, 9.0), 3.0))))
  c = vec4(put(c, DARK, cov(length(vec2(abs(l.x) - 5.0, l.y - 56.0)) - 2.0)))
  c = vec4(put(c, vec3(1.0, 0.604, 0.235), cov(sdIso(vec2(l.y - 49.5, 12.0 - l.x), 2.5, 12.0))))
  c = vec4(put(c, DARK, cov(sdBox(vec2(l - vec2(0.0, 67.5)), vec2(12.0, 2.5), 2.0))))
  c = vec4(put(c, DARK, cov(sdBox(vec2(l - vec2(0.0, 76.0)), vec2(8.0, 8.0), 3.0))))
  return c
}
const TS = 1.5         // 트리 크기
const TK = 0.882       // TS / 1.7
const treeColor = (l: vec2): vec4 => {
  let c = vec4(pineColor(vec4(0.0), l, vec2(0.0), TS, vec3(0.165, 0.478, 0.361)))
  let cap = pineCap(1.0, l, vec2(0.0), TS)
  c = vec4(put(c, SNOW, smoothstep(0.31, 0.25, cap)))
  for (let n = 0; n < 16; n++) {
    let i = (n)
    let t = i / 15.0
    let b = vec2(sin(i * 2.4) * ((1.0 - t) * 44.0 + 4.0) * TK, (20.0 + t * 118.0) * TK)
    c = vec4(put(c, vec3(bulbColor(i)), cov(length(l - b) - 3.4 * TK)))
  }
  c = vec4(put(c, vec3(1.0, 0.886, 0.478), cov(sdStar(vec2(l - vec2(0.0, 156.0 * TK)), 12.0 * TK, 0.42))))
  // 선물 상자
  let g1 = sdBox(vec2(l - vec2(-24.0, 13.0)), vec2(9.0, 7.5), 1.5)
  c = vec4(put(c, vec3(0.84, 0.27, 0.25), cov(g1)))
  c = vec4(put(c, vec3(1.0, 0.86, 0.45), cov(max(g1, min(abs(l.x + 24.0), abs(l.y - 13.0)) - 1.4))))
  let g2 = sdBox(vec2(l - vec2(22.0, 11.5)), vec2(7.5, 6.0), 1.5)
  c = vec4(put(c, vec3(0.33, 0.52, 0.82), cov(g2)))
  c = vec4(put(c, TRIM, cov(max(g2, abs(l.x - 22.0) - 1.3))))
  return c
}
const treeLight = (l: vec2): number => {
  let g = 0.55 * max(0.0, 1.0 - length(l - vec2(0.0, 156.0 * TK)) / (40.0 * TK))
  for (let n = 0; n < 16; n++) {
    let i = (n)
    let t = i / 15.0
    let b = vec2(sin(i * 2.4) * ((1.0 - t) * 44.0 + 4.0) * TK, (20.0 + t * 118.0) * TK)
    g = max(g, 0.35 * max(0.0, 1.0 - length(l - b) / (16.0 * TK)))
  }
  return g
}

// ── 뒤 풍경: 언덕, 전나무 그림자, 작은 집 (화면 좌표) ──
const farHouse = (dst: vec4, l: vec2, k: number): vec4 => {
  let h1 = hash(k * 3.1 + 1.0)
  let h2 = hash(k * 7.7 + 2.0)
  let h3 = hash(k * 5.3 + 3.0)
  let chapel = step(0.78, hash(k * 11.3 + 4.0))
  let w = mix(38.0 + 16.0 * h1, 30.0, chapel)
  let h = mix(26.0 + 10.0 * h2, 44.0, chapel)
  let rh = mix(24.0 + 9.0 * h3, 50.0, chapel)
  let ex = w * 0.5 + mix(9.0, 5.0, chapel)
  let body = vec3(mix(vec3(0.29, 0.33, 0.55), vec3(0.40, 0.33, 0.52), h2))
  let c = vec4(put(dst, vec3(0.231, 0.247, 0.4), cov(box(l, w * 0.26, h + rh * 0.45, 4.5, rh * 0.3, 0.0)) * (1.0 - chapel)))
  c = vec4(put(c, vec3(body * (0.9 + 0.14 * clamp(l.y / h, 0.0, 1.0))), cov(box(l, 0.0, (h - 4.0) * 0.5, w * 0.5, (h + 4.0) * 0.5, 4.0))))
  let tri = sdIso(vec2(l.x, h + rh - l.y), ex, rh + 2.0)
  c = vec4(put(c, vec3(0.173, 0.2, 0.369), cov(tri - 3.0)))
  // 지붕 눈: 위쪽을 물결 모양으로 덮는다
  let capLine = (h + rh) - (rh + 2.0) * (0.5 + 0.12 * h1) + 2.2 * sin(l.x * 0.55 + k)
  let edge = min(sdSeg(l, vec2(-ex, h - 2.0), vec2(0.0, h + rh)), sdSeg(l, vec2(0.0, h + rh), vec2(ex, h - 2.0))) - 3.2
  c = vec4(put(c, vec3(0.9, 0.93, 1.0), cov(min(max(tri - 3.0, capLine - l.y), edge))))
  let two = step(0.5, h1) * (1.0 - chapel)
  let wl = vec2(abs(l.x) - w * 0.22 * two, l.y - h * mix(0.52, 0.56, chapel))
  let wh = vec2(mix(vec2(5.2, 6.0), vec2(4.2, 9.0), chapel))
  c = vec4(put(c, vec3(mix(WIN, body, step(min(abs(wl.x), abs(wl.y)), 0.7) * (1.0 - chapel))), cov(sdBox(wl, wh, mix(2.0, 4.2, chapel)))))
  let glow = 0.24 * max(0.0, 1.0 - length(wl) / 26.0)
  return vec4(min(c.rgb + WARM * glow * c.a, vec3(1.0)), c.a)
}
const backAt = (P: vec2): vec4 => {
  let c = vec4(0.0)
  let h1 = 190.0 + 26.0 * sin(P.x * 0.0042 + 0.4) + 13.0 * sin(P.x * 0.00966 + 0.8)
  c = vec4(put(c, vec3(mix(vec3(0.19, 0.26, 0.47), vec3(0.14, 0.2, 0.39), smoothstep(0.0, 26.0, h1 - P.y))), smoothstep(-1.0, 1.0, h1 - P.y)))
  for (let n = 0; n < 3; n++) {
    let i = floor(P.x / 47.0) + (n) - 1.0
    let px = (i + 0.5 + (hash(i * 4.1 + 6.0) - 0.5) * 0.6) * 47.0
    c = vec4(pineColor(c, P, vec2(px, FLOOR + 96.0 + 12.0 * hash(i * 6.7 + 1.0)), 0.55 + 0.35 * hash(i * 8.3 + 5.0), vec3(0.115, 0.17, 0.36)))
  }
  let h2 = 148.0 + 20.0 * sin(P.x * 0.0061 + 2.1) + 10.0 * sin(P.x * 0.01403 + 4.2)
  c = vec4(put(c, vec3(mix(vec3(0.26, 0.34, 0.57), vec3(0.2, 0.27, 0.48), smoothstep(0.0, 22.0, h2 - P.y))), smoothstep(-1.0, 1.0, h2 - P.y)))
  for (let n = 0; n < 3; n++) {
    let i = floor(P.x / 61.0) + (n) - 1.0
    let px = (i + 0.5 + (hash(i * 3.7 + 1.0) - 0.5) * 0.5) * 61.0
    c = vec4(pineColor(c, P, vec2(px, FLOOR + 56.0 + 14.0 * hash(i * 5.3)), 0.8 + 0.5 * hash(i * 9.1 + 2.0), vec3(0.086, 0.133, 0.298)))
  }
  let xc = P.x - size.x * 0.5
  let hi = floor(xc / 112.0 + 0.5)
  c = vec4(farHouse(c, vec2(xc - hi * 112.0 - (hash(hi * 2.3 + 7.0) - 0.5) * 36.0, P.y - (FLOOR + 44.0 + 6.0 * hash(hi * 1.7 + 3.0))), hi))
  let h3 = FLOOR + 34.0 + 8.0 * sin(P.x * 0.008 + 1.0) + 4.0 * sin(P.x * 0.0184 + 2.0)
  c = vec4(put(c, vec3(mix(vec3(0.74, 0.8, 0.94), vec3(0.62, 0.69, 0.88), smoothstep(0.0, 14.0, h3 - P.y))), smoothstep(-1.0, 1.0, h3 - P.y)))
  return c
}

const marginOf = (x: number): number => {
  let known = step(0.001, composer.z - composer.x)
  let middle = mix(0.5, (composer.x + composer.z) * 0.5, known) * size.x
  let half_ = mix(392.0, (composer.z - composer.x) * 0.5 * size.x + 24.0, known)
  return smoothstep(half_ - 70.0, half_ + 90.0, abs(x - middle))
}
const snowTop = (x: number): number => {
  return FLOOR + 8.0 + clamp(v.level, 0.0, 1.0) * MAXD - 5.0 * sin(x * 0.011 + 1.0) - 3.0 * sin(x * 0.029)
}
const flake = (P: vec2, S: number, r: number, a: number, speed: number, seed: number): number => {
  let g = vec2(P.x, P.y + time * speed)
  let ci = vec2(floor(g / S))
  let h = hash(ci.x * 17.3 + ci.y * 131.1 + seed)
  let h2 = hash(h * 57.0 + 1.0)
  let c = vec2((ci + vec2(0.2 + 0.6 * h, 0.2 + 0.6 * h2)) * S + vec2(sin(time * 0.6 + h * 6.28) * S * 0.06, 0.0))
  return smoothstep(r + 0.6, r - 0.6, length(g - c)) * a
}

// ── 한 번만 굽는 그림 ────────────────────────────────────────
// 마을은 움직이지 않으므로 처음(그리고 창 크기가 바뀔 때)만 그려 두고, 화면에서는 꺼내 쓴다.
// 판 하나에 넷을 담는다 (1칸 = 0.5pt): 위 절반 왼쪽 = 왼쪽 마을, 위 절반 오른쪽 = 오른쪽 마을,
// 아래 절반 = 눈사람과 트리. 마을 칸은 가로 512pt × 세로 256pt (높이 Y0부터).
const town: Buffer = buffer({ size: [2048, 1024], filter: 'linear', wrap: 'clamp', once: true }, p => {
  const a = vec2(p.uv.x * 1024, p.uv.y * 512)

  if (a.y >= 256) {
    const side = step(512, a.x)

    return groupColor(vec2(a.x - 512 * side, a.y - 256 + Y0), side)
  }
  if (a.x < 104) {
    return snowmanColor(vec2(a.x - 48, a.y - 8))
  }

  return treeColor(vec2(a.x - 176, a.y - 12))
})
// 같은 자리의 값들: (지붕 눈 거리, 불빛, 나무 눈, 처마 눈 방울 거리).
// 눈 두께는 사용량에 따라 변하므로 그림이 아니라 "거리"를 구워 두고 화면에서 문턱만 바꾼다.
const fields: Buffer = buffer({ size: [2048, 1024], filter: 'linear', wrap: 'clamp', once: true }, p => {
  const a = vec2(p.uv.x * 1024, p.uv.y * 512)

  if (a.y >= 256) {
    const side = step(512, a.x)

    return groupFields(vec2(a.x - 512 * side, a.y - 256 + Y0), side)
  }
  if (a.x < 104) {
    return vec4(1, 0, 1, 1)
  }

  return vec4(1, treeLight(vec2(a.x - 176, a.y - 12)), 1, 1)
})
// 뒤 풍경: 가로는 화면 폭 그대로, 세로는 바닥부터 256pt
const back: Buffer = buffer({ size: [2048, 512], filter: 'linear', wrap: 'clamp', once: true }, p =>
  backAt(vec2(p.uv.x * size.x, p.uv.y * 256)),
)

// ── 화면 ────────────────────────────────────────────────────
const village = picture(p => {
  const x = p.point.x
  const y = p.point.y
  const known = step(0.001, composer.z - composer.x)
  const leftEdge = mix(size.x * 0.5 - 392, composer.x * size.x, known)
  const rightEdge = mix(size.x * 0.5 + 392, composer.z * size.x, known)
  const quiet = mix(0.3, 1, marginOf(x))
  const lv = clamp(v.level, 0, 1)

  // 하늘: 위는 검푸르고 지평선 쪽이 밝다
  const st = 1 - y / size.y
  let col =
    st < 0.6
      ? mix(vec3(0.027, 0.043, 0.125), vec3(0.067, 0.102, 0.251), st / 0.6)
      : mix(vec3(0.067, 0.102, 0.251), vec3(0.114, 0.165, 0.361), (st - 0.6) / 0.4)

  // 별: 90pt 칸마다 하나, 천천히 깜빡인다. 글 열 위는 옅게
  const ci = vec2(floor(x / 90), floor(y / 90))
  const s1 = hash(ci.x * 7.13 + ci.y * 113.7)
  const s2 = hash(s1 * 91.7 + 3)
  const s3 = hash(s1 * 47.3 + 9)
  const sp = vec2((ci.x + 0.15 + 0.7 * s2) * 90, (ci.y + 0.15 + 0.7 * s3) * 90)
  const sr = 0.6 + 1.1 * hash(s1 * 13.1)
  const star =
    smoothstep(sr + 0.5, sr - 0.5, length(p.point - sp)) *
    (0.35 + 0.5 * s3) *
    (0.75 + 0.25 * sin(time * (1 + s2) + s1 * 40)) *
    step(size.y * 0.38, y) *
    quiet

  col = mix(col, vec3(1, 0.957, 0.839), star)

  // 십자로 반짝이는 큰 별 몇 개
  const gi = vec2(floor(x / 250), floor(y / 250))
  const g1 = hash(gi.x * 5.7 + gi.y * 91.3 + 2)
  const g2 = hash(g1 * 37.1 + 1)
  const gp = vec2(abs(x - (gi.x + 0.2 + 0.6 * g1) * 250), abs(y - (gi.y + 0.2 + 0.6 * g2) * 250))
  const glint =
    exp(-gp.x * gp.y * 0.9) *
    exp(-(gp.x + gp.y) * 0.3) *
    (0.55 + 0.45 * sin(time * (0.8 + g1) + g2 * 30)) *
    step(size.y * 0.45, y) *
    quiet

  col = vec3(col + vec3(1, 0.96, 0.86) * glint * 0.9)
  col = vec3(col + vec3(0.1, 0.13, 0.26) * exp(-max(y - 150, 0) / 170) * 0.55)

  // 달: 오른쪽 여백 가운데
  const ml = vec2(x - (rightEdge + (size.x - rightEdge) * 0.5), y - (size.y - 120))
  const md = length(ml)

  col = vec3(col + vec3(1, 0.941, 0.745) * 0.28 * clamp(1 - (md - 20) / 130, 0, 1))
  col = mix(col, vec3(1, 0.953, 0.788), cov(md - 44))

  const crater = max(max(cov(disc(ml, -14, 10, 9)), cov(disc(ml, 12, -8, 6))), cov(disc(ml, -4, -18, 4)))

  col = mix(col, vec3(0.902, 0.804, 0.549), 0.5 * crater * cov(md - 44))

  // 뒤 풍경
  const bk = vec4(back.sample(vec2(x / size.x, clamp(y, 0.25, 255.75) / 256)) * step(y, 256))

  col = vec3(col * (1 - bk.a) + bk.rgb)

  // 양쪽 마을: d = 글 열 가장자리에서 바깥쪽으로 잰 거리
  const dr = x - rightEdge
  const side = step(0, dr)
  const d = mix(leftEdge - x, dr, side)
  const valid = step(0, d) * step(d, 512) * step(Y0, y) * step(y, Y0 + 256)
  const q = vec2(d, y)
  const guv = vec2((clamp(d, 0.5, 511.5) + 512 * side) / 1024, (clamp(y - Y0, 0.5, 255.5) + 256) / 512)
  const tw = vec4(town.sample(guv) * valid)
  const f = mix(vec4(1, 0, 1, 1), fields.sample(guv), valid)

  col = vec3(col * (1 - tw.a) + tw.rgb)

  // 지붕 눈과 나무 눈: 사용량만큼 두꺼워진다. 밑면은 푸르게 그늘진다
  const cap = 7 + 18 * lv
  const sd = (f.r - 0.5) * 48
  const roofSnow =
    smoothstep(-0.2 * cap - 0.7, -0.2 * cap + 0.7, sd) * smoothstep(0.8 * cap + 0.7, 0.8 * cap - 0.7, sd)
  const drip = smoothstep(0.42 * cap + 0.7, 0.42 * cap - 0.7, f.a * 24)
  const capK = 0.34 + 0.3 * lv
  const white = max(max(roofSnow, drip), smoothstep(capK + 0.03, capK - 0.03, f.b))
  const lit = max(smoothstep(-0.2 * cap, 0.3 * cap, sd), step(0.999, f.r))

  col = mix(col, mix(vec3(0.76, 0.83, 0.97), SNOW, lit), white)

  // 창·전구·가로등 불빛. 가로등 빛은 글 열 안쪽까지 번지므로 여기서 직접 계산한다
  const lampG =
    0.4 * max(0, 1 - length(vec2(leftEdge - x - 16, y - FLOOR - 113)) / 80) +
    0.4 * max(0, 1 - length(vec2(dr - 12, y - FLOOR - 113)) / 80)
  const light = f.g + lampG

  col = vec3(col + WARM * light * (0.93 + 0.07 * sin(time * 1.3 + d * 0.05)))

  // 주간 리본: 왼쪽 말뚝에, 주간 사용량 높이로
  const wk = clamp(v.week, 0, 1)
  const rl = vec2(d - 284, y - (FLOOR + 8 + MAXD * wk))
  const ribbon = max(
    max(max(5 - rl.x, rl.x - 24), max(rl.y - (5 - (rl.x - 5) * 0.158), -5 - (rl.x - 5) * 0.105 - rl.y)),
    rl.x - 17 - 1.55 * abs(rl.y + 2),
  )

  col = mix(col, vec3(0.886, 0.341, 0.298), cov(ribbon) * (1 - side) * step(0.005, wk))

  // 굴뚝 연기: 가장 가까운 굴뚝 하나에서 여섯 덩이가 올라가며 옅어진다
  const ch =
    side < 0.5
      ? d < 345
        ? vec2(235, FLOOR + chimTop(100, 76, 64))
        : vec2(458.9, FLOOR + chimTop(70, 98, 56))
      : d < 220
        ? vec2(180.5, FLOOR + chimTop(76, 104, 58))
        : d < 365
          ? vec2(262.4, FLOOR + 123)
          : vec2(471.8, FLOOR + chimTop(88, 70, 60))
  const dir = side * 2 - 1
  let smoke = 0

  for (let n = 0; n < 6; n++) {
    const u = fract(time * 0.07 + n / 6)
    const pc = vec2(ch.x + dir * (38 * u * u + 6 * sin(u * 7 + n * 2.1)), ch.y + 4 + 96 * u)
    const r = 5 + 18 * u

    smoke = max(smoke, smoothstep(r, r * 0.45, length(q - pc)) * 0.3 * (1 - u) * smoothstep(0, 0.12, u))
  }
  col = mix(col, vec3(0.863, 0.894, 0.98), smoke * step(0, d))

  // 쌓인 눈: 윗선이 밝고, 물결 그늘과 반짝임이 있다. 묻힌 창은 눈 밑에서 주황빛으로 비친다
  const top = snowTop(x)
  const ground = smoothstep(-0.7, 0.7, top - y)
  let snowC = mix(vec3(0.933, 0.953, 1), vec3(0.71, 0.769, 0.918), clamp(1 - y / (FLOOR + 8 + lv * MAXD), 0, 1))
  const buried = clamp(light / 0.36, 0, 1)

  snowC = mix(snowC, vec3(0.8, 0.86, 0.98), 0.35 * (0.5 + 0.5 * sin(x * 0.021 + y * 0.09 + 1.3)))
  snowC = mix(snowC, vec3(1), 0.6 * smoothstep(5, 0, top - y))

  const ki = vec2(floor(x / 26), floor(y / 26))
  const k1 = hash(ki.x * 9.1 + ki.y * 57.3)
  const k2 = hash(k1 * 21 + 4)
  const kp = vec2((ki.x + 0.2 + 0.6 * k1) * 26, (ki.y + 0.2 + 0.6 * k2) * 26)
  const spark =
    smoothstep(1.4, 0.3, length(p.point - kp)) * step(0.55, k2) * (0.5 + 0.5 * sin(time * (1 + k1 * 2) + k2 * 40))

  snowC = mix(snowC, vec3(1), spark * 0.8)
  snowC = mix(snowC, vec3(1, 0.69, 0.33), buried * buried * 0.5)
  col = mix(col, snowC, ground)

  // 눈 위에 서는 것: 눈사람(왼쪽), 불빛 트리(오른쪽). 눈이 쌓이면 같이 올라간다
  const xs = leftEdge - 60
  const sl = vec2(x - xs, y - (snowTop(xs) - 4))
  const xt = rightEdge + 58
  const tl = vec2(x - xt, y - (snowTop(xt) - 6))
  const onMan = step(abs(sl.x), 46) * step(-6, sl.y) * step(sl.y, 118)
  const onTree = step(abs(tl.x), 62) * step(-10, tl.y) * step(tl.y, 194)
  const suv = mix(vec2((tl.x + 176) / 1024, (tl.y + 12) / 512), vec2((sl.x + 48) / 1024, (sl.y + 8) / 512), onMan)
  const sprite = vec4(town.sample(suv) * max(onMan, onTree))
  const bulbs = fields.sample(suv).g * onTree

  col = vec3(col * (1 - sprite.a) + sprite.rgb)
  col = vec3(col + vec3(1, 0.863, 0.588) * bulbs * (0.78 + 0.22 * sin(time * 2 + tl.y * 0.04)))

  // 내리는 눈 세 겹: 가까운 눈이 크고 빠르다. 글 열 위는 옅게
  const fl = max(
    max(flake(p.point, 93, 1.2, 0.5, 18, 1), flake(p.point, 120, 2.1, 0.7, 30, 2)),
    flake(p.point, 180, 3.4, 0.9, 46, 3),
  )

  col = mix(col, vec3(1), fl * quiet)

  return vec4(col, 1)
})

export default shader({ fps: 30, passes: [town, fields, back, village] })
