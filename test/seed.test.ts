import assert from 'node:assert/strict'
import { test } from 'node:test'
import { check, itemOf, ORIGIN, UNCONFIRMED } from '../bin/check.ts'
import { readSeeds } from '../bin/kinds.ts'
import { leaks } from '../bin/report.ts'
import { compareTrial, seedList, seedNotices, seedProblems, startFrom } from '../bin/seed.ts'

const seed = `# language: ja
機能: 予約
  同じ枠を取り合う人たちが、もめずに使える。

  どんな時に使うか: 時間や席の枠を、何人かで取り合うアプリ

  言葉
  - 枠: 1組だけが使える時間

  外とのつながり: なし
  しないこと: 支払い
  自由に決めてよいこと: 見た目

  対話で決めること
  - いつまで取り消せるか

  ルール: 同じ枠に、二重に予約できない
    シナリオ: 先に取られている
      前提 Aが10時の枠を予約している
      もし Bが10時の枠を予約する
      ならば Bの予約は増えない

  @人が見る
  ルール: 空いている枠が、すぐわかる
    シナリオ: 初めて開く
      もし 初めての人に見せる
      ならば 空いている枠を答えられる
`

test('今ある種は、どれも種として成り立っている', () => {
  for (const [name, source] of readSeeds()) assert.deepEqual(seedProblems(name, source), [], name)
})

test('一覧には、名前と、どんな時に使うかだけが出る', () => {
  assert.deepEqual(seedList(new Map([['予約', seed]])), ['予約: 時間や席の枠を、何人かで取り合うアプリ'])
})

test('写すと、すべてのルールと例と説明文に @未確認 が付き、もとの種がわかる', () => {
  const copy = startFrom('予約', seed)
  const result = check([{ file: 'a.feature', source: copy }])
  assert.ok(!result.unreadable)
  assert.deepEqual(result.complete, [])
  // 目的、言葉、外とのつながり、しないこと、自由に決めてよいこと、ルール2つ、シナリオ2つ。
  assert.equal(result.unconfirmed.length, 9)
  assert.match(copy, /@人が見る @未確認\n  ルール: 空いている枠/)
  assert.match(itemOf(copy, ORIGIN)!, /^予約（版 [0-9a-f]{8}）$/)
  assert.doesNotMatch(copy, /どんな時に使うか/)
  assert.doesNotMatch(copy, /\n{3,}/)
})

test('例の中の文章は、空の行も含めてそのまま写す', () => {
  const text = '      """\n      一\n\n\n      二\n      """\n'
  assert.ok(startFrom('予約', seed.replace('を予約する\n', `を予約する\n${text}`)).includes(text))
})

const questions = [{ id: '外の物', kind: '共通', words: ['上書き'], ask: '何かが消えないか。', issue: 1 }]

test('種として足りない所を見つける', () => {
  assert.deepEqual(seedProblems('予約', seed, questions), [])
  for (const [from, to, expected] of [
    ['  どんな時に使うか: 時間や席の枠を、何人かで取り合うアプリ\n', '', /「どんな時に使うか」がない/],
    ['  対話で決めること\n  - いつまで取り消せるか\n', '', /「対話で決めること」がない/],
    ['  @人が見る\n', `  @人が見る ${UNCONFIRMED}\n`, /@未確認 が残っている/],
    ['  しないこと: 支払い\n', '', /「しないこと」がない/],
    ['Bの予約は増えない', '予約を上書きしない', /「上書き」がある/],
    ['ルール: 同じ枠', 'るーる 同じ枠', /./],
  ] as const) {
    assert.ok(seed.includes(from), from)
    assert.match(seedProblems('予約', seed.replace(from, to), questions).join('\n'), expected)
  }
})

test('登録する前に、元のアプリの名前と、鍵や連絡先の形をした文字を見つける', () => {
  const found = (text: string) => leaks(`${seed}\n${text}`, ['hana-yoyaku', '予約'], ['予約'])
  assert.deepEqual(found(''), [])
  for (const [text, expected] of [
    ['hana-yoyaku', /名前「hana-yoyaku」/],
    ['ghp_abcdefghij0123456789', /鍵/],
    ['a@example.com', /メールアドレス/],
    ['090-1234-5678', /電話番号/],
    ['/home/hana/app', /ファイルの場所/],
  ] as const) assert.match(found(text).join(), expected)
})

test('ルールと説明文に残った値を、人に見せる', () => {
  assert.deepEqual(seedNotices(seed), [])
  const fixed = seed.replace('二重に予約できない', '二重に予約できず、18時まで取り消せる')
  assert.deepEqual(seedNotices(fixed), ['同じ枠に、二重に予約できず、18時まで取り消せる'])
})

test('別のアプリで使われなかったルールを、汎用ではない候補にする', () => {
  const copied = startFrom('予約', seed)
  assert.match(compareTrial(seed, copied).problems.join(), /いつまで取り消せるか/)
  const trial = copied.replace('  - いつまで取り消せるか\n', '').replace('対話で決めること', '対話で決めること: なし')
  assert.deepEqual(compareTrial(seed, trial), { problems: [], dropped: [] })
  assert.deepEqual(compareTrial(seed, trial.replace('空いている枠が、すぐわかる', '空いた席が見える')).dropped, ['空いている枠が、すぐわかる'])
  assert.equal(compareTrial(seed, '').problems.length, 1)
})
