import type { On } from 'claude-code'
import { type Engine, expect, test } from 'claude-code/testing'
import { pondScene } from './pond-scene'
import { seoulScene } from './seoul-scene'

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
  expect(first.themes).toEqual(['usage-tide-aquarium'])
})

test('새 세션은 지난 세션의 다음 배경으로 켜진다', async ($, on) => {
  const box = engine(on, undefined, 'aquarium')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(box.themes).toEqual(['usage-tide-pond'])
  expect(box.store.get('lastAuto')).toBe('pond')
  expect(box.store.get('session:s1')).toBe('pond')
})

test('트리 다음은 서울이고, 서울 다음은 어항으로 돌아간다', async ($, on) => {
  const box = engine(on, undefined, 'tree')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(box.themes).toEqual(['usage-tide-seoul'])
  box.store.delete('session:s1')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(box.themes).toEqual(['usage-tide-seoul', 'usage-tide-aquarium'])
})

test('다시 연 세션은 순서를 넘기지 않는다', async ($, on) => {
  const box = engine(on, 'tree', 'aquarium')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(box.themes).toEqual(['usage-tide-tree'])
  expect(box.store.get('lastAuto')).toBe('aquarium')
})

test('오래된 세션 기록은 200개까지만 남긴다', async ($, on) => {
  const box = engine(on, undefined)
  for (let i = 0; i < 205; i += 1) {
    box.store.set(`session:old${i}`, 'tree')
  }
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const kept = [...box.store.keys()].filter(key => key.startsWith('session:'))
  expect(kept.length).toBe(200)
  expect(box.store.get('session:s1')).toBe('aquarium')
  expect(box.store.has('session:old0')).toBe(false)
})

test('저장된 어항으로 켜진다', async ($, on) => {
  const kept = engine(on, 'aquarium')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(kept.themes).toEqual(['usage-tide-aquarium'])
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
  expect(next.text).toContain('난주')

  const bad = await run($, 'constructor')
  expect(bad.text).toContain('모르는 이름')

  expect(box.themes).toEqual([
    'usage-tide-aquarium',
    'cleared',
    'usage-tide-aquarium',
    'cleared',
    'usage-tide-aquarium',
    'usage-tide-pond',
  ])
  expect(box.store.get('session:s1')).toBe('pond')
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
  expect(box.themes).toEqual(['usage-tide-aquarium', 'usage-tide-tree'])
})

test('없어진 눈 마을이 저장돼 있으면 남은 배경으로 켜진다', async ($, on) => {
  const box = engine(on, 'village', 'village')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(box.themes).toEqual(['usage-tide-aquarium'])
  expect(box.store.get('session:s1')).toBe('aquarium')
})

test('난주 어항: 크기 한도 안이고 물·달팽이 높이가 사용량을 따른다', () => {
  for (const [level, week] of [[0, 0], [0.6, 0.35], [1, 1]] as const) {
    const scene = pondScene(level, week)
    expect(scene.length < 131072).toBe(true)
    expect(/NaN|undefined|\$\{/.test(scene)).toBe(false)
  }
  expect(pondScene(0, 0)).toContain('y="60%"')
  expect(pondScene(1, 0)).toContain('y="4%"')
  expect(pondScene(0.5, 0) === pondScene(0.5, 1)).toBe(false)
})

test('난주 어항: 그림을 다시 만들어도 물고기는 지난 시각만큼 나아간 자리에 있다', () => {
  // 첫 물고기의 시작 지연: 10초 뒤에 만든 그림은 10초만큼 앞서 시작한다
  const startOf = (now: number) => Number(/class="go" style="animation-duration:\d+s;animation-delay:(-[\d.]+)s/.exec(pondScene(0.3, 0, now))?.[1])

  expect(Math.round(startOf(50_000) - startOf(60_000))).toBe(10)
})

test('/backdrop 서울', async ($, on) => {
  const box = engine(on, undefined)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const seoul = await run($, '서울')
  expect(seoul.text).toContain('서울')
  expect(box.store.get('session:s1')).toBe('seoul')
  expect(box.themes).toEqual(['usage-tide-aquarium', 'usage-tide-seoul'])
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
