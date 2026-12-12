import type { EngineInterface, Register, SessionRateLimit, ThemeSetArgs } from 'claude-code'
import { TREE_SCENE } from './tree-scene'

// 배경 종류. 새 세션마다 ROTATION 순서로 다음 배경이 켜지고,
// 세션별 배경은 $.store에 남아 그 세션을 다시 열어도 같은 배경이다.
type Choice = 'village' | 'tree' | 'aquarium' | 'off'

const COMMAND = 'backdrop'
const ORDER: readonly Choice[] = ['village', 'tree', 'aquarium', 'off']
const ROTATION: readonly Choice[] = ['village', 'aquarium', 'tree']
// 기억해 두는 세션 수. 넘으면 오래된 것부터 지운다.
const KEPT = 200
const PREFIX = 'session:'
const NAMES: Record<Choice, string> = { village: '눈 마을', tree: '트리', aquarium: '어항', off: '끄기' }
const WORDS = new Map<string, Choice>(Object.entries({
  눈: 'village',
  마을: 'village',
  snow: 'village',
  village: 'village',
  트리: 'tree',
  크리스마스: 'tree',
  tree: 'tree',
  어항: 'aquarium',
  물: 'aquarium',
  fish: 'aquarium',
  aquarium: 'aquarium',
  끄기: 'off',
  off: 'off',
} satisfies Record<string, Choice>))

const SCENES: Record<Exclude<Choice, 'off'>, string> = {
  village: 'usage-tide',
  tree: 'usage-tide-tree',
  aquarium: 'usage-tide-aquarium',
}

const LOOKS: Record<Exclude<Choice, 'off'>, ThemeSetArgs> = {
  village: {
    backdrop: { scene: SCENES.village, glass: { blur: 14, tint: '#0b1230', opacity: 0.34 } },
    overrideColorScheme: 'dark',
  },
  tree: {
    backdrop: { scene: SCENES.tree, glass: { blur: 14, tint: '#0d0c24', opacity: 0.34 } },
    overrideColorScheme: 'dark',
  },
  aquarium: {
    backdrop: { scene: SCENES.aquarium, glass: { blur: 14, tint: '#062c3a', opacity: 0.34 } },
    overrideColorScheme: 'dark',
  },
}

// 지금 배경, 5시간·주간 사용량(0~1)
let choice: Choice = 'village'
// 끄기 전에 켜져 있던 배경('켜기'가 되돌린다)
let lastOn: Choice = 'village'
let level = 0
let week = 0
let usageText: string | undefined

function isChoice(value: unknown): value is Choice {
  return value === 'village' || value === 'tree' || value === 'aquarium' || value === 'off'
}

function percentOf(limits: readonly SessionRateLimit[], kind: string): number | undefined {
  const window = limits.find(limit => limit.kind === kind)

  return window === undefined ? undefined : Math.min(100, Math.max(0, window.percentUsed))
}

// 눈 마을 정지 화면(셰이더를 못 쓸 때): 밤하늘, 먼 언덕, 사용량만큼 쌓인 눈
function villageStill(percent: number, weekPercent: number): string {
  const top = Math.round(952 - percent * 0.9)
  const mark = Math.round(952 - weekPercent * 0.9)
  const weekLine =
    weekPercent > 0
      ? `<rect x="40" y="${mark - 2}" width="26" height="4" fill="#e2574c"></rect>`
      : ''

  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" preserveAspectRatio="none">' +
    '<defs>' +
    '<linearGradient id="v-sky" x1="0" y1="0" x2="0" y2="1">' +
    '<stop offset="0" stop-color="#070b20"></stop><stop offset="0.6" stop-color="#111a40"></stop>' +
    '<stop offset="1" stop-color="#1d2a5c"></stop></linearGradient>' +
    `<linearGradient id="v-snow" x1="0" y1="${top}" x2="0" y2="1000" gradientUnits="userSpaceOnUse">` +
    '<stop offset="0" stop-color="#eef3ff"></stop><stop offset="1" stop-color="#b5c4ea"></stop></linearGradient>' +
    '</defs>' +
    '<rect x="0" y="0" width="1000" height="1000" fill="url(#v-sky)"></rect>' +
    '<path d="M0 800 Q250 740 500 790 T1000 770 V1000 H0 Z" fill="#263566"></path>' +
    '<path d="M0 850 Q300 800 600 845 T1000 830 V1000 H0 Z" fill="#34467c"></path>' +
    '<rect x="50" y="850" width="6" height="110" fill="#8a6242"></rect>' +
    weekLine +
    `<rect x="0" y="${top}" width="1000" height="${1000 - top}" fill="url(#v-snow)"></rect>` +
    '</svg>'
  )
}

