import type { On } from 'claude-code'
import { type Engine, expect, test } from 'claude-code/testing'
import { FOREST_SCENE } from './forest-scene'
import { fishCount, pondScene } from './pond-scene'
import { seoulScene } from './seoul-scene'
import { TREE_SCENE } from './tree-scene'

// 엔진 대신 store·theme 호출을 받아 적는다.
function engine(on: On, saved: unknown, last?: string) {
  const store = new Map<string, unknown>()
  const themes: string[] = []
  const aliases: string[] = []

  if (saved !== undefined) {
    store.set('session:s1', saved)
  }
  if (last !== undefined) {
    store.set('lastAuto', last)
  }
  on('session.id', () => ({ value: 's1' }))
  on('store.keys', () => ({ value: [...store.keys()] }))
  on('store.delete', (_, e) => {
    store.delete(e.key)

    return { value: undefined }
  })
  on('command.register', (_, e) => {
    aliases.push(...(e.aliases ?? []))

    return { value: { command: 'backdrop' } }
  })
  on('store.get', (_, e) => ({ value: store.get(e.key) }))
  on('store.set', (_, e) => {
    store.set(e.key, e.value)

    return { value: undefined }
  })
  on('theme.set', (_, e) => {
    const backdrop = e.backdrop
    themes.push(backdrop && 'scene' in backdrop ? String(backdrop.scene) : 'other')

    return { value: { isDrawn: true, requestId: 'r' } }
  })
  on('theme.clear', () => {
    themes.push('cleared')

    return { value: { isDrawn: false, reason: 'cleared' } }
  })
  on('session.usage', () => ({ value: { rateLimits: [], startedAt: 0, context: undefined } } as never))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  return { store, themes, aliases }
}

// 사람이 /backdrop <말>을 친 것처럼 돌린다.
function run($: Engine, args: string) {
  return $.command.run({ command: 'backdrop', args } as never)
}

test('처음엔 어항으로 켜진다', async ($, on) => {
  const first = engine(on, undefined)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(first.themes).toEqual(['usage-tide-pond'])
})

test('새 세션은 지난 세션의 다음 배경으로 켜진다', async ($, on) => {
  const box = engine(on, undefined, 'pond')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(box.themes).toEqual(['usage-tide-forest'])
  expect(box.store.get('lastAuto')).toBe('forest')
  expect(box.store.get('session:s1')).toBe('forest')
})

test('트리 다음은 서울이고, 서울 다음은 어항으로 돌아간다', async ($, on) => {
  const box = engine(on, undefined, 'tree')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(box.themes).toEqual(['usage-tide-seoul'])
  box.store.delete('session:s1')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(box.themes).toEqual(['usage-tide-seoul', 'usage-tide-pond'])
})

test('다시 연 세션은 순서를 넘기지 않는다', async ($, on) => {
  const box = engine(on, 'tree', 'pond')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(box.themes).toEqual(['usage-tide-tree'])
  expect(box.store.get('lastAuto')).toBe('pond')
})

test('오래된 세션 기록은 200개까지만 남긴다', async ($, on) => {
  const box = engine(on, undefined)
  for (let i = 0; i < 205; i += 1) {
    box.store.set(`session:old${i}`, 'tree')
  }
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const kept = [...box.store.keys()].filter(key => key.startsWith('session:'))
  expect(kept.length).toBe(200)
  expect(box.store.get('session:s1')).toBe('pond')
  expect(box.store.has('session:old0')).toBe(false)
})

test('저장된 어항으로 켜진다', async ($, on) => {
  const kept = engine(on, 'pond')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(kept.themes).toEqual(['usage-tide-pond'])
})

test('저장된 끄기면 테마를 건드리지 않는다', async ($, on) => {
  const kept = engine(on, 'off')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(kept.themes).toEqual([])
})

test('/backdrop 끄기·켜기·순환', async ($, on) => {
  const box = engine(on, undefined)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const off = await run($, '끄기')
  expect(off.text).toContain('끄기')
  expect(box.store.get('session:s1')).toBe('off')

  await run($, '어항')
  await run($, '끄기')
  const on1 = await run($, '켜기')
  expect(on1.text).toContain('어항')

  const next = await run($, '')
  expect(next.text).toContain('안개 숲')

  const bad = await run($, 'constructor')
  expect(bad.text).toContain('모르는 이름')

  expect(box.themes).toEqual([
    'usage-tide-pond',
    'cleared',
    'usage-tide-pond',
    'cleared',
    'usage-tide-pond',
    'usage-tide-forest',
  ])
  expect(box.store.get('session:s1')).toBe('forest')
})

