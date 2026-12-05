import {
  PI,
  abs,
  atan,
  buffer,
  clamp,
  composer,
  cos,
  dot,
  dt,
  exp,
  first,
  floor,
  fract,
  fresh,
  length,
  normalize,
  max,
  min,
  mix,
  mod,
  picture,
  pointer,
  pointerCount,
  pointers,
  pow,
  px,
  shader,
  shapes,
  sign,
  sin,
  size,
  sqrt,
  smoothstep,
  step,
  tanh,
  time,
  values,
  vec2,
  vec3,
  vec4,
} from 'claude-code/shader'
import type { Buffer } from 'claude-code/shader'

// level: 5시간 사용량, week: 주간 사용량 (둘 다 0~1, 모드가 넣어 줌)
const v = values({ level: [0, 1], week: [0, 1] })

// ── 수조 물리 ────────────────────────────────────────────────
// 수면을 수조의 고유 진동(모드) 48개의 합으로 푼다. 모드 m은 cos(mπx/폭) 모양이고,
// 진동수는 물결의 분산 관계 ω = √(g·k·tanh(k·깊이))를 따른다:
// 긴 물결은 빠르고 짧은 물결은 느리다. 양 끝 벽에서는 저절로 반사된다.
const MODES = 48
const G = 9810 // 중력 (pt/s²) — 1pt를 1mm로 본 수조
const PRESS = 16 // 손가락이 누르는 깊이 (pt)
const FINGER = 26 // 손가락 폭 (pt)
const CHOP = 0.75 // 물마루를 뾰족하게 모으는 정도 (Gerstner)

const depthOf = (): number => max(clamp(v.level, 0.03, 1) * size.y, 30)
const FLOOR = 30 // 모래 바닥 높이 (pt)
const hash = (n: number): number => fract(sin(n * 12.9898) * 43758.5453)

// ── 기포 ────────────────────────────────────────────────────
// 바닥 5곳에서 가끔(한 번에 반쯤) 기포 3개가 올라온다. 시간만으로 정해지므로 어디서 불러도 같은 자리.
// 돌려주는 값: (x, y, 반지름, 살아 있으면 1)
const STREAMS = 5
// 기포 줄기의 x: 황금비 간격이라 서로 겹치지 않는다
const streamX = (j: number): number => (0.06 + 0.88 * fract(0.13 + j * 0.618)) * size.x
const bubble = (j: number, b: number): vec4 => {
  const period = 7 + 6 * hash(j * 3.9 + 2)
  const clock = time + period * hash(j * 5.1 + 4)
  const round = floor(clock / period)
  const since = clock - round * period - b * 0.35
  const r = 2.2 + 1.8 * hash(round * 0.7 + j * 3.1 + b * 11.3)
  const sx = streamX(j)
  const on = step(0.5, hash(round * 1.37 + j * 9.1)) * step(0, since)

  return vec4(sx + sin(since * 5 + b * 2 + j) * 3, FLOOR + 2 + since * (50 + 12 * r), r, on)
}

// ── 물고기 ──────────────────────────────────────────────────
const FISH = 4
const FISH0 = MODES + 1 // 물고기 칸이 시작하는 자리

// 가운데 글 열의 왼쪽·오른쪽 끝 (pt). 앱이 입력창을 재기 전엔 가운데 784pt.
const columnEdges = (): vec2 => {
  const known = step(0.001, composer.z - composer.x)

  return vec2(mix(size.x * 0.5 - 392, composer.x * size.x, known), mix(size.x * 0.5 + 392, composer.z * size.x, known))
}