// 어항 물 색: [수면 쪽, 바닥 쪽, 수면선]
function waterColors(percent: number): readonly [string, string, string] {
  if (percent >= 90) {
    return ['#6b2420', '#2a0a0b', '#ffb8ae']
  }
  if (percent >= 70) {
    return ['#6b4f1c', '#291a06', '#ffe0a0']
  }

  return ['#1f6461', '#06201f', '#b8fff5']
}

// 어항 정지 화면: 같은 수조를 멈춘 모습
function aquariumStill(percent: number, weekPercent: number): string {
  const top = Math.round(1000 - Math.max(3, percent) * 10)
  const mark = Math.round(1000 - weekPercent * 10)
  const [upper, lower, rim] = waterColors(percent)
  const weekLine =
    weekPercent > 0
      ? `<line x1="0" y1="${mark}" x2="1000" y2="${mark}" stroke="#b8c8d6" stroke-opacity="0.35" stroke-width="1.5"></line>`
      : ''

  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" preserveAspectRatio="none">' +
    '<defs>' +
    '<linearGradient id="t-wall" x1="0" y1="0" x2="0" y2="1">' +
    '<stop offset="0" stop-color="#0d0e10"></stop><stop offset="1" stop-color="#07080a"></stop></linearGradient>' +
    `<linearGradient id="t-water" x1="0" y1="${top}" x2="0" y2="1000" gradientUnits="userSpaceOnUse">` +
    `<stop offset="0" stop-color="${upper}"></stop><stop offset="1" stop-color="${lower}"></stop></linearGradient>` +
    '</defs>' +
    '<rect x="0" y="0" width="1000" height="1000" fill="url(#t-wall)"></rect>' +
    '<rect x="0" y="966" width="1000" height="34" fill="#1c1a16"></rect>' +
    `<rect x="0" y="${top}" width="1000" height="${1000 - top}" fill="url(#t-water)" fill-opacity="0.92"></rect>` +
    `<rect x="0" y="${top - 14}" width="1000" height="14" fill="${upper}" fill-opacity="0.55"></rect>` +
    `<rect x="0" y="${top}" width="1000" height="2.5" fill="${rim}" fill-opacity="0.85"></rect>` +
    weekLine +
    '</svg>'
  )
}

function showStatus($: EngineInterface): void {
  if (usageText === undefined) {
    return
  }

  const icon = choice === 'aquarium' ? '🌊 ' : choice === 'village' ? '❄️ ' : choice === 'tree' ? '🎄 ' : ''

  $.ui.status(`${icon}${usageText}`)
}

function apply($: EngineInterface, limits: readonly SessionRateLimit[]): void {
  const fiveHour = percentOf(limits, 'five_hour')
  const sevenDay = percentOf(limits, 'seven_day')

  if (fiveHour === undefined && sevenDay === undefined) {
    return
  }
  if (fiveHour !== undefined) {
    level = fiveHour / 100
  }
  if (sevenDay !== undefined) {
    week = sevenDay / 100
  }

  usageText = [
    fiveHour === undefined ? undefined : `5시간 ${Math.round(fiveHour)}%`,
    sevenDay === undefined ? undefined : `주간 ${Math.round(sevenDay)}%`,
  ]
    .filter(part => part !== undefined)
    .join(' · ')
  showStatus($)
  $.ui.invalidate('ui.render')
}

// 고른 배경을 지금 세션에 건다. 'off'는 사람이 명령으로 고를 때만 지운다.
async function show($: EngineInterface, next: Choice, isAsked: boolean): Promise<string | undefined> {
  choice = next
  if (next !== 'off') {
    lastOn = next
  }
  if (next === 'off') {
    if (isAsked) {
      await $.theme.clear()
    }
    showStatus($)

    return undefined
  }

  const set = await $.theme.set(LOOKS[next])

  showStatus($)

  return set.isDrawn ? undefined : set.reason
}