test('/usage-tide 로도 부를 수 있다', async ($, on) => {
  const box = engine(on, undefined)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(box.aliases).toEqual(['usage-tide'])
})

test('/backdrop 트리', async ($, on) => {
  const box = engine(on, undefined)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const tree = await run($, '트리')
  expect(tree.text).toContain('트리')
  expect(box.store.get('session:s1')).toBe('tree')
  expect(box.themes).toEqual(['usage-tide-pond', 'usage-tide-tree'])
})

test('없어진 배경(눈 마을, 물결 어항)이 저장돼 있으면 남은 배경으로 켜진다', async ($, on) => {
  const box = engine(on, 'aquarium', 'aquarium')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(box.themes).toEqual(['usage-tide-pond'])
  expect(box.store.get('session:s1')).toBe('pond')
})

test('어항: 크기 한도 안이고 물·달팽이 높이가 사용량을 따른다', () => {
  for (const [level, week] of [[0, 0], [0.6, 0.35], [1, 1]] as const) {
    for (const scene of [pondScene(level, week)]) {
      expect(scene.length < 131072).toBe(true)
      // 앱이 움직임을 빼고 그려도 물고기가 화면 안에 있다(2026-12-14 멈춘 어항에 물고기가 없었다)
      expect((scene.match(/class="g[oc] k\d+"/g) ?? []).length).toBe((scene.match(/class="g[oc] k\d+" style="animation-duration:\d+s;translate:\d+%/g) ?? []).length)
      expect(/NaN|undefined|\$\{/.test(scene)).toBe(false)
      // 괄호가 어긋난 설정은 브라우저가 말없이 버려 움직임이 멈춘다(2026-12-14 물결이 그랬다)
      const css = /<style>(.*?)<\/style>/s.exec(scene)?.[1] ?? ''
      expect(css.includes('{{')).toBe(false)
      // 모든 움직임이 같은 박자(초당 12번)로만 바뀌어야 부하가 낮다. 나눠 쓰는 그림의 물결도 무겁다(2026-12-14 실측)
      expect((css.match(/animation:[^;}]*/g) ?? []).every((rule) => rule.includes('steps('))).toBe(true)
      expect(scene.includes('href="#S"')).toBe(false)
      expect(css.split('{').length).toBe(css.split('}').length)
    }
  }
  expect(pondScene(0, 0)).toContain('y="60%"')
  expect(pondScene(1, 0)).toContain('y="4%"')
  expect(pondScene(0.5, 0) === pondScene(0.5, 1)).toBe(false)
})

test('어항: 물고기는 0%에 12마리, 5시간 사용량 4%마다 1마리씩 늘어 100%에 37마리다', () => {
  expect([0, 0.039, 0.04, 0.5, 0.999, 1].map(fishCount)).toEqual([12, 12, 13, 24, 36, 37])
  expect([-1, 2].map(fishCount)).toEqual([12, 37])
  // 그림 속 물고기 수(한 마리마다 <!----> 하나)가 규칙과 같다
  for (let percent = 0; percent <= 100; percent += 1) {
    const scene = pondScene(percent / 100, 0.35)
    expect(scene.split('<!---->').length - 1).toBe(12 + Math.floor(percent / 4))
    expect(scene.length < 131072).toBe(true)
  }
})

test('어항: 그림을 다시 만들어도 물고기는 지난 시각만큼 나아간 자리에 있다', () => {
  // 첫 물고기의 시작 지연: 10초 뒤에 만든 그림은 10초만큼 앞서 시작한다
  const startOf = (now: number) => Number(/class="go k\d+" style="animation-duration:\d+s;translate:\d+%;animation-delay:(-[\d.]+)s/.exec(pondScene(0.3, 0, now))?.[1])

  expect(Math.round(startOf(50_000) - startOf(60_000))).toBe(10)
})

test('/backdrop 서울', async ($, on) => {
  const box = engine(on, undefined)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const seoul = await run($, '서울')
  expect(seoul.text).toContain('서울')
  expect(box.store.get('session:s1')).toBe('seoul')
  expect(box.themes).toEqual(['usage-tide-pond', 'usage-tide-seoul'])
})

test('서울 야경: 크기 한도 안이고 롯데타워 불빛과 남산타워 조명이 사용량을 따른다', () => {
  for (const [level, week] of [[0, 0], [0.6, 0.35], [1, 1], [2, -1]] as const) {
    const scene = seoulScene(level, week)
    expect(scene.length < 131072).toBe(true)
    expect(/NaN|undefined|\$\{/.test(scene)).toBe(false)
  }
  expect(seoulScene(0, 0).length < seoulScene(0.5, 0).length).toBe(true)
  expect(seoulScene(0.5, 0).length < seoulScene(1, 0).length).toBe(true)
  // 남산타워: 주간 70%까지는 색이 없고, 넘으면 주황에서 빨강으로 진해진다
  expect(seoulScene(0, 0) === seoulScene(0, 0.7)).toBe(true)
  expect(seoulScene(0, 0.7)).not.toContain('id="gh"')
  expect(seoulScene(0, 0.88)).toContain('<g opacity="0.78">')
  expect(seoulScene(0, 1)).toContain('<g opacity="1.00">')
  // 기둥 빛은 가장자리(어두운 빨강)에서 가운데(밝은 살구색)까지 네 단계다
  expect(seoulScene(0, 1)).toContain('stroke="#701a22"')
  expect(seoulScene(0, 1)).toContain('stroke="#ffdab0"')
})

test('/backdrop 숲, 난주는 하나 남은 어항으로 간다', async ($, on) => {
  const box = engine(on, undefined)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  expect((await run($, '숲')).text).toContain('안개 숲')
  expect((await run($, '안개 숲')).text).toContain('안개 숲')
  expect(box.store.get('session:s1')).toBe('forest')
  await run($, '난주')
  expect(box.store.get('session:s1')).toBe('pond')
})

test('안개 숲: 앱이 받는 그림이다(크기 한도, 사진·바깥 주소 없음)', () => {
  // 짧은 태그가 섞인 장면이라 앱이 다시 써도 한도(131,072자)에 여유가 있게 잡는다
  expect(FOREST_SCENE.length < 80000).toBe(true)
  expect(/NaN|undefined|<image|data:|href="[^#]|base64/.test(FOREST_SCENE)).toBe(false)
})

test('안개 숲: 줄마다 파랑-초록 차이가 달라 움직이는 안개(fog.ts)가 깊이를 읽는다', () => {
  const rows = [...FOREST_SCENE.matchAll(/<g style="([^"]+)">/g)].map(([, style]) =>
    [...(style ?? '').matchAll(/#..(..)(..)/g)].map(([, g, b]) => parseInt(b ?? '', 16) - parseInt(g ?? '', 16)),
  )

  // 뒤에서 앞으로 다섯 줄. 한 줄 안에서는 값이 하나다(맨 앞줄만 -3 이하로 제각각)
  expect(rows.map(row => Math.max(...row))).toEqual([7, 4, 1, -1, Math.max(...(rows[4] ?? []))])
  expect(rows.slice(0, 4).every(row => new Set(row).size === 1)).toBe(true)
  expect(Math.max(...(rows[4] ?? [])) <= -2).toBe(true)
})

// 조각마다 따로 움직이면 브라우저가 쉬지 않고 다시 그려 부하가 2~3배가 된다(2026-12-14 실측)
test('움직이는 배경은 모두 정해진 박자(steps)로만 바뀐다', () => {
  for (const scene of [pondScene(0.5, 0.5), seoulScene(0.5, 0.9), TREE_SCENE]) {
    const css = /<style>(.*?)<\/style>/s.exec(scene)?.[1] ?? ''
    const rules = (css.match(/animation:[^;}]*/g) ?? []).filter((rule) => !rule.includes('none'))

    expect(rules.length > 3).toBe(true)
    expect(rules.every((rule) => rule.includes('steps('))).toBe(true)
    expect(css.split('{').length).toBe(css.split('}').length)
  }
})
