import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { appKinds, check as checkFiles, type Findings, type Source } from '../bin/check.ts'
import type { Question } from '../bin/kinds.ts'

// スキルに載せている書き方の見本を、そのまま正しい例として使う。
const skill = readFileSync(new URL('../.claude/skills/tane/SKILL.md', import.meta.url), 'utf8')
const sample = skill.match(/```gherkin\n([\s\S]*?)```/)![1]!
const good = sample.replace(' @未確認', '')

function findings(files: Source[], questions?: Question[]): Findings {
  const result = checkFiles(files, questions)
  assert.ok(!result.unreadable, 'Gherkin として読めない')
  return result
}

const check = (source: string) => findings([{ file: 'a.feature', source }])
const unreadable = (source: string) => checkFiles([{ file: 'a.feature', source }]).unreadable ?? []

function lineOf(source: string, text: string) {
  return source.split('\n').findIndex((line) => line.includes(text)) + 1
}

function edit(from: string, to: string) {
  assert.ok(good.includes(from), `見本に「${from}」がない`)
  return good.replace(from, to)
}

test('スキルの見本は、@未確認 のほかに問題がない', () => {
  assert.deepEqual(check(good), {
    ruleCounts: [{ file: 'a.feature', count: 2 }],
    complete: [],
    checkable: [],
    consistent: [],
    unanswered: [],
    unconfirmed: [],
  })
  const { unconfirmed } = check(sample)
  assert.deepEqual(unconfirmed.map(({ line }) => line), [lineOf(sample, '@未確認')])
})

test('目的や項目の行の終わりに付けた @未確認 を数える', () => {
  const source = edit('しないこと: ログイン、外貨', 'しないこと: ログイン @未確認\n  しないこと: 外貨').replace(
    'すぐわかる。',
    'すぐわかる。 @未確認'
  )
  const { complete, unconfirmed } = check(source)
  assert.deepEqual(complete, [])
  assert.deepEqual(unconfirmed.map(({ line }) => line), [
    lineOf(source, 'すぐわかる。'),
    lineOf(source, 'しないこと'),
  ])
})

test('要る項目が欠けていると見つける', () => {
  for (const item of ['外とのつながり: なし', 'しないこと: ログイン、外貨', '自由に決めてよいこと: 見た目、使う技術']) {
    const { complete } = check(edit(item, ''))
    assert.equal(complete.length, 1)
    assert.match(complete[0]!.message, new RegExp(`「${item.split(':')[0]}」がない`))
  }
})

test('項目の中身と、目的が空だと見つける', () => {
  const empty = edit('しないこと: ログイン、外貨', 'しないこと:')
  assert.deepEqual(check(empty).complete.map(({ line }) => line), [lineOf(empty, 'しないこと')])
  const noPurpose = edit('旅行や飲み会で、最後に誰が誰にいくら渡せばよいかがすぐわかる。', '')
  assert.match(check(noPurpose).complete[0]!.message, /目的がない/)
})

test('公式の部品が見逃す「ルール:」の書き間違いを、行番号つきで見つける', () => {
  for (const typo of ['ルル: 余りは', 'ルール： 余りは']) {
    const source = edit('ルール: 余りは', typo)
    const lines = check(source).complete.map(({ line }) => line)
    assert.deepEqual(lines, [lineOf(source, typo), lineOf(source, 'シナリオ: 3人で割り切れない')])
  }
})

test('同じ書き間違いが続いても、それぞれの行番号を出す', () => {
  const source = edit('  ルール: 余りは、', '  ルール： 同じ\n  ルール： 同じ\n  ルール: 余りは、')
  const first = lineOf(source, 'ルール： 同じ')
  assert.deepEqual(check(source).complete.map(({ line }) => line), [first, first + 1])
})

test('例のないルールと、結果のない例を見つける', () => {
  const noExample = good + '\n  ルール: いい感じに動く\n'
  assert.match(check(noExample).checkable[0]!.message, /「いい感じに動く」に例/)
  assert.equal(check(noExample).checkable[0]!.line, lineOf(noExample, 'いい感じ'))
  const noOutcome = edit('ならば 負担は A が334円、B と C が333円', '')
  assert.match(check(noOutcome).checkable[0]!.message, /「ならば」/)
})

test('値のない表を見つける', () => {
  const outline = `${good}
  ルール: おかしな金額は断る
    シナリオアウトライン: 金額が正しくない
      もし 金額に「<金額>」を入れる
      ならば 支払いは増えない
      例:
        | 金額 |
`
  assert.match(check(outline).checkable[0]!.message, /表に値がない/)
  assert.deepEqual(check(outline + '        | 0 |\n').checkable, [])

  const inCell = `${good}
  ルール: 金額を並べる
    シナリオアウトライン: 表の中の値
      もし 次の金額を入れる
        | <金額> |
      ならば 支払いは増えない
`
  assert.match(check(inCell).checkable[0]!.message, /表に値がない/)
})

