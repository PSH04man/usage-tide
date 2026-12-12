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
  int,
  length,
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
  scene,
  shader,
  shapes,
  signed,
  sin,
  size,
  smoothstep,
  sqrt,
  step,
  table,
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

// ── 도트 격자 ────────────────────────────────────────────────
// 배경 그림(tank-scene.ts)은 400×250칸을 화면에 꽉 채우고 아래 가운데에 맞춘다. 같은 칸을 여기서도 쓴다.
const cellOf = (): number => max(size.x / 400, size.y / 250)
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

  return vec4(sx + sin(since * 5 + b * 2 + j) * 3, 14 * cellOf() + since * (50 + 12 * r), r, on)
}

// ── 물고기 ──────────────────────────────────────────────────
const FISH = 4
const FISH0 = MODES + 1 // 물고기 칸이 시작하는 자리
// 종류: 0 베타, 1 엔젤피시, 2 금붕어, 3 구피. 베타는 느긋하고, 구피는 재빨리 튀어 나간다.
// 버릇: 미끄러질 때 속도, 힘줄 때 더하는 속도(pt/s), 힘주는 빠르기, 꼬리 치는 빠르기
const HABIT = table([
  [9, 22, 1.1, 7],
  [10, 18, 0.8, 5],
  [12, 34, 1.5, 8],
  [14, 58, 2.1, 13],
])
// 힘주기: 짧게 힘껏 치고 길게 미끄러진다 (0~1)
const burst = (n: number): number => pow(0.5 + 0.5 * sin(time * HABIT.at(n).z + n * 2.4 + 1.3 * sin(time * 0.31 + n)), 3)

// 가운데 글 열의 왼쪽·오른쪽 끝 (pt). 앱이 입력창을 재기 전엔 가운데 784pt.
const columnEdges = (): vec2 => {
  const known = step(0.001, composer.z - composer.x)

  return vec2(mix(size.x * 0.5 - 392, composer.x * size.x, known), mix(size.x * 0.5 + 392, composer.z * size.x, known))
}

// 오리가 떠 있는 x: 왼쪽 여백 가운데. 창이 좁아도 화면 안에 둔다
const duckX = (): number => max(columnEdges().x * 0.5, 15 * cellOf())

// 물고기 크기 배율: 물이 얕으면 작아져 물 밖으로 나오지 않는다
const fishScale = (): number => clamp(((clamp(v.level, 0.03, 1) * size.y) / cellOf() - 6) / 36, 0.35, 1)