// 칸 0~47: 모드 (r 진폭, g 속도, b 잔물결 위상, a 진폭 합계)
// 칸 48: 왼쪽 여백에 떠 있는 유리 큐브 (r 높이, g 속도, b 기울기, a 기울기 속도)
// 칸 49~52: 물고기 (r x, g y, b 가로 속도, a 세로 속도)
const modes: Buffer = buffer({ size: [FISH0 + FISH, 1], float: 32, filter: 'nearest', wrap: 'clamp' }, p => {
  const i = p.cell.x
  const me = modes.at(p.cell)
  const h = clamp(dt, 0, 0.05)
  const width = size.x

  if (i < MODES - 0.5) {
    const m = i + 1
    const k = (m * PI) / width
    const w = sqrt(G * k * tanh(k * depthOf()))
    // 잔잔한 물결: 고요한 수조처럼 아주 작고 느리게 숨 쉰다 (m≈3에서 가장 크다).
    // 실제 물결 속도로 돌리면 가만히 있어도 젤리처럼 떨려서, 이것만은 느린 위상으로 돌린다
    const calm = 1.6 * (m / 3) * exp(1 - m / 3)

    if (first || fresh) {
      const start = fract(sin(m * 12.9898) * 43758.5453) * 2 * PI

      return vec4(0, 0, start, calm * cos(start))
    }

    // 누르는 손가락: 그 자리 수면을 PRESS만큼 눌러 놓으려는 힘. 빨리 끌면 덜 누른다
    let rest = 0

    for (const f of pointers) {
      const speed = abs(f.at.x - f.was.x) / max(dt, 1 / 120)
      const press = (f.down * (1 - step(0.12, f.gone)) * (1 - 0.5 * f.over)) / (1 + speed / 220)

      rest -= PRESS * press * (2 / width) * FINGER * 2.5066 * cos(k * f.at.x) * exp(-(k * FINGER) * (k * FINGER) * 0.5)
    }

    // 기포가 수면에 닿아 터지는 순간: 그 자리를 아주 살짝 눌러 작은 물결
    const calmTop = clamp(v.level, 0.03, 1) * size.y

    for (let j = 0; j < STREAMS; j++) {
      for (let b = 0; b < 3; b++) {
        const bb = bubble(j, b)
        const popping = bb.w * step(calmTop, bb.y + bb.z) * (1 - step(calmTop + 6, bb.y + bb.z))

        rest -= 2 * popping * (2 / width) * 8 * 2.5066 * cos(k * bb.x) * exp(-(k * 8) * (k * 8) * 0.5)
      }
    }

    // 감쇠 진동을 dt만큼 정확히 돌린다 (프레임이 튀어도 터지지 않는다)
    const fade = exp(-(0.12 + 0.0008 * m * m) * h)
    const off = me.r - rest
    const a = (off * cos(w * h) + (me.g / w) * sin(w * h)) * fade + rest
    const speedNow = (me.g * cos(w * h) - off * w * sin(w * h)) * fade
    const phase = mod(me.b + (0.25 + 0.06 * m) * h, 2 * PI)

    return vec4(a, speedNow, phase, a + calm * cos(phase))
  }

  if (i > MODES + 0.5) {
    // 물고기: 앞으로 헤엄치다 벽·바닥·수면 근처에서 돌아서고, 누르면 놀라 달아난다
    const n = i - FISH0
    const low = FLOOR + 16
    const high = max(clamp(v.level, 0.03, 1) * size.y - 22, low)

    if (first || fresh) {
      return vec4(hash(n + 1) * width, mix(low, high, hash(n + 7)), (step(0.5, hash(n + 3)) * 2 - 1) * 30, 0)
    }

    const ahead = step(0, me.b) * 2 - 1
    const cruise = vec2(ahead * (24 + 10 * sin(time * 0.4 + n * 1.7)), 9 * sin(time * 0.23 + n * 2.9))
    let vel = vec2(me.b, me.a)

    vel = vec2(vel + (cruise - vel) * min(0.6 * h, 1))
    vel = vec2(
      vel +
        vec2(
          smoothstep(90, 0, me.r) - smoothstep(width - 90, width, me.r),
          smoothstep(low + 24, low, me.g) - smoothstep(high - 24, high, me.g),
        ) *
          90 *
          h,
    )

    for (const f of pointers) {
      const away = vec2(vec2(me.r, me.g) - f.at)
      const dist = max(length(away), 1)
      const scare = f.down * (1 - smoothstep(0, 0.4, f.age)) * (1 - smoothstep(60, 260, dist))

      vel = vec2(vel + (away / dist) * 1400 * scare * h)
    }

    vel = vec2(vel * min(1, 240 / max(length(vel), 1)))

    return vec4(clamp(me.r + vel.x * h, 10, width - 10), clamp(me.g + vel.y * h, low - 4, high + 4), vel)
  }

  if (first || fresh) {
    return vec4(0, 0, 0, 0)
  }

  // 떠 있는 큐브: 수면 높이·기울기를 스프링처럼 늦게 따라간다
  const fx = columnEdges().x * 0.5
  let eta = 0
  let slope = 0

  for (let j = 0; j < MODES; j++) {
    const k = ((j + 1) * PI) / width
    const amp = modes.at(vec2(j, 0)).a

    eta += amp * cos(k * fx)
    slope -= amp * k * sin(k * fx)
  }

  const vy = me.g + (49 * (eta - me.r) - 6.3 * me.g) * h
  const va = me.a + (25 * (atan(slope, 1) * 0.8 - me.b) - 3.5 * me.a) * h

  return vec4(me.r + vy * h, vy, me.b + va * h, va)
})

// 가로 384칸에 수면 모양을 펼쳐 둔다: r 높이, g 옆으로 밀림, b 높이 기울기, a 밀림 기울기
const COLUMNS = 384
const surface: Buffer = buffer({ size: [COLUMNS, 1], float: 16, filter: 'linear', wrap: 'clamp' }, p => {
  const x0 = p.uv.x * size.x
  const depth = depthOf()
  let sum = vec4(0, 0, 0, 0)

  for (let j = 0; j < MODES; j++) {
    const k = ((j + 1) * PI) / size.x
    const lean = min(1 / tanh(k * depth), 3)
    const amp = modes.at(vec2(j, 0)).a
    const c = cos(k * x0)
    const s = sin(k * x0)

    sum = vec4(sum + vec4(amp * c, -CHOP * amp * s * lean, -amp * k * s, -CHOP * amp * k * c * lean))
  }

  return sum
})

// ── 모양 함수 ────────────────────────────────────────────────
const sdRound = (q: vec2, half: vec2, r: number): number => {
  const d = vec2(abs(q) - half + r)

  return length(max(d, 0)) + min(max(d.x, d.y), 0) - r
}
const rot = (q: vec2, a: number): vec2 => vec2(cos(a) * q.x + sin(a) * q.y, cos(a) * q.y - sin(a) * q.x)

// 유리 큐브 (가운데 기준, s배)
const cubeShape = (q: vec2, s: number): number => sdRound(q, vec2(30 * s, 30 * s), 10 * s)

