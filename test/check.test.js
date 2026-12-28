import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { check as checkFiles } from '../bin/check.js'

// スキルに載せている書き方の見本を、そのまま正しい例として使う。
const skill = readFileSync(new URL('../.claude/skills/tane/SKILL.md', import.meta.url), 'utf8')
const sample = skill.match(/```gherkin\n([\s\S]*?)```/)[1]
const good = sample.replace(' @未確認', '')

const check = (source) => checkFiles([{ file: 'a.tane', source }])

function lineOf(source, text) {
  return source.split('\n').findIndex((line) => line.includes(text)) + 1
}

function edit(from, to) {
  assert.ok(good.includes(from), `見本に「${from}」がない`)
  return good.replace(from, to)
}

test('スキルの見本は、@未確認 のほかに問題がない', () => {
  assert.deepEqual(check(good), {
    ruleCounts: [{ file: 'a.tane', count: 2 }],
    complete: [],
    checkable: [],
    consistent: [],
    unconfirmed: [],
  })
  const { unconfirmed } = check(sample)
  assert.deepEqual(unconfirmed.map(({ line }) => line), [lineOf(sample, '@未確認')])
})

test('要る項目が欠けていると見つける', () => {
  for (const item of ['外とのつながり: なし', 'しないこと: ログイン、外貨', '自由に決めてよいこと: 見た目、使う技術']) {
    const { complete } = check(edit(item, ''))
    assert.equal(complete.length, 1)
    assert.match(complete[0].message, new RegExp(`「${item.split(':')[0]}」がない`))
  }
})

test('項目の中身と、目的が空だと見つける', () => {
  const empty = edit('しないこと: ログイン、外貨', 'しないこと:')
  assert.deepEqual(check(empty).complete.map(({ line }) => line), [lineOf(empty, 'しないこと')])
  const noPurpose = edit('旅行や飲み会で、最後に誰が誰にいくら渡せばよいかがすぐわかる。', '')
  assert.match(check(noPurpose).complete[0].message, /目的がない/)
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
  assert.match(check(noExample).checkable[0].message, /「いい感じに動く」に例/)
  assert.equal(check(noExample).checkable[0].line, lineOf(noExample, 'いい感じ'))
  const noOutcome = edit('ならば 負担は A が334円、B と C が333円', '')
  assert.match(check(noOutcome).checkable[0].message, /「ならば」/)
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
  assert.match(check(outline).checkable[0].message, /表に値がない/)
  assert.deepEqual(check(outline + '        | 0 |\n').checkable, [])

  const inCell = `${good}
  ルール: 金額を並べる
    シナリオアウトライン: 表の中の値
      もし 次の金額を入れる
        | <金額> |
      ならば 支払いは増えない
`
  assert.match(check(inCell).checkable[0].message, /表に値がない/)
})

test('Gherkin として読めない時は、行番号を出す', () => {
  const broken = edit('もし Aが1000円払う', 'たとえば Aが1000円払う')
  assert.deepEqual(check(broken).unreadable.map(({ line }) => line), [lineOf(broken, 'たとえば')])
  assert.match(check(good.replace('# language: ja\n', '')).unreadable[0].message, /# language: ja/)
  assert.match(check('').unreadable[0].message, /「機能:」/)
})

const feature = `# language: ja
機能: 精算
  渡し終えたかがわかる。

  ルール: 渡したら、印が付く
    シナリオ: 1人が渡す
      もし Bが渡す
      ならば Bに「済み」と出る
`
const checkApp = (app, source) =>
  checkFiles([{ file: 'アプリ.tane', source: app }, { file: '精算.tane', source }])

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
  assert.deepEqual(complete.map(({ file, line }) => [file, line]), [['精算.tane', lineOf(source, '外貨')]])
})

test('同じ言葉と、ファイルをまたいだ同じルールを見つける', () => {
  const repeatedWord = edit('- 負担:', '- 参加者: 会の全員\n  - 負担:')
  assert.match(check(repeatedWord).consistent[0].message, /言葉「参加者」/)
  const source = feature.replace('渡したら、印が付く', '余りは、先に追加した人から1円ずつ持つ')
  const [problem] = checkApp(good, source).consistent
  assert.equal(problem.file, '精算.tane')
  assert.match(problem.message, /アプリ\.tane:\d+ にもある/)
})

test('コマンドは、下書きなら1、読めなければ2を返し、判定できないものを合格と言わない', () => {
  const path = (relative) => fileURLToPath(new URL(relative, import.meta.url))
  const run = (...args) => spawnSync(process.execPath, [path('../bin/tane.js'), ...args], { encoding: 'utf8' })
  const draft = run(path('../見本/冷蔵庫メモ.tane'))
  assert.equal(draft.status, 1)
  assert.match(draft.stdout, /4\. これだけで作れる: 機械ではわからない/)
  assert.doesNotMatch(draft.stdout, /合格/)
  assert.match(run(path('../見本/まちの図書室')).stdout, /ルール 22個/)
  assert.equal(run('ない.tane').status, 2)
  assert.equal(run().status, 2)
})