// 칸 0~47: 모드 (r 진폭, g 속도, b 잔물결 위상, a 진폭 합계)
// 칸 48: 왼쪽 여백에 떠 있는 고무 오리 (r 높이, g 속도, b 기울기, a 기울기 속도)
// 칸 49~52: 물고기 (r x, g y, b 가로 속도, a 세로 속도)
// 칸 53~56: 물고기 몸짓 (r 헤엄 박자, g 머리 방향 -1~1, b 꼬리 방향 -1~1, a 힘 0~1)
const modes: Buffer = buffer({ size: [FISH0 + FISH * 2, 1], float: 32, filter: 'nearest', wrap: 'clamp' }, p => {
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

  if (i > FISH0 + FISH - 0.5) {
    // 몸짓: 빠를수록 꼬리를 자주 치고, 돌 때는 머리가 먼저 돌고 꼬리가 뒤따른다
    const n = i - FISH0 - FISH
    const body = modes.at(vec2(FISH0 + n, 0))
    const goal = step(0, body.b) * 2 - 1

    if (first || fresh) {
      return vec4(n * 1.7, goal, goal, 0.3)
    }

    const push = clamp(max(burst(n), length(body.ba) / 130), 0, 1)
    const effort = me.a + (push - me.a) * min(5 * h, 1)
    const head = me.g + clamp(goal - me.g, -3.4 * h, 3.4 * h)
    const rear = me.b + clamp(head - me.b, -4.2 * h, 4.2 * h) * smoothstep(0, 0.5, abs(head - me.b))

    return vec4(mod(me.r + HABIT.at(n).w * (0.28 + effort) * h, 4 * PI), head, rear, effort)
  }

  if (i > MODES + 0.5) {
    // 물고기: 앞으로 헤엄치다 벽·바닥·수면 근처에서 돌아서고, 누르면 놀라 달아난다
    const n = i - FISH0
    const low = (6 + 15 * fishScale()) * cellOf()
    const high = max(clamp(v.level, 0.03, 1) * size.y - 17 * fishScale() * cellOf(), low)

    if (first || fresh) {
      return vec4(hash(n + 1) * width, mix(low, high, hash(n + 7)), (step(0.5, hash(n + 3)) * 2 - 1) * 30, 0)
    }

    const ahead = step(0, me.b) * 2 - 1
    const cruise = vec2(ahead * (HABIT.at(n).x + HABIT.at(n).y * burst(n)), 9 * sin(time * 0.23 + n * 2.9))
    let vel = vec2(me.b, me.a)

    vel = vec2(vel + (cruise - vel) * min(1.6 * h, 1))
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

  // 떠 있는 오리: 수면 높이·기울기를 스프링처럼 늦게 따라간다
  const fx = duckX()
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

// 글이 놓이는 가운데 열에서 멀수록 1. 앱이 입력창을 재기 전엔 가운데 784pt를 열로 본다.
const marginOf = (x: number): number => {
  const known = step(0.001, composer.z - composer.x)
  const middle = mix(0.5, (composer.x + composer.z) * 0.5, known) * size.x
  const half = mix(392, (composer.z - composer.x) * 0.5 * size.x + 24, known)

  return smoothstep(half - 70, half + 90, abs(x - middle))
}

// ── 도트 조각: 물고기 넷과 고무 오리 ──────────────────────────────
// 한 칸 4비트(0 = 빈칸, 1~15 = 색 번호), 8칸을 정수 하나에 담았다. 생성물이라 손으로 고치지 않는다.
const INK = table([
  4096, 16777216, 0, 0, 69632, 823206432, 50, 0, 36774400, 842080768,
  4369, 0, 321987088, 288493824, 69907, 0, 857878802, 319893505, 82707, 0,
  286470688, 1091768339, 213780, 0, 321987104, 858849601, 279347, 0, 823268112, 858981427,
  349524, 0, 288568096, 1431323459, 1431655765, 1365, 1125196320, 1431655732, 1431655765, 21845,
  823341872, 1700156721, 1432704597, 5797205, 823202080, 1431655731, -1789307499, 89688405, 1091637792, -1721132732,
  -1768330858, 196778393, 288568081, -1413760189, -1163220294, 768938, 1091641632, -1153362925, 733723579, 48059,
  288559392, 336671043, 599505844, 0, 823210752, 1093735441, 38023955, 0, 319955456, 320025137,
  36974900, 0, 288563200, 288502547, 52629809, 0, 840105984, 825434641, 2298161, 0,
  857866240, 321069570, 69905, 0, 51380224, 589435392, 4371, 0, 0, 571604992,
  35, 0, 0, 0, 0, 0, 256, 0, 0, 2166784,
  0, 0, 287375360, 1, 0, 287309824, 49, 0, 303038464, 8977,
  0, 838860800, 270609, 0, 268435456, 1319187, 0, 268435456, 89399601, 0,
  0, 1431577361, 0, 96, 1431576851, 85, 1616, 1431577904, 4693, 21862,
  1431577941, 86613, 1342658144, 1431577941, 1397333, 1349866832, 1431577941, 348757, 1381463296, 1431577941,
  90800725, 1381324032, 1431577941, 89756245, 1923437824, 1431577941, 175460949, -1610123936, 1465132919, 11170421,
  -1610590896, 2004101802, 696951, 1632, 2004101802, 41642, 0, -1432081903, 682, 0,
  -1432084173, 10, 805306368, 1789141265, 0, 268435456, 1789141777, 0, 301989888, 101982513,
  0, 303038464, 6562067, 0, 303038464, 6291731, 0, 287375360, 393216, 0,
  69632, 417792, 0, 0, 0, 0, 0, 16777216, 0, 0,
  0, 301989888, 290, 0, 32, 301989888, 8481, 0, 528, 553648128,
  2171169, 0, 4368, 553648128, 53686818, 0, 69906, 301989888, 858993442, 51,
  1118752, 553648128, 860042035, 13107, 19014144, 858783744, 1127494451, 13363, 572657920, 1127415808,
  1396913203, 226916, 571543552, 858993442, 1395929923, 3372899, 572661760, 1127428914, 1396913203, 53704548,
  572657920, 858993458, 1401456707, 53687347, 572592401, 1413765778, 1485343556, 156517445, 572662304, 1432000802,
  1485539515, 13325656, 554832384, -862387678, -1145324613, 838843, 572592384, -862978014, -876819252, 838860,
  304226560, -872415232, -858993460, 3276, 554770944, 570425344,
], 'int')
const INK2 = table([
  -858993662, 12, 34673184, 572522496, -859045854, 0, 2167056, 571473920, 35782658, 0,
  135440, 303169536, 34738176, 0, 8448, 34668544, 1183744, 0, 0, 0,
  73728, 0, 0, 0, 0, 0, 16, 0, 0, 69920,
  16, 0, 2179856, 135680, 0, 35787024, 2236672, 0, 607195682, 35786752,
  0, 572798000, 1431375874, 21845, 1646403872, 1431441681, 8869205, 1126310160, 1431446050, 92820821,
  572670736, -1515542119, 161131173, 607195680, -1717987070, 629145, 572657937, -1718616064, 153, 35926560,
  0, 0, 135440, 0, 0, 0, 0, 0, 0, 0,
  0, 0, 553648128, 2, 0, 571539456, 546, 0, 571551744, 4642,
  0, 286339072, 5442, 0, 286340608, 70993, 512, 288568832, 125243665, 139520,
  859006464, 125243665, 35721472, 859201536, 8926003, 554766592, 912679458, 25395, 554906368, 1713512994,
  140902, 288568064, 1712394513, 69910, 858993408, 858993459, 69939, 859203072, 858993459, 209715,
  862349568, 859006563, 13107, 1717997568, 1717986918, 25446, 1721303040, 1717986918, 1638, -1728053248,
  -1717986919, 153,
], 'int')
const INKS = table([
  16738908, 16756858, 13905746, 9836618, 9062596, 4881120, 16777215, 789016, 5910428, 3481710,
  1905216, 16767091, 1841200, 14195260, 3814224, 14472911, 16775396, 11052728, 16777215, 789016,
  6974092, 16760944, 15764028, 16761438, 16749622, 15229484, 16777215, 789016, 16767412, 7217714,
  11680300, 14129798, 9396076, 16761418, 16742964, 5922528, 3813274, 10938063, 13123630, 16777215,
  789016, 2976380, 5811888, 16770935, 16776144, 16763199, 16777215, 789016, 15243818, 15755308,
  11024926, 11887901,
], 'int')
// 조각마다: 가로 칸, 세로 칸, INK에서 시작하는 자리, INKS에서 시작하는 자리 - 1
const SPRITES = table([
  [32, 24, 0, -1],
  [24, 30, 96, 10],
  [32, 24, 186, 20],
  [24, 14, 282, 32],
  [24, 18, 324, 42],
])
const DUCK = 4
// 몸 얼개(칸): 꼬리 뿌리 x, 몸통 위 y, 몸통 아래 y, 꼬리 흔드는 폭
const FRAME = table([
  [12, 8, 14, 0.5],
  [6, 9, 22, 0.34],
  [10, 6, 16, 0.46],
  [9, 5, 9, 0.4],
])
// 가슴지느러미: 뿌리 x, 뿌리 y, 길이, 입 y
const PADDLE = table([
  [22, 12, 6, 12],
  [17, 17, 5, 15],
  [21, 13, 7, 13],
  [17, 8, 4, 7],
])
const PADDLE_INK = table([
  [1, 0.42, 0.36],
  [0.96, 0.95, 0.88],
  [1, 0.72, 0.36],
  [1, 0.62, 0.3],
])

// 조각의 (x, y)칸 색 번호. y는 위에서부터
const inkAt = (word: number, lane: number): number => {
  const bits = word < 256 ? INK.at(word) : INK2.at(word - 256)

  return signed(int(int(bits >> int(lane * 4)) & 15))
}
const inkColor = (index: number): vec3 => {
  const c = INKS.at(index)

  return vec3(signed(int(int(c >> 16) & 255)), signed(int(int(c >> 8) & 255)), signed(int(c & 255)))
}

// 조각 칠하기. at = 조각 왼쪽 위에서 잰 칸 자리. 돌려주는 값: (색, 덮으면 1)
const sprite = (at: vec2, info: vec4): vec4 => {
  const cx = floor(at.x)
  const cy = floor(at.y)

  if (cx < 0 || cy < 0 || cx > info.x - 0.5 || cy > info.y - 0.5) {
    return vec4(0, 0, 0, 0)
  }

  const col = floor(cx / 8)
  const ink = inkAt(info.z + cy * (info.x / 8) + col, cx - col * 8)

  if (ink < 0.5) {
    return vec4(0, 0, 0, 0)
  }

  return vec4(vec3(inkColor(info.w + ink) / 255), 1)
}

// 물고기 한 장면. cell = 물고기 가운데에서 잰 칸, way = 이 몸 부분이 보는 방향(-1~1), part = 앞몸 1, 뒷몸 -1.
// 칸마다 원래 그림의 어느 칸인지 되짚으므로, 몸이 휘어도 도트는 뭉개지지 않는다.
const fishPart = (cell: vec2, way: number, part: number, j: number, swim: vec4, info: vec4): vec4 => {
  const turned = sin(way * PI * 0.5)
  const wide = (step(0, turned) * 2 - 1) * max(abs(turned), 0.16)
  const s = cell.x / wide

  if (s * part < 0) {
    return vec4(0, 0, 0, 0)
  }

  const bones = FRAME.at(j)
  const root = bones.x - info.x * 0.5
  const behind = max(root - s, 0)
  // 꼬리가 앞뒤로 휘두르는 각도: 옆에서 보면 폭이 줄었다 늘었다 한다. 끝으로 갈수록 늦게 따라온다
  const swing = sin(swim.r - behind * 0.16)
  const power = 0.35 + 0.65 * swim.a
  const u0 = s - behind * bones.w * power * (0.5 + 0.5 * swing) * 1.3 + info.x * 0.5
  // 꼬리 끝은 부채처럼 폈다 오므리고, 물결이 뿌리에서 끝으로 지나간다
  const mid = (bones.y + bones.z) * 0.5
  const fan = 1 + min(behind * 0.02, 0.2) * sin(swim.r * 0.5 + 1)
  const ripple = min(behind * 0.15, 1.5) * sin(swim.r - behind * 0.55 - 0.8)
  // 몸통도 꼬리와 반대로 아주 조금 오르내린다
  const bob = 0.45 * power * sin(swim.r - s * 0.12)
  const v0 = (info.y * 0.5 - cell.y - mid + ripple + bob * step(behind, 0.01)) * fan + mid
  // 등·배 지느러미: 몸에서 멀수록 뒤로 눕고 나풀거린다
  const reach = max(bones.y - v0, 0) + max(v0 - bones.z, 0)
  const flutter = reach * (0.1 * swim.a + 0.14 * sin(swim.r * 0.5 - reach * 0.5 + s * 0.2)) * step(behind, 0.01)
  const dots = sprite(vec2(u0 + flutter, v0), info)

  // 빛: 휘두르는 꼬리는 밝아졌다 어두워지고, 비늘 위로 가끔 윤이 지나간다
  const sheen = step(abs(u0 - v0 * 0.6 - mod(time * 9 + j * 23, 90) + 20), 1.5) * step(reach, 0.1) * step(behind, 0.01)

  return vec4(vec3(dots.rgb * (1 + 0.2 * swing * power * min(behind * 0.2, 1) + 0.28 * sheen)), dots.a)
}

// 가슴지느러미 하나: 뿌리를 축으로 젓는다. 돌려주는 값: (색, 덮으면 1)
const paddle = (cell: vec2, j: number, swim: vec4, info: vec4): vec4 => {
  const turned = sin(swim.g * PI * 0.5)
  const fin = PADDLE.at(j)
  const s = cell.x / ((step(0, turned) * 2 - 1) * max(abs(turned), 0.16))
  const q = vec2(fin.x - info.x * 0.5 - s, info.y * 0.5 - cell.y - fin.y)
  // 미끄러질 때는 펴서 천천히 젓고, 힘줄 때는 몸에 붙인다
  const angle = mix(0.75 + 0.6 * sin(swim.r * 0.5 + j), 0.2 + 0.15 * sin(swim.r), swim.a)
  const along = cos(angle) * q.x + sin(angle) * q.y
  const across = cos(angle) * q.y - sin(angle) * q.x
  const shown = step(0, along) * step(along, fin.z - abs(across) * 0.5) * step(abs(across), 0.7 + along * 0.34)
  const rays = 0.74 + 0.26 * step(0.5, fract(across * 0.5 + 0.25)) - 0.2 * step(along, 1.2)

  return vec4(vec3(PADDLE_INK.at(j) * rays), shown * step(0.35, abs(turned)))
}

// 도는 한가운데: 이쪽을 보는 얼굴. 통통한 몸과 양옆의 눈. 돌려주는 값: (색, 덮으면 1)
const facing = (cell: vec2, j: number, swim: vec4, info: vec4): vec4 => {
  const bones = FRAME.at(j)
  const top = mix(bones.y, bones.y + 3, step(abs(j - 1), 0.1))
  const low = mix(bones.z, bones.z - 4, step(abs(j - 1), 0.1))
  const v = info.y * 0.5 - cell.y
  const tall = (low - top) * 0.5 + 0.5
  const plump = mix(3.1, 4.6, step(abs(j - 2), 0.1))
  const up = (v - (top + low) * 0.5 - 0.5) / tall
  const round = dot(vec2(cell.x / plump, up), vec2(cell.x / plump, up))
  const skin = sprite(vec2(info.x * 0.62, clamp(v, top + 1.5, low - 0.5)), info)
  const eyeY = PADDLE.at(j).w - 1.5
  const eye = step(abs(abs(cell.x) - plump + 0.9), 0.75) * step(abs(v - eyeY), 1.1)
  const glint = eye * step(v, eyeY - 0.4)
  const mouth = step(abs(cell.x), 0.6) * step(abs(v - eyeY - 2.5), 0.6)
  const shade = 1.08 - 0.28 * abs(cell.x) / plump
  const face = mix(mix(vec3(skin.rgb * shade * (1 - 0.45 * mouth)), vec3(0.05, 0.04, 0.1), eye), vec3(1, 1, 1), glint)

  return vec4(face, step(round, 1) * step(abs(sin(swim.g * PI * 0.5)), 0.34))
}

// 4×4 베이어 문턱값 (0~1): 색 단계 사이를 점무늬로 잇는다
const bayer2 = (a: vec2): number => fract(a.x * 0.5 + a.y * a.y * 0.75)
const bayer = (a: vec2): number => bayer2(vec2(floor(a * 0.5))) * 0.25 + bayer2(a)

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

// ── 물빛 ────────────────────────────────────────────────────
// 사용량 색: 청록 → 70% 호박 → 90% 빨강. rim 수면선, glow 얕은 물, gloom 깊은 물, lens 물속 그림에 곱하는 빛
const warmth = (): vec2 => vec2(smoothstep(0.6, 0.78, v.level), smoothstep(0.85, 0.97, v.level))
const rimOf = (warm: number, hot: number): vec3 => vec3(mix(mix(vec3(0.72, 1, 0.95), vec3(1, 0.9, 0.62), warm), vec3(1, 0.74, 0.68), hot))
const glowOf = (warm: number, hot: number): vec3 => vec3(mix(mix(vec3(0.05, 0.34, 0.36), vec3(0.4, 0.24, 0.06), warm), vec3(0.42, 0.09, 0.1), hot))
const gloomOf = (warm: number, hot: number): vec3 => vec3(mix(mix(vec3(0.0, 0.075, 0.115), vec3(0.085, 0.045, 0.02), warm), vec3(0.09, 0.012, 0.03), hot))
const lensOf = (warm: number, hot: number): vec3 => vec3(mix(mix(vec3(0.78, 1.08, 1.05), vec3(1.08, 0.98, 0.74), warm), vec3(1.12, 0.8, 0.78), hot))

// 깊이에 따른 어두움 0~1
const depthTone = (below: number, top: number): number => pow(clamp(below / (max(top, 1) * 0.9 + 20), 0, 1), 0.65)

// ── 화면 ────────────────────────────────────────────────────
// 칸 무늬는 도트 격자에 맞추고, 움직임은 칸에 맞추지 않는다(맞추면 뚝뚝 끊겨 보인다).
const tide = picture(p => {
  const c = cellOf()
  const x = p.point.x
  const y = p.point.y
  const grid = vec2(floor((x - size.x * 0.5) / c), floor(y / c))
  const midX = (grid.x + 0.5) * c + size.x * 0.5
  const quiet = 0.45 + 0.55 * marginOf(x)
  const base = clamp(v.level, 0.03, 1) * size.y

  // 수면: 칸마다 한 높이, 위아래로는 부드럽게
  const here = surfaceAt(midX)
  const below = here.x - y
  const inside = step(0, below)
  const deep = below / c

  const heat = warmth()
  const rim = rimOf(heat.x, heat.y)
  const glow = glowOf(heat.x, heat.y)
  const gloom = gloomOf(heat.x, heat.y)
  const lens = lensOf(heat.x, heat.y)

  // 굴절: 물속 그림은 줄마다 조금씩 옆으로 밀린다. 수면이 기울면 더 밀린다
  const wobble = (sin(grid.y * 0.21 + time * 0.9) * 0.55 - here.y * 16) * c * inside
  const art = vec3(scene.sample(vec2(clamp((x + wobble) / size.x, 0.001, 0.999), y / size.y)).rgb)

  // 물 몸통: 깊이를 여섯 단계로 나누고 점무늬로 잇는다
  const dn = depthTone(below, here.x)
  const tone = clamp(floor(dn * 6 + bayer(grid)) / 6, 0, 1)
  const tint = vec3(mix(glow, gloom, tone))
  let water = vec3(art * lens * mix(1.0, 0.82, tone) + tint * 0.62)

  // 수면에서 비스듬히 내려오는 빛줄기
  const beam = grid.x + grid.y * 0.42
  const shaft = pow(0.5 + 0.5 * sin(beam * 0.075 + 2 * sin(beam * 0.021 + time * 0.1)), 4) + 0.5 * pow(0.5 + 0.5 * sin(beam * 0.19 - time * 0.16), 6)
  water = vec3(water + glow * shaft * (1 - tone) * 0.62 * quiet)

  // 바닥에 어른거리는 물그림자
  if (grid.y < 25) {
    const net = sin(grid.x * 0.33 + 1.7 * sin(grid.y * 0.5 + time * 0.5) + time * 0.35) * sin(grid.x * 0.21 - grid.y * 0.7 - time * 0.42)

    water = vec3(water + (rim * 0.1 + art * 0.35) * smoothstep(0.45, 0.8, abs(net)) * smoothstep(25, 18, grid.y) * (1 - 0.5 * tone))
  }

  // 기포: 동그란 도트 고리
  for (let j = 0; j < STREAMS; j++) {
    if (abs(x - streamX(j)) < 5 * c) {
      for (let b = 0; b < 3; b++) {
        const bb = bubble(j, b)
        const alive = bb.w * step(bb.y + bb.z, base + shapeAt(bb.x).x)
        const at = vec2(floor(vec2(p.point - bb.xy) / c + 0.5))
        const big = 0.8 + step(3, bb.z) * 0.9
        const ring = step(abs(length(at) - big), 0.62)
        const shine = step(length(vec2(at - vec2(-1, 1) * floor(big + 0.3))), 0.1)

        water = mix(water, vec3(mix(water, rim, 0.6)), ring * alive)
        water = mix(water, vec3(1, 1, 1), shine * alive * 0.9)
      }
    }
  }

  // 수면: 밝은 한 칸, 그 아래 옅은 칸, 드문드문 반짝이는 토막
  const glint = step(0.55, sin(grid.x * 0.23 + time * 0.5) * sin(grid.x * 0.071 - time * 0.3 + 1))
  water = vec3(water + glow * 0.55 * step(deep, 5) + glow * 0.5 * step(deep, 2))
  water = mix(water, rim, glint * step(abs(deep - 3.5), 0.5) * 0.45)

  // 물 밖: 조금 어둡게 두어 물이 도드라지게 한다. 수면 바로 위엔 물빛이 비친다
  const air = vec3(art * 0.7 + glow * 0.16 * step(-deep, 3))
  let color = mix(air, water, inside)

  color = mix(color, vec3(mix(rim, vec3(1, 1, 1), 0.2)), step(abs(deep - 0.5), 0.5) * 0.92)

  // 주간 물때: 유리에 남은 점선
  const wy = floor((clamp(v.week, 0, 1) * size.y) / c)
  const wwarm = smoothstep(0.6, 0.78, v.week)
  const whot = smoothstep(0.85, 0.97, v.week)
  const markColor = mix(mix(vec3(0.75, 0.86, 0.9), vec3(0.95, 0.7, 0.3), wwarm), vec3(0.95, 0.4, 0.38), whot)
  const mark = step(abs(grid.y - wy), 0.1) * step(mod(grid.x, 6), 2.5) * step(0.005, v.week)

  return vec4(mix(color, markColor, mark * 0.3), 1)
})

// ── 물고기와 오리: 제자리 네모 안에서만 그린다 (화면 전체에서 계산하면 약한 GPU가 못 버틴다) ──
const school = shapes(
  { count: 4, instances: FISH, cover: 0.3, draw: 'strip', blend: 'over' },
  (vertex, instance) => {
    const f = modes.at(vec2(FISH0 + instance, 0))
    const reach = 20 * fishScale() * cellOf()
    const cornerX = f.r + (mod(vertex, 2) * 2 - 1) * reach
    const cornerY = f.g + (floor(vertex / 2) * 2 - 1) * reach

    return { at: vec4((cornerX / size.x) * 2 - 1, (cornerY / size.y) * 2 - 1, 0, 1), a: vec4(instance, 0, 0, 0) }
  },
  s => {
    // 자리는 부드럽게 흐르고, 몸짓은 도트 칸 위에서 그린다
    const j = floor(s.a.x + 0.5)
    const x = s.point.x
    const y = s.point.y
    const scaleNow = fishScale() * cellOf()
    const f = modes.at(vec2(FISH0 + j, 0))
    const swim = modes.at(vec2(FISH0 + FISH + j, 0))
    const info = SPRITES.at(j)
    // 오르내릴 때 머리를 그쪽으로 든다
    const lean = clamp(f.a / max(abs(f.b), 24), -0.45, 0.45) * (step(0, f.b) * 2 - 1)
    const cx = floor((x - f.r) / scaleNow) + 0.5
    const cell = vec2(cx, floor((y - f.g) / scaleNow - floor(cx * lean * 0.6 + 0.5)) + 0.5)
    const rear = fishPart(cell, swim.b, -1, j, swim, info)
    const front = fishPart(cell, swim.g, 1, j, swim, info)
    const fin = paddle(cell, j, swim, info)
    const body = mix(rear, front, front.a)
    const face = facing(cell, j, swim, info)
    const look = mix(mix(body, fin, fin.a), face, face.a)
    const below = surfaceAt(x).x - y
    const heat = warmth()
    const tint = vec3(mix(glowOf(heat.x, heat.y), gloomOf(heat.x, heat.y), depthTone(below, below + y)))
    const alpha = look.a * step(cellOf(), below)

    return vec4(vec3(look.rgb * mix(vec3(1, 1, 1), lensOf(heat.x, heat.y), 0.45) + tint * 0.14) * alpha, alpha)
  },
)

const floating = shapes(
  { count: 4, instances: 1, cover: 0.1, draw: 'strip', blend: 'over' },
  (vertex, _instance) => {
    const reach = 18 * cellOf()
    const cornerX = duckX() + (mod(vertex, 2) * 2 - 1) * reach
    const cornerY = clamp(v.level, 0.03, 1) * size.y + modes.at(vec2(MODES, 0)).r + 5 * cellOf() + (floor(vertex / 2) * 2 - 1) * reach

    return { at: vec4((cornerX / size.x) * 2 - 1, (cornerY / size.y) * 2 - 1, 0, 1) }
  },
  s => {
    // 고무 오리: 수면을 타고 흔들리고, 물에 잠긴 밑은 물빛을 띤다
    const c = cellOf()
    const fl = modes.at(vec2(MODES, 0))
    const duck = SPRITES.at(DUCK)
    const away = vec2(vec2(s.point.x - duckX(), s.point.y - clamp(v.level, 0.03, 1) * size.y - fl.r - 5 * c) / c)
    const turnedX = cos(fl.b) * away.x + sin(fl.b) * away.y
    const turnedY = cos(fl.b) * away.y - sin(fl.b) * away.x
    const d = sprite(vec2(turnedX + duck.x * 0.5, duck.y * 0.5 - turnedY), duck)
    const deep = (surfaceAt(s.point.x).x - s.point.y) / c
    const heat = warmth()
    const wet = vec3(d.rgb * lensOf(heat.x, heat.y) * 0.55 + glowOf(heat.x, heat.y) * 0.8)
    const alpha = d.a * (1 - step(abs(deep - 0.5), 0.5) * 0.75)

    return vec4(vec3(mix(d.rgb, wet, step(1, deep))) * alpha, alpha)
  },
)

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
      size: clamp((cellOf() * (1 + step(0.7, s2))) / px, 1, 64),
      a: vec4(1 - smoothstep(0.7, 1.1, t), 0, 0, 0),
    }
  },
  s => {
    // 물방울: 도트 한 칸, 왼쪽 위가 밝다
    const lit = 0.8 + 0.2 * step(s.coord.x, 0.5)

    return vec4(vec3(vec3(0.72, 0.95, 1) * lit) * s.a.x, s.a.x)
  },
)

export default shader({ fps: 30, passes: [modes, surface, tide, school, floating, spray] })