// 이 세션의 배경: 전에 정해졌으면 그대로, 새 세션이면 지난 세션의 다음 것
async function sceneOfSession($: EngineInterface): Promise<Choice> {
  const key = PREFIX + (await $.session.id())
  const saved = await $.store.get(key)

  if (isChoice(saved)) {
    return saved
  }

  const last = await $.store.get('lastAuto')
  const index = isChoice(last) ? ROTATION.indexOf(last) : -1
  const picked = ROTATION[(index + 1) % ROTATION.length] ?? 'village'

  await $.store.set('lastAuto', picked)
  await $.store.set(key, picked)

  const keys = (await $.store.keys()).filter(name => name.startsWith(PREFIX))

  for (const old of keys.slice(0, Math.max(0, keys.length - KEPT))) {
    if (old !== key) {
      await $.store.delete(old)
    }
  }

  return picked
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: COMMAND,
      description: '배경 바꾸기: 눈(마을) · 트리 · 어항 · 끄기 · 켜기. 이름 없이 쓰면 다음 배경으로 넘어간다',
      argumentHint: '눈 | 트리 | 어항 | 끄기 | 켜기',
      immediate: true,
    })

    const problem = await show($, await sceneOfSession($), false)

    if (problem !== undefined) {
      $.ui.status(problem)
    }
    try {
      const usage = await $.session.usage()

      apply($, usage.rateLimits)
    } catch (error) {
      $.ui.log(String(error))
    }

    return next(e)
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    const word = e.args.trim().toLowerCase()
    let wanted: Choice

    if (word === '') {
      wanted = ORDER[(ORDER.indexOf(choice) + 1) % ORDER.length] ?? 'village'
    } else if (word === '켜기' || word === 'on') {
      wanted = lastOn
    } else if (WORDS.has(word)) {
      wanted = WORDS.get(word) ?? 'village'
    } else {
      return {
        text: `모르는 이름: ${word}. 쓸 수 있는 것: 눈 · 트리 · 어항 · 끄기 · 켜기 (지금: ${NAMES[choice]})`,
        isTextDisplayOnly: true,
      }
    }

    const problem = await show($, wanted, true)

    await $.store.set(PREFIX + (await $.session.id()), wanted)

    const tail = problem === undefined ? '' : ` (그려지지 않음: ${problem})`

    return {
      text: `배경: ${NAMES[wanted]}. 이 세션에만 적용된다.${tail}`,
      isTextDisplayOnly: true,
    }
  }).catch(() => ({ text: '배경을 바꾸지 못했다. 다시 해 보세요.', isTextDisplayOnly: true }))

  on('session.measure', ($, e, next) => {
    if (e.changed.includes('rateLimits')) {
      apply($, e.rateLimits)
    }

    return next(e)
  })

  on('ui.render', { component: 'Backdrop' }, ($, e, next) => {
    if (e.surface !== 'desktop' && e.surface !== 'mobile') {
      return next(e)
    }

    const { Shader, Svg } = $.ui.resolve(e)
    const percent = Math.round(level * 100)
    const weekPercent = Math.round(week * 100)

    if (e.props.scene === SCENES.village) {
      return (
        <Shader module="./village.ts" values={{ level, week }}>
          <Svg
            source={villageStill(percent, weekPercent)}
            alt={`5시간 사용량 ${percent}%만큼 눈이 쌓인 마을, 주간 ${weekPercent}% 리본`}
          />
        </Shader>
      )
    }
    if (e.props.scene === SCENES.tree) {
      return <Svg source={TREE_SCENE} alt="눈 내리는 밤, 크리스마스 트리와 눈사람과 가로등" isInteractive />
    }
    if (e.props.scene === SCENES.aquarium) {
      return (
        <Shader module="./tide.ts" values={{ level, week }}>
          <Svg
            source={aquariumStill(percent, weekPercent)}
            alt={`5시간 사용량 ${percent}%만큼 찬 물, 주간 ${weekPercent}% 물때 선`}
          />
        </Shader>
      )
    }

    return next(e)
  })
}