// 두 모양을 부드럽게 잇기
const smin = (a: number, b: number, k: number): number => {
  const t = clamp(0.5 + (0.5 * (b - a)) / k, 0, 1)

  return mix(b, a, t) - k * t * (1 - t)
}
// 바위: 동그라미 셋을 이은 덩어리 (바닥 기준)
const rockShape = (q: vec2, s: number): number =>
  smin(
    smin(length(vec2(q - vec2(0, 8 * s))) - 34 * s, length(vec2(q - vec2(-32 * s, -2 * s))) - 22 * s, 10 * s),
    length(vec2(q - vec2(30 * s, -4 * s))) - 19 * s,
    10 * s,
  )

// 관상어 한 마리를 옆에서 본 모습. rel = 물고기 가운데에서 본 점(pt), f = 물고기 칸(x, y, 가로·세로 속도)
// 돌려주는 값: (색, 덮는 정도). 종류: 0 베타, 1 엔젤피시, 2 금붕어(류킨형), 3 구피
const fishPaint = (rel: vec2, f: vec4, j: number): vec4 => {
  const kind = mod(j, 4)
  const k0 = 1 - step(0.5, kind)
  const k1 = step(0.5, kind) * (1 - step(1.5, kind))
  const k2 = step(1.5, kind) * (1 - step(2.5, kind))
  const k3 = step(2.5, kind)
  const pick = (a: number, b: number, c: number, d: number): number => a * k0 + b * k1 + c * k2 + d * k3
  const len = pick(40, 36, 40, 26) * (1.15 + 0.25 * hash(j + 11))

  // 헤엄치는 쪽을 본다. 돌아설 땐 몸이 좁아졌다 펴진다 (옆에서 본 회전)
  const turn = clamp(f.z / 10, -1, 1)
  const facing = (step(0, turn) * 2 - 1) * max(abs(turn), 0.18)
  const pitch = clamp(atan(f.w, abs(f.z) + 1), -0.4, 0.4)
  const rx = rel.x / facing
  const lx = rx * cos(pitch) + rel.y * sin(pitch)
  const ly = rel.y * cos(pitch) - rx * sin(pitch)

  // t: 0 코끝 → 1 꼬리자루. 몸 뒤쪽일수록 크게 휘는 물결이 꼬리 쪽으로 지나간다
  const t = 0.5 - lx / len
  const swim = time * (6 + length(f.zw) * 0.05) + j * 2
  const y = ly - len * 0.07 * t * t * sin(9 * t - swim)
  const tb = clamp(t, 0, 1)
  const half = len * pick(0.19, 0.42, 0.36, 0.17) * pow(sin(PI * tb), pick(0.75, 0.6, 0.6, 0.75)) * (1 - pick(0.5, 0.35, 0.3, 0.45) * tb)
  const body = step(0, t) * step(t, 1) * smoothstep(0.8, -0.8, abs(y) - half)

  // 꼬리지느러미: 몸보다 늦게 물결이 지나가 하늘거린다. 베타는 둥글게, 엔젤·금붕어는 갈라지게, 구피는 부채꼴
  const tailLen = pick(0.75, 0.3, 0.8, 0.7)
  const s = (t - 0.95) / tailLen
  const yw = y - len * pick(0.12, 0.03, 0.12, 0.08) * s * sin(5 * s - swim * 0.7)
  const span = len * (pick(0.05, 0.04, 0.06, 0.04) + s * pick(0.45, 0.25, 0.55, 0.42))
  const aw = clamp(abs(yw) / max(span, 0.1), 0, 1)
  const tailEnd = 1 - pick(0.3, 0, 0, 0) * aw * aw
  const fork = 1 - pick(0, 0.5, 0.25, 0) * (1 - aw)
  const caudal =
    step(0, s) *
    smoothstep(0.8, -0.8, abs(yw) - span) *
    smoothstep(-0.8, 0.8, (min(tailEnd, fork) - s) * tailLen * len)

  // 등·뒷지느러미: 엔젤은 높은 삼각형, 베타는 길게 끌린다
  const flutter = 1 + 0.08 * sin(swim * 0.8 + t * 4)
  const dT = (t - pick(0.45, 0.18, 0.25, 0.45)) / (pick(1.25, 0.75, 0.6, 0.85) - pick(0.45, 0.18, 0.25, 0.45))
  const dH = len * pick(0.16, 0.6, 0.25, 0.14) * smoothstep(0, pick(0.2, 0.12, 0.2, 0.2), dT) * pow(max(1 - dT, 0), pick(0.3, 0.6, 0.7, 0.5)) * flutter
  const dorsal = step(0, dT) * step(dT, 1) * step(half - 1, y) * smoothstep(0.8, -0.8, y - half - dH)
  const aT = (t - pick(0.4, 0.3, 0.55, 0.55)) / (pick(1.15, 0.8, 0.8, 0.75) - pick(0.4, 0.3, 0.55, 0.55))
  const aH = len * pick(0.16, 0.55, 0.14, 0.08) * smoothstep(0, 0.15, aT) * pow(max(1 - aT, 0), pick(0.3, 0.6, 0.6, 0.5)) * flutter
  const anal = step(0, aT) * step(aT, 1) * step(y, 1 - half) * smoothstep(0.8, -0.8, -y - half - aH)

  // 가슴지느러미 + 엔젤의 긴 배지느러미 실
  const pec = rot(vec2((t - 0.3) * len, y + half * 0.25), 0.5 + 0.35 * sin(swim * 1.3))
  const pectoral = smoothstep(1, 0.8, length(vec2(pec.x / (len * 0.11), pec.y / (len * 0.035))))
  const fa = vec2(0.3 * len, -len * 0.3)
  const fb = vec2(0.6 * len + 3 * sin(swim * 0.6), -len * 0.95)
  const fq = vec2(vec2(t * len, y) - fa)
  const fba = vec2(fb - fa)
  const filament = k1 * smoothstep(1.2, 0.3, length(vec2(fq - fba * clamp(dot(fq, fba) / dot(fba, fba), 0, 1))))
  const fin = max(max(caudal, max(dorsal, anal)), max(pectoral, filament)) * pick(0.75, 0.55, 0.6, 0.8)

  // 몸 색
  const v = clamp(y / max(half, 0.5), -1, 1)
  const back = vec3(vec3(0.3, 0.02, 0.06) * k0 + vec3(0.55, 0.55, 0.48) * k1 + vec3(0.9, 0.32, 0.02) * k2 + vec3(0.35, 0.42, 0.38) * k3)
  const belly = vec3(vec3(0.6, 0.06, 0.1) * k0 + vec3(0.85, 0.86, 0.84) * k1 + vec3(1, 0.72, 0.38) * k2 + vec3(0.75, 0.75, 0.7) * k3)
  let skin = vec3(mix(belly, back, smoothstep(-0.4, 0.5, v)))
  const glint = pow(0.5 + 0.5 * sin(lx * 0.7 + ly * 0.5 + time * 0.8), 3)

  // 베타·구피: 비늘에 도는 푸른 광택 / 금붕어: 흰 무늬 / 엔젤: 검은 세로 줄
  skin = vec3(skin + vec3(0.1, 0.3, 0.75) * glint * (0.45 * k0 + 0.35 * k3 * smoothstep(0.7, 0.3, t)))
  skin = mix(skin, vec3(0.95, 0.93, 0.88), k2 * smoothstep(0.3, 0.45, sin(lx * 0.1 + 1.3) * sin(ly * 0.16 + lx * 0.05 + j)))
  const bars = smoothstep(0.045, 0.03, min(min(abs(t - 0.12), abs(t - 0.42)), abs(t - 0.72)))

  skin = mix(skin, vec3(0.05, 0.05, 0.06), k1 * bars * 0.85)

  // 위에서 받는 빛 + 등의 윤기 + 아가미선 + 아주 옅은 비늘
  skin = vec3(skin * (0.7 + 0.45 * (v * 0.5 + 0.5)))
  skin = vec3(skin + vec3(0.22) * exp(-((v - 0.5) * (v - 0.5)) / 0.03) * (1 - tb))
  skin = vec3(skin * (1 - 0.3 * exp((-abs(t - 0.2 - 0.04 * v * v) * len) / 1.2)))
  skin = vec3(skin * (0.94 + 0.06 * sin(lx * 0.9) * sin(ly * 0.9)))

  // 눈: 검은 눈동자, 은빛 테두리, 작은 반사점 (금붕어는 크게)
  const eye = length(vec2((t - 0.11) * len, y - half * 0.25))
  const eyeR = len * pick(0.045, 0.05, 0.065, 0.05)
  skin = mix(skin, vec3(0.8, 0.78, 0.6), smoothstep(eyeR + 0.7, eyeR - 0.3, eye))
  skin = mix(skin, vec3(0.02, 0.02, 0.03), smoothstep(eyeR * 0.75, eyeR * 0.75 - 0.8, eye))
  skin = vec3(skin + vec3(0.9) * smoothstep(0.9, 0.2, length(vec2((t - 0.11) * len + eyeR * 0.3, y - half * 0.25 - eyeR * 0.3))))

  // 지느러미 색: 밑동 → 끝으로 바뀐다. 베타 빨강→파랑, 금붕어 주황→흰, 구피 주황→보라 + 점무늬
  const edge = clamp(mix(0.5, s, step(0, s)), 0, 1)
  const finBase = vec3(vec3(0.75, 0.05, 0.1) * k0 + vec3(0.8, 0.82, 0.8) * k1 + vec3(1, 0.5, 0.12) * k2 + vec3(1, 0.45, 0.1) * k3)
  const finTip = vec3(vec3(0.15, 0.3, 0.95) * k0 + vec3(0.85, 0.87, 0.85) * k1 + vec3(1, 0.95, 0.9) * k2 + vec3(0.35, 0.3, 0.95) * k3)
  let finColor = vec3(mix(finBase, finTip, smoothstep(0.3, 0.95, edge)))
  const rays = mix(0.93 + 0.07 * sin(t * len * 0.9), 0.8 + 0.2 * sin(atan(yw, (t - 0.95) * len) * 24), caudal)

  finColor = vec3(finColor * rays * (1 - 0.6 * k3 * step(0.75, sin(lx * 0.6) * sin(yw * 0.6)) * caudal))
  finColor = mix(finColor, vec3(0.05, 0.05, 0.06), k1 * bars * 0.7)

  const cover = max(body, fin)

  return vec4(vec3((skin * body + finColor * fin * (1 - body)) / max(cover, 0.001)), cover)
}