test('Gherkin として読めない時は、行番号を出す', () => {
  const broken = edit('もし Aが1000円払う', 'たとえば Aが1000円払う')
  assert.deepEqual(unreadable(broken).map(({ line }) => line), [lineOf(broken, 'たとえば')])
  assert.match(unreadable(good.replace('# language: ja\n', ''))[0]!.message, /# language: ja/)
  assert.match(unreadable('')[0]!.message, /「機能:」/)
})

const feature = `# language: ja
機能: 精算
  渡し終えたかがわかる。

  ルール: 渡したら、印が付く
    シナリオ: 1人が渡す
      もし Bが渡す
      ならば Bに「済み」と出る
`
const checkApp = (app: string, source: string) =>
  findings([{ file: 'アプリ.feature', source: app }, { file: '精算.feature', source }])

test('複数のファイルを、1つのアプリとして調べる', () => {
  const { ruleCounts, complete, consistent } = checkApp(good, feature)
  assert.deepEqual(ruleCounts.map(({ count }) => count), [2, 1])
  assert.deepEqual([complete, consistent], [[], []])
  const appWithoutRules = good.slice(0, good.indexOf('  ルール:'))
  assert.deepEqual(checkApp(appWithoutRules, feature).complete, [])
})

test('機能のファイルに、全体の項目を書いたら見つける', () => {
  const source = feature.replace('がわかる。', 'がわかる。\n\n  しないこと: 外貨')
  const { complete } = checkApp(good, source)
  assert.deepEqual(complete.map(({ file, line }) => [file, line]), [['精算.feature', lineOf(source, '外貨')]])
})

test('同じ言葉と、ファイルをまたいだ同じルールを見つける', () => {
  const repeatedWord = edit('- 負担:', '- 参加者: 会の全員\n  - 負担:')
  assert.match(check(repeatedWord).consistent[0]!.message, /言葉「参加者」/)
  const source = feature.replace('渡したら、印が付く', '余りは、先に追加した人から1円ずつ持つ')
  const [problem] = checkApp(good, source).consistent
  assert.equal(problem!.file, '精算.feature')
  assert.match(problem!.message, /アプリ\.feature:\d+ にもある/)
})

test('タグの書き間違いを見つける', () => {
  for (const [typo, expected] of [
    ['@未確', '@未確認'],
    ['@人がみる', '@人が見る'],
  ] as const) {
    const source = edit('@人が見る', typo)
    const { complete } = check(source)
    assert.equal(complete.length, 1)
    assert.equal(complete[0]!.line, lineOf(source, typo))
    assert.match(complete[0]!.message, new RegExp(`「${typo}」は「${expected}」`))
  }
  assert.deepEqual(check(edit('@人が見る', '@人が見る @独自タグ')).complete, [])
})

test('機能のファイル名と「機能:」の名前が違うと見つける', () => {
  const { complete } = findings([
    { file: 'アプリ.feature', source: good },
    { file: '支払い.feature', source: feature },
  ])
  assert.deepEqual(
    complete.map(({ file, line }) => [file, line]),
    [['支払い.feature', lineOf(feature, '機能: 精算')]]
  )
  assert.match(complete[0]!.message, /「精算」が、ファイル名「支払い」と違う/)
})

test('コマンドは、下書きなら1、読めなければ2を返し、判定できないものを合格と言わない', () => {
  const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url))
  const run = (...args: string[]) => spawnSync(process.execPath, [path('../bin/tane.ts'), ...args], { encoding: 'utf8' })
  const draft = run(path('../見本/冷蔵庫メモ.feature'))
  assert.equal(draft.status, 1)
  assert.match(draft.stdout, /4\. これだけで作れる: 機械ではわからない/)
  assert.doesNotMatch(draft.stdout, /合格/)
  assert.match(run(path('../見本/まちの図書室')).stdout, /ルール 22個/)
  assert.equal(run('ない.feature').status, 2)
  assert.equal(run().status, 2)
})

