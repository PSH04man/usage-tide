import type { On } from 'claude-code'
import { type Engine, expect, test } from 'claude-code/testing'

// 엔진 대신 store·theme 호출을 받아 적는다.
function engine(on: On, saved: unknown) {
  const store = new Map<string, unknown>()
  const themes: string[] = []

  if (saved !== undefined) {
    store.set('scene', saved)
  }
  on('command.register', () => ({ value: { command: 'backdrop' } }))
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

  return { store, themes }
}

// 사람이 /backdrop <말>을 친 것처럼 돌린다.
function run($: Engine, args: string) {
  return $.command.run({ command: 'backdrop', args } as never)
}

test('처음엔 눈 마을로 켜진다', async ($, on) => {
  const first = engine(on, undefined)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(first.themes).toEqual(['usage-tide'])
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
  expect(box.store.get('scene')).toBe('off')

  await run($, '어항')
  await run($, '끄기')
  const on1 = await run($, '켜기')
  expect(on1.text).toContain('어항')

  const next = await run($, '')
  expect(next.text).toContain('끄기')

  const bad = await run($, 'constructor')
  expect(bad.text).toContain('모르는 이름')

  expect(box.themes).toEqual([
    'usage-tide',
    'cleared',
    'usage-tide-aquarium',
    'cleared',
    'usage-tide-aquarium',
    'cleared',
  ])
  expect(box.store.get('scene')).toBe('off')
})

test('/backdrop 트리', async ($, on) => {
  const box = engine(on, undefined)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const tree = await run($, '트리')
  expect(tree.text).toContain('트리')
  expect(box.store.get('scene')).toBe('tree')
  expect(box.themes).toEqual(['usage-tide', 'usage-tide-tree'])
})