// 유리 칠하기: 안은 어둡고 위로 갈수록 밝게, 테두리는 위왼쪽 빛을 받는 쪽이 밝게
const glassShade = (c: vec3, d: number, n: vec2, up: number): vec3 => {
  const body = smoothstep(1, -1, d)
  const edge = exp(-abs(d) / 1.5)
  const facing = max(dot(n, vec2(-0.447, 0.894)), 0)
  const inside = vec3(mix(c, vec3(c * 0.45 + vec3(0.15, 0.29, 0.31) * (0.35 + 0.65 * up)), body * 0.9))

  return vec3(inside + vec3(0.8, 0.98, 0.98) * edge * (0.18 + 0.82 * facing) * 0.8)
}

// 글이 놓이는 가운데 열에서 멀수록 1. 앱이 입력창을 재기 전엔 가운데 784pt를 열로 본다.
const marginOf = (x: number): number => {
  const known = step(0.001, composer.z - composer.x)
  const middle = mix(0.5, (composer.x + composer.z) * 0.5, known) * size.x
  const half = mix(392, (composer.z - composer.x) * 0.5 * size.x + 24, known)

  return smoothstep(half - 70, half + 90, abs(x - middle))
}

// ── 수초 ────────────────────────────────────────────────────
// 잎 한 장의 모양만 잰다. bx = 뿌리 x, a = 기운 각도, long·wide = 길이·반폭, ribbon = 리본잎이면 1
// 돌려주는 값: (덮는 정도, 폭 안에서의 자리 -1~1, 뿌리→끝 0~1, 꼬임)
const leafShape = (q: vec2, bx: number, a: number, long: number, wide: number, ribbon: number, ph: number): vec4 => {
  const reach = long * (1 - a * a * 0.5)
  const u = (q.y - (FLOOR - 4)) / max(reach, 1)
  // 넓은 잎은 바깥으로 휜다
  const bend = (1 - ribbon) * sign(a) * long * 0.14
  const side = long * a * (1 - a * a * 0.167)
  const lean = (side + 2 * u * bend) / max(reach, 1)
  // 폭: 넓은 잎은 잎자루 위로 볼록한 잎몸, 리본잎은 꼬이면서 폭이 변하고 끝이 둥글다
  const up = clamp((u - 0.12) / 0.88, 0, 1)
  const twist = 0.35 + 0.65 * abs(fract(u * 1.9 + ph) * 2 - 1)
  const tipIn = max(u - 0.9, 0) * 10
  const body = mix(wide * (1 - 0.3 * up), wide * twist, ribbon) * sqrt(max(mix(4 * up * (1 - up), 1 - tipIn * tipIn, ribbon), 0))
  const w = max(body, 0.9 * (1 - ribbon))
  const dx = q.x - bx - side * u - bend * u * u
  const cover = smoothstep(0.7, -0.7, (abs(dx) - w) * (1 - 0.3 * min(lean * lean, 1))) * step(0, u) * step(u, 1)

  return vec4(cover, clamp(dx / max(w, 0.3), -1, 1), u, twist)
}

