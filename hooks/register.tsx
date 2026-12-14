import type { EngineInterface, Register, SessionRateLimit, ThemeSetArgs } from 'claude-code'
import { FOREST_SCENE } from './forest-scene'
import { pondScene } from './pond-scene'
import { seoulScene } from './seoul-scene'
import { TREE_SCENE } from './tree-scene'

// 배경 종류. 새 세션마다 ROTATION 순서로 다음 배경이 켜지고,
// 세션별 배경은 $.store에 남아 그 세션을 다시 열어도 같은 배경이다.
type Choice = 'pond' | 'forest' | 'tree' | 'seoul' | 'off'

const COMMAND = 'backdrop'
const ORDER: readonly Choice[] = ['pond', 'forest', 'tree', 'seoul', 'off']
const ROTATION: readonly Choice[] = ['pond', 'forest', 'tree', 'seoul']
// 기억해 두는 세션 수. 넘으면 오래된 것부터 지운다.
const KEPT = 200
const PREFIX = 'session:'
const NAMES: Record<Choice, string> = { pond: '어항', forest: '안개 숲', tree: '트리', seoul: '서울', off: '끄기' }
const WORDS = new Map<string, Choice>(Object.entries({
  어항: 'pond',
  난주: 'pond',
  '난주 어항': 'pond',
  복어: 'pond',
  물: 'pond',
  fish: 'pond',
  aquarium: 'pond',
  pond: 'pond',
  숲: 'forest',
  안개: 'forest',
  '안개 숲': 'forest',
  안개숲: 'forest',
  forest: 'forest',
  트리: 'tree',
  크리스마스: 'tree',
  tree: 'tree',
  서울: 'seoul',
  야경: 'seoul',
  '서울 야경': 'seoul',
  seoul: 'seoul',
  끄기: 'off',
  off: 'off',
} satisfies Record<string, Choice>))

const SCENES: Record<Exclude<Choice, 'off'>, string> = {
  pond: 'usage-tide-pond',
  forest: 'usage-tide-forest',
  tree: 'usage-tide-tree',
  seoul: 'usage-tide-seoul',
}

const LOOKS: Record<Exclude<Choice, 'off'>, ThemeSetArgs> = {
  pond: {
    backdrop: { scene: SCENES.pond, glass: { blur: 14, tint: '#0a2236', opacity: 0.34 } },
    overrideColorScheme: 'dark',
  },
  forest: {
    backdrop: { scene: SCENES.forest, glass: { blur: 14, tint: '#141816', opacity: 0.34 } },
    overrideColorScheme: 'dark',
  },
  tree: {
    backdrop: { scene: SCENES.tree, glass: { blur: 14, tint: '#0d0c24', opacity: 0.34 } },
    overrideColorScheme: 'dark',
  },
  seoul: {
    backdrop: { scene: SCENES.seoul, glass: { blur: 14, tint: '#0c0a0d', opacity: 0.34 } },
    overrideColorScheme: 'dark',
  },
}

// 지금 배경, 5시간·주간 사용량(0~1)
let choice: Choice = 'pond'
// 끄기 전에 켜져 있던 배경('켜기'가 되돌린다)
let lastOn: Choice = 'pond'
let level = 0
let week = 0
let usageText: string | undefined
// 마지막으로 만든 어항. 사용량이 그대로면 같은 글자를 돌려줘 헤엄이 끊기지 않는다
let pond = { key: '', source: { back: '', front: '' } }

function pondSource(): { back: string; front: string } {
  const key = `${level}:${week}`

  if (pond.key !== key) {
    pond = { key, source: pondScene(level, week, Date.now()) }
  }

  return pond.source
}

// 마지막으로 만든 서울 야경. 사용량이 그대로면 같은 글자를 돌려줘 움직임이 끊기지 않는다
let seoul = { key: '', source: '' }