test('コマンドは、入れ子のフォルダの .feature を下書きにし、NFD 名の アプリ.feature も読める', () => {
  const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url))
  const run = (...args: string[]) => spawnSync(process.execPath, [path('../bin/tane.ts'), ...args], { encoding: 'utf8' })
  const dir = mkdtempSync(join(tmpdir(), 'tane-test-'))
  try {
    writeFileSync(join(dir, 'アプリ.feature'.normalize('NFD')), good)
    writeFileSync(join(dir, '精算.feature'), feature)
    assert.equal(run(dir).status, 0)

    mkdirSync(join(dir, 'sub'))
    writeFileSync(join(dir, 'sub', '精算.feature'), feature)
    const nested = run(dir)
    assert.equal(nested.status, 1)
    assert.match(nested.stdout, /入れ子のフォルダ/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

const questions = [{ id: '戻せるか', kind: '共通', words: ['支払い', '払う'], ask: '取り消せるか。', issue: 1 }]
const ask = (source: string) => findings([{ file: 'a.feature', source }], questions)

test('言葉が出ているのに答えのない問いを、言葉が最初に出た行で示す', () => {
  const [found, ...rest] = ask(good).unanswered
  assert.deepEqual(rest, [])
  assert.equal(found!.line, lineOf(good, '1000円払う'))
  assert.match(found!.message, /「払う」がある。取り消せるか。（答えの印: @問い:戻せるか）/)
})

test('答えの印を、ルールにも、項目の行の終わりにも付けられる', () => {
  assert.deepEqual(ask(edit('  @人が見る', '  @人が見る @問い:戻せるか')).unanswered, [])
  for (const marks of ['@問い:戻せるか @未確認', '@未確認 @問い:戻せるか']) {
    const source = edit('ログイン、外貨', `ログイン、外貨 ${marks}`)
    const { unanswered, unconfirmed } = ask(source)
    assert.deepEqual(unanswered, [])
    assert.deepEqual(unconfirmed, [{ file: 'a.feature', line: lineOf(source, '外貨'), message: '「しないこと: ログイン、外貨」' }])
  }
  assert.match(ask(edit('@人が見る', '@人が見る @問い:戻せる')).complete[0]!.message, /「@問い:戻せるか」の書き間違い/)
})

test('しないこと、自由に決めてよいこと、コメントにしか言葉がなければ、聞かない', () => {
  const without = good.replaceAll('払', '出')
  assert.deepEqual(ask(without).unanswered, [])
  for (const [from, to] of [['ログイン、外貨', '支払い'], ['見た目、使う技術', '支払い'], ['# language: ja', '# language: ja\n# 支払い']] as const) {
    assert.deepEqual(ask(without.replace(from, to)).unanswered, [])
  }
})

test('別のファイルの言葉と答えも、1つのアプリとして見る', () => {
  const app = good.replaceAll('払', '出')
  const paid = feature.replace('Bが渡す', 'Bが払う')
  const both = (source: string) => findings([{ file: 'アプリ.feature', source: app }, { file: '精算.feature', source }], questions).unanswered
  assert.deepEqual(both(paid).map(({ file, line }) => [file, line]), [['精算.feature', lineOf(paid, '払う')]])
  assert.deepEqual(both(paid.replace('  ルール:', '  @問い:戻せるか\n  ルール:')), [])
})

test('種類ごとの問いは、遺伝子に書いた種類と合う時だけ聞く', () => {
  const booking = [{ ...questions[0]!, kind: '予約' }]
  const askKind = (source: string) => findings([{ file: 'a.feature', source }], booking)
  const withKind = (kind: string) => edit('  言葉\n', `  アプリの種類: ${kind}\n\n  言葉\n`)
  assert.deepEqual(askKind(good).unanswered, [])
  assert.deepEqual(askKind(withKind('ゲーム')).unanswered, [])
  for (const kind of ['予約', 'ゲーム、予約', '予約 @未確認']) assert.equal(askKind(withKind(kind)).unanswered.length, 1, kind)
  assert.deepEqual(askKind(withKind('予約')).complete, [])
  assert.equal(ask(withKind('ゲーム')).unanswered.length, 1)
  const game = [{ ...questions[0]!, kind: 'ゲーム' }]
  assert.equal(findings([{ file: 'a.feature', source: withKind('ゲーム'.normalize('NFD')) }], game).unanswered.length, 1)
  assert.deepEqual(appKinds([{ file: 'a.feature', source: withKind('ゲーム、予約') }]), ['ゲーム', '予約'])
})

test('対話で決めることは、行を消すまで、答えのない問いとして残る', () => {
  const source = edit('  言葉\n', '  対話で決めること\n  - いつまで直せるか\n\n  言葉\n')
  const { complete, unanswered } = check(source)
  assert.deepEqual(complete, [])
  assert.deepEqual(unanswered.map(({ line }) => line), [lineOf(source, 'いつまで直せるか')])
  assert.match(unanswered[0]!.message, /まだ決めていない: いつまで直せるか/)
  assert.deepEqual(check(source.replace('  - いつまで直せるか\n', '')).unanswered, [])
  assert.deepEqual(check(source.replace('- いつまで直せるか', 'なし')).unanswered, [])
})