// 수초 한 겹: 70pt마다 한 포기, 포기마다 잎 5장이 부채꼴로.
// 종류: 리본잎(길고 꼬임) · 넓은 잎(잎맥) · 붉은 잎. layer 0 = 뒷줄, 1 = 앞줄(조금 작다). off = 줄을 옆으로 미는 거리
// 맨 위에 보이는 잎 하나만 골라 마지막에 한 번 칠한다. 돌려주는 값: (색, 덮는 정도)
const CLUMP = 70
const TALLEST = 430 // 가장 긴 잎이 닿는 높이 (pt)
const plantLayer = (q: vec2, off: number, layer: number): vec4 => {
  let top = vec4(0, 0, 0, 0)
  let kindOf = vec3(0, 1, 1)
  let cover = 0
  const cell = floor((q.x - off) / CLUMP)
  const neighbor = step(0.5, fract((q.x - off) / CLUMP)) * 2 - 1

  for (let ci = 0; ci < 2; ci++) {
    const c = cell + neighbor * (1 - ci)
    const h1 = fract(c * 0.618034 + 0.31 + layer * 0.37)
    const h2 = fract(c * 0.754878 + 0.17 + layer * 0.21)
    const h3 = fract(c * 0.56984 + 0.73 + layer * 0.11)
    const bx = (c + 0.5 + (h1 - 0.5) * 0.6) * CLUMP + off
    const kind = step(0.45, h2) + step(0.85, h2)
    const ribbon = 1 - step(0.5, kind)
    const scale = mix(1, 0.72, layer)
    const long = mix(160, 320, ribbon) * scale * (0.8 + 0.4 * h3)
    const spread = mix(0.85, 0.3, ribbon)
    const wide = mix(11, 4.5, ribbon) * mix(0.6, 1, scale)

    for (let i = 0; i < 5; i++) {
      const fan = (mod(i, 2) * 2 - 1) * (1 - 0.5 * step(1.5, i) - 0.5 * step(3.5, i))
      const hi = fract(i * 0.618 + c * 0.31 + layer * 0.7)
      const leaf = leafShape(q, bx, fan * spread * (0.8 + 0.4 * hi), long * (0.75 + 0.35 * hi), wide, ribbon, hi * 3)
      const front = step(0.5, leaf.x)

      top = mix(top, leaf, front)
      kindOf = mix(kindOf, vec3(kind, long, wide), front)
      cover = max(cover, leaf.x)
    }
  }

  // 색칠: 밑동은 어둡고 끝은 밝다. 둥근 단면 음영, 리본잎의 꼬임 음영, 넓은 잎의 가운데 잎맥·곁맥, 빛이 비치는 가장자리
  const s = top.y
  const u = top.z
  const ribbon = 1 - step(0.5, kindOf.x)
  const red = step(1.5, kindOf.x)
  const base = vec3(mix(mix(vec3(0.07, 0.26, 0.09), vec3(0.05, 0.19, 0.08), ribbon), vec3(0.28, 0.07, 0.05), red))
  const tip = vec3(mix(mix(vec3(0.3, 0.56, 0.17), vec3(0.32, 0.58, 0.2), ribbon), vec3(0.75, 0.32, 0.15), red))
  let c = vec3(mix(base, tip, u))

  c = vec3(c * (0.62 + 0.38 * sqrt(max(1 - s * s, 0))) * mix(1, 0.72 + 0.28 * top.w, ribbon))
  c = vec3(
    c +
      (vec3(0.1, 0.14, 0.06) * smoothstep(0.12, 0, abs(s)) + vec3(0.04, 0.06, 0.02) * smoothstep(0.6, 1, sin(u * kindOf.y * 0.45 - abs(s) * kindOf.z * 0.5))) *
        (1 - ribbon),
  )
  c = vec3(c + tip * 0.25 * smoothstep(0.6, 1, abs(s)) * u)

  return vec4(c, cover)
}