function seoulSource(): string {
  const key = `${level}:${week}`

  if (seoul.key !== key) {
    seoul = { key, source: seoulScene(level, week) }
  }

  return seoul.source
}

function isChoice(value: unknown): value is Choice {
  return value === 'pond' || value === 'forest' || value === 'tree' || value === 'seoul' || value === 'off'
}

function percentOf(limits: readonly SessionRateLimit[], kind: string): number | undefined {
  const window = limits.find(limit => limit.kind === kind)

  return window === undefined ? undefined : Math.min(100, Math.max(0, window.percentUsed))
}

function showStatus($: EngineInterface): void {
  if (usageText === undefined) {
    return
  }

  const icon = choice === 'pond' ? '🐠 ' : choice === 'forest' ? '🌲 ' : choice === 'tree' ? '🎄 ' : choice === 'seoul' ? '🌃 ' : ''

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
  const picked = ROTATION[(index + 1) % ROTATION.length] ?? 'pond'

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
      aliases: ['usage-tide'],
      description: '배경 바꾸기: 어항 · 숲(안개 숲) · 트리 · 서울(야경) · 끄기 · 켜기. 이름 없이 쓰면 다음 배경으로 넘어간다',
      argumentHint: '어항 | 숲 | 트리 | 서울 | 끄기 | 켜기',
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
      wanted = ORDER[(ORDER.indexOf(choice) + 1) % ORDER.length] ?? 'pond'
    } else if (word === '켜기' || word === 'on') {
      wanted = lastOn
    } else if (WORDS.has(word)) {
      wanted = WORDS.get(word) ?? 'pond'
    } else {
      return {
        text: `모르는 이름: ${word}. 쓸 수 있는 것: 어항 · 숲 · 트리 · 서울 · 끄기 · 켜기 (지금: ${NAMES[choice]})`,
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

    const { Box, Shader, Svg } = $.ui.resolve(e)
    const percent = Math.round(level * 100)
    const weekPercent = Math.round(week * 100)

    if (e.props.scene === SCENES.pond) {
      const { back, front } = pondSource()

      // 두 장을 겹친다. 뒷장이 자리를 잡고 앞장이 그 위에 올라간다
      return (
        <Box position="relative" width="100%" height="100%">
          <Box position="absolute" top={0} left={0} width="100%" height="100%">
            <Svg
              source={back}
              alt={`5시간 사용량 ${percent}%만큼 물이 찬 어항, 난주·흑룡안·엔젤피시·디스커스·콩복어·베타·구피·네온테트라·라스보라·클라운 로치·코리도라스·체리새우, 주간 ${weekPercent}% 높이의 달팽이`}
              isInteractive
            />
          </Box>
          <Box position="absolute" top={0} left={0} width="100%" height="100%">
            <Svg source={front} alt="어항 앞쪽: 가까운 물고기와 물 윗면" isInteractive />
          </Box>
        </Box>
      )
    }
    if (e.props.scene === SCENES.forest) {
      return (
        <Shader module="./fog.ts" values={{ level, week }}>
          <Svg
            source={FOREST_SCENE}
            alt={`안개 낀 가문비나무 숲: 5시간 사용량 ${percent}%만큼 차오른 안개, 주간 사용량 ${weekPercent}%만큼 모인 기러기`}
          />
        </Shader>
      )
    }
    if (e.props.scene === SCENES.tree) {
      return <Svg source={TREE_SCENE} alt="눈 내리는 밤, 크리스마스 트리와 눈사람과 가로등" isInteractive />
    }
    if (e.props.scene === SCENES.seoul) {
      return (
        <Svg
          source={seoulSource()}
          alt={`서울 야경: 달과 남산타워, 한강 다리, 5시간 사용량 ${percent}%만큼 아래층부터 불이 켜진 롯데월드타워, 주간 사용량 ${weekPercent}%(70%를 넘으면 남산타워 기둥에 붉은 조명이 켜진다)`}
          isInteractive
        />
      )
    }

    return next(e)
  })
}