// 수초밭은 처음 한 번만 그려 둔다 (잎 40장을 매 프레임 그리면 약한 GPU가 못 버틴다).
// 뒷줄은 어둡게 깔고 앞줄을 그 위에 얹는다. 색은 덮는 정도를 곱해 둔 값.
// 화면 아래쪽 BED pt 높이만 담는다: 가로는 화면 폭 그대로, 세로는 바닥부터.
const BED = 470
const garden: Buffer = buffer({ size: [2048, BED * 2], filter: 'linear', wrap: 'clamp', once: true }, p => {
  const q = vec2(p.uv.x * size.x, p.uv.y * BED)
  const backRow = plantLayer(q, 0, 0)
  const frontRow = plantLayer(q, 35, 1)
  const behind = vec3(mix(vec3(backRow.rgb * 0.55), vec3(0.02, 0.1, 0.1), 0.25) * backRow.a)

  return vec4(vec3(frontRow.rgb * frontRow.a + behind * (1 - frontRow.a)), frontRow.a + backRow.a * (1 - frontRow.a))
})

// 화면 x에서 본 수면: (높이 pt, 기울기, 모임 정도). 물 입자가 물마루 쪽으로 모이는 만큼
// 거꾸로 따라가 원래 자리를 찾는다 (두 번이면 충분). 모임이 1보다 작을수록 물마루가 뾰족하다.
const shapeAt = (x: number): vec4 => surface.sample(vec2(x / size.x, 0.5))
const surfaceAt = (x: number): vec3 => {
  let x0 = x - shapeAt(x).y

  x0 = x - shapeAt(x0).y

  const s = shapeAt(x0)
  const gather = 1 + s.w

  return vec3(clamp(v.level, 0.03, 1) * size.y + s.x, s.z / max(gather, 0.25), gather)
}

// ── 수조 안쪽 그림 (물이 이걸 굴절시킨다) ─────────────────────
// objL = (가운데 x, 가운데 y, 기울기 각도, 크기)
const room = (q: vec2, objL: vec4): vec3 => {
  // 뒷벽: 거의 검정, 위에서 들어오는 아주 옅은 빛 기둥
  let c = vec3(mix(vec3(0.022, 0.024, 0.029), vec3(0.045, 0.048, 0.055), q.y / size.y))
  c = vec3(c + pow(0.5 + 0.5 * sin(q.x * 0.006 + 0.8), 10) * 0.025)

  // 바닥 모래: 낮은 대비의 완만한 둔덕
  const dune = 0.5 + 0.5 * sin(q.x * 0.035 + 2 * sin(q.x * 0.009))
  const sand = vec3(mix(vec3(0.085, 0.08, 0.07), vec3(0.13, 0.12, 0.1), dune) * (0.55 + 0.45 * clamp(q.y / FLOOR, 0, 1)))
  c = mix(c, sand, smoothstep(FLOOR + 2, FLOOR - 2, q.y + 4 * sin(q.x * 0.01)))

  // 조약돌: 90pt마다 하나씩(셋 중 둘꼴), 모래에 반쯤 묻힘. 위쪽이 밝다
  const cell = floor(q.x / 90)

  if (q.y < FLOOR + 14 && hash(cell * 1.7 + 3) > 0.35) {
    const pr = 5 + 9 * hash(cell * 2.3 + 1)
    const pc = vec2((cell + 0.2 + 0.6 * hash(cell * 3.1 + 2)) * 90, FLOOR - pr * 0.3)
    const pd = length(vec2((q.x - pc.x) / 1.5, q.y - pc.y)) - pr
    const stone = vec3(mix(vec3(0.07, 0.075, 0.08), vec3(0.15, 0.14, 0.125), hash(cell * 5.3)))
    const lit = clamp(((q.y - pc.y) / pr) * 0.5 + 0.5, 0, 1)

    c = mix(c, vec3(stone * (0.9 + 1.1 * lit)), smoothstep(1, -1, pd))
  }

  // 양쪽 끝 바위
  const rs = clamp(size.y / 900, 0.8, 1.3)
  const nearLeft = step(q.x, size.x * 0.04 + 80 * rs)
  const nearRight = step(size.x * 0.955 - 70 * rs, q.x)

  if (q.y < FLOOR + 50 * rs && nearLeft + nearRight > 0.5) {
    const rd = mix(
      rockShape(vec2(size.x * 0.955 - q.x, q.y - FLOOR), rs * 0.8),
      rockShape(vec2(q.x - size.x * 0.04, q.y - FLOOR), rs),
      nearLeft,
    )
    const rockLit = clamp((q.y - FLOOR) / (60 * rs), 0, 1)
    const rock = vec3(mix(vec3(0.07, 0.08, 0.085), vec3(0.21, 0.215, 0.205), rockLit))

    c = mix(c, vec3(rock + vec3(0.25, 0.32, 0.32) * exp(-abs(rd) / 1.2) * rockLit * 0.5), smoothstep(1, -1, rd))
  }

  // 왼쪽: 떠 있는 유리 큐브
  const ll = rot(vec2(q - objL.xy), objL.z)
  const dl = cubeShape(ll, objL.w)

  if (dl < 6) {
    const nl = rot(vec2(cubeShape(vec2(ll + vec2(1, 0)), objL.w) - dl, cubeShape(vec2(ll + vec2(0, 1)), objL.w) - dl), -objL.z)
    c = glassShade(c, dl, vec2(nl / max(length(nl), 0.0001)), clamp(ll.y / (60 * objL.w) + 0.5, 0, 1))
  }

  return c
}

// ── 화면 ────────────────────────────────────────────────────
const tide = picture(p => {
  const x = p.point.x
  const y = p.point.y
  const h = size.y
  const quiet = 0.4 + 0.6 * marginOf(x)

  // 수면
  const here = surfaceAt(x)
  const top = here.x
  const slope = here.y
  const below = top - y
  const inside = smoothstep(-1, 1, below)

  // 사용량 색: 청록 → 70% 호박 → 90% 빨강. 수면 쪽은 밝고, 바닥 쪽은 어둡다
  const warm = smoothstep(0.6, 0.78, v.level)
  const hot = smoothstep(0.85, 0.97, v.level)
  const shallowC = vec3(mix(mix(vec3(0.07, 0.4, 0.4), vec3(0.42, 0.28, 0.07), warm), vec3(0.44, 0.11, 0.1), hot))
  const deepC = vec3(mix(mix(vec3(0.008, 0.05, 0.06), vec3(0.06, 0.035, 0.01), warm), vec3(0.07, 0.015, 0.02), hot))
  const rim = vec3(mix(mix(vec3(0.75, 1, 0.97), vec3(1, 0.9, 0.65), warm), vec3(1, 0.76, 0.72), hot))
  const dn = clamp(below / (max(top, 1) * 0.85 + 40), 0, 1)
  const depthN = clamp(below / 180, 0, 1)

  // 떠 있는 유리 큐브: 왼쪽 여백 가운데에서 수면을 타고 흔들린다
  const leftEdge = columnEdges().x
  const sl = clamp(leftEdge / 200, 0.7, 1.4)
  const xl = leftEdge * 0.5
  const base = clamp(v.level, 0.03, 1) * h
  const fl = modes.at(vec2(MODES, 0))
  const objL = vec4(xl, base + fl.r - 8 * sl, fl.b + 0.12, sl)

  // 굴절: 물속에선 수면 기울기만큼 뒤 그림이 밀려 보인다 (깊을수록 더)
  const bend = vec2(-slope * (10 + 30 * depthN), -abs(slope) * 4)
  const look = below > 0 ? vec2(p.point + bend) : p.point
  const scenery = room(look, objL)

  // 물 몸통: 뒤 그림 위에 색을 덮되 깊을수록 덜 비친다
  const tint = vec3(mix(shallowC, deepC, pow(dn, 0.6)))
  const see = mix(0.38, 0.16, dn)
  let water = vec3(mix(tint, vec3(scenery * 1.4 + tint * 0.3), see))

  // 수면에서 내려오는 부드러운 세로 빛줄기 (아주 느리게 흔들림)
  const shaft = pow(0.5 + 0.5 * sin(look.x * 0.018 + 2.2 * sin(look.x * 0.0035 + time * 0.18) + time * 0.08), 3) * exp(-max(below, 0) / 140)
  water = vec3(water + shallowC * shaft * 0.55 * quiet)

  // 수초: 그려 둔 수초밭을 가져온다. 물이 얕으면 긴 잎의 위쪽만 눌러 수면 아래에 두고(아래쪽 잎은 제 모양),
  // 가운데 글 열에서는 수초밭을 모래 밑으로 내려 잎끝만 드문드문 올라오게 한다.
  // 위로 갈수록 크게, 옆 포기와 조금씩 어긋나게 천천히 흔들린다. 물고기는 그 앞을 지난다
  if (below > 0) {
    const avail = max(base - FLOOR - 8, 1)
    const yrel = look.y - FLOOR
    const part = yrel / avail
    const up = yrel * (1 + max(TALLEST / avail - 1, 0) * part * part) + (1 - marginOf(look.x)) * (TALLEST - 90)
    const high = clamp(yrel / min(avail, TALLEST), 0, 1)
    const swayX = (5 + 9 * high) * high * sin(time * 0.6 + look.x * 0.013 + high * 2.2)
    const shown = step(up, TALLEST) * smoothstep(-5, -1, yrel) * smoothstep(20, 50, avail)
    const plant = vec4(garden.sample(vec2((look.x + swayX) / size.x, (FLOOR + up) / BED)) * shown)
    const veil = 0.2 + 0.35 * dn

    water = vec3(water * (1 - plant.a) + plant.rgb * (1 - veil) + tint * plant.a * veil)
  }

  // 물고기: 뒷벽보다 앞에 있어 물빛에 덜 가린다. 물이 얕으면 사라진다
  const shallow = smoothstep(FLOOR + 30, FLOOR + 70, base)

  // 이 점에 가장 가까운 한 마리만 그린다 (겹칠 땐 가까운 쪽이 보인다)
  let near = modes.at(vec2(FISH0, 0))
  let nearJ = 0

  for (let j = 1; j < FISH; j++) {
    const other = modes.at(vec2(FISH0 + j, 0))
    const closer = step(length(vec2(look - other.rg)), length(vec2(look - near.rg)))

    near = mix(near, other, closer)
    nearJ = mix(nearJ, j, closer)
  }

  const rel = vec2(look - near.rg)

  if (dot(rel, rel) < 6400) {
    const fp = fishPaint(rel, near, nearJ)

    water = mix(water, vec3(mix(fp.rgb, tint, 0.2 + 0.4 * dn)), fp.a * shallow * inside)
  }

  // 수면 바로 아래 밝은 층 + 옅은 안쪽 반사선
  water = vec3(water + shallowC * 0.45 * exp(-max(below, 0) / 22) + rim * 0.1 * exp(-abs(below - 6) / 1.6))

  // 기포: 가운데는 투명하고 테두리가 밝은 작은 구슬, 수면에 닿으면 터진다
  for (let j = 0; j < STREAMS; j++) {
    if (abs(x - streamX(j)) < 12) {
      for (let b = 0; b < 3; b++) {
        const bb = bubble(j, b)
        const ceiling = clamp(v.level, 0.03, 1) * h + shapeAt(bb.x).x
        const alive = bb.w * step(bb.y + bb.z, ceiling)
        const bd = length(vec2(p.point - bb.xy)) - bb.z
        const shine = exp(-length(vec2(p.point - bb.xy - vec2(-0.35, 0.35) * bb.z)) / 0.7)

        water = vec3(water + rim * (exp(-abs(bd) / 0.6) * 0.5 + smoothstep(0.5, -0.5, bd) * 0.06 + shine * 0.4) * alive)
      }
    }
  }

  // 물 밖: 뒷벽 그대로(물 밖에선 look = 제자리), 수면 바로 위엔 물빛이 살짝 번진다
  const air = vec3(scenery + shallowC * 0.1 * exp(-max(-below, 0) / 16))
  let color = mix(air, water, inside)

  // 수면선(메니스커스): 선명한 밝은 선 + 번지는 빛, 기울수록 더 밝게. 뾰족한 물마루엔 거품
  const steep = clamp(abs(slope) * 1.4, 0, 1)
  color = vec3(color + rim * 0.22 * exp(-abs(below) / 4) * (0.7 + 0.6 * steep))
  color = mix(color, vec3(mix(rim, vec3(1), 0.35)), exp(-abs(below) / 0.9) * (0.6 + 0.3 * steep))
  const foam = smoothstep(0.7, 0.35, here.z) * exp(-abs(below) / 3.5)
  color = mix(color, vec3(0.92, 1, 0.98), foam * 0.55)

  // 주간 물때: 얇고 은은한 실선
  const wy = clamp(v.week, 0, 1) * h
  const wwarm = smoothstep(0.6, 0.78, v.week)
  const whot = smoothstep(0.85, 0.97, v.week)
  const markColor = mix(mix(vec3(0.7, 0.78, 0.84), vec3(0.95, 0.7, 0.3), wwarm), vec3(0.95, 0.4, 0.38), whot)
  const mark = (1 - smoothstep(0.4, 1.4, abs(y - wy))) * step(0.005, v.week)
  color = mix(color, markColor, mark * (0.3 - 0.1 * inside))

  return vec4(color, 1)
})

// ── 물보라: 누를 때마다 물방울 16개가 수면에서 튀었다 떨어진다 ──
const spray = shapes(
  { count: 1, instances: 64, cover: 1, draw: 'points', blend: 'over' },
  (_vertex, instance) => {
    const qi = floor(instance / 16)
    const j = instance - qi * 16

    if (qi >= pointerCount) {
      return { hide: true }
    }

    const q = pointer(qi)
    const t = q.age

    if (q.down < 0.5 || t > 1.1) {
      return { hide: true }
    }

    const s1 = fract(sin((j + 1) * 12.9898 + qi * 7.1) * 43758.5453)
    const s2 = fract(sin((j + 1) * 78.233 + qi * 3.7) * 12345.678)
    const y0 = clamp(v.level, 0.03, 1) * size.y
    const dropX = q.at.x + (s1 - 0.5) * (24 + 300 * t)
    const dropY = y0 + (170 + 250 * s2) * t * (1 - 0.5 * q.over) - 460 * t * t

    if (dropY < y0 - 4) {
      return { hide: true }
    }

    return {
      at: vec4((dropX / size.x) * 2 - 1, (dropY / size.y) * 2 - 1, 0, 1),
      size: clamp((2 + 3 * s2) / px, 1, 64),
      a: vec4(1 - smoothstep(0.7, 1.1, t), 0, 0, 0),
    }
  },
  s => {
    // 물방울: 가운데는 투명하고 테두리가 밝은 작은 렌즈
    const r = length(s.coord - 0.5)
    const lens = smoothstep(0.5, 0.36, r) * (0.35 + 0.65 * smoothstep(0.2, 0.42, r))
    const alpha = lens * s.a.x * 0.9

    return vec4(vec3(0.82, 0.98, 1) * alpha, alpha)
  },
)

export default shader({ fps: 30, passes: [modes, surface, garden, tide, spray] })
