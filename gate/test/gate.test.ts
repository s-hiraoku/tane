// 通す条件が、わざと壊した PR で本当に落ちるかを確かめる。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { gate } from '../gate.ts'

const root = fileURLToPath(new URL('../..', import.meta.url))
const SKILL = '.claude/skills/tane/SKILL.md'

const gene = (rule: string) => `# language: ja
機能: 写真の整理
  撮った写真を、日付ごとに分ける。

  言葉
  - 写真: 撮った日を持つ画像

  外とのつながり: なし
  しないこと: 加工
  自由に決めてよいこと: 見た目

${rule}
    シナリオ: 1枚ある
      前提 1月5日に撮った写真がある
      もし 整理する
      ならば 「1月5日」の中に、その写真がある
`
const missed = gene('  ルール: 写真を日付の名前のフォルダへ移動する')
const question = { id: '移動先', words: ['移動'], ask: '移動先に同じ名前の物があれば、どうするか。', issue: 900 }
const improvement = {
  '種類/共通/問い.json': JSON.stringify([question]),
  'test/聞き漏らし/900-移動先/見逃し.feature': missed,
  'test/聞き漏らし/900-移動先/直し.feature': missed.replace('  ルール:', '  @問い:移動先\n  ルール:'),
}

/**
 * 調べる PR に入れるテスト。通す条件は1つの PR でテストを3回動かすので、tane の全部のテストを入れると、とても遅くなる。
 * 全部のテストは npm test が別に動かす。ここでは、条件が落ちるかを確かめるのに要る物だけにする。
 */
const TESTS = ['test/cases.test.ts', 'test/seed.test.ts']
const TAG_TEST = 'test/tag.test.ts'
const tagTest = `import assert from 'node:assert/strict'
import { test } from 'node:test'
import { check } from '../bin/check.ts'

test('タグの書き間違いを見つける', () => {
  const source = ${JSON.stringify(gene('  @人がみる\n  ルール: 写真を分ける'))}
  assert.match(JSON.stringify(check([{ file: 'a.feature', source }])), /書き間違いかもしれない/)
})
`

/** 今の tane に files の変更を足した PR を作り、通す条件にかける。値が undefined のファイルは消す。 */
async function judge(files: Record<string, string | undefined>, body?: string) {
  const repo = mkdtempSync(join(tmpdir(), 'tane-pr-'))
  const git = (...args: string[]) => {
    const { status, stderr } = spawnSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' })
    assert.equal(status, 0, stderr)
  }
  try {
    for (const name of ['bin', '種類', ...TESTS, 'gate', '見本', '.claude', 'package.json', 'package-lock.json']) {
      cpSync(join(root, name), join(repo, name), { recursive: true })
    }
    writeFileSync(join(repo, '種類/共通/問い.json'), '[]')
    writeFileSync(join(repo, TAG_TEST), tagTest)
    mkdirSync(join(repo, 'test/聞き漏らし'))
    git('init', '-q')
    git('add', '-A')
    git('commit', '-qm', '直す前')
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(repo, name)), { recursive: true })
      if (text === undefined) rmSync(join(repo, name))
      else writeFileSync(join(repo, name), text)
    }
    git('add', '-A')
    git('commit', '-qm', '直した後')
    return await gate(repo, body)
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
}

function assertFails(result: Awaited<ReturnType<typeof gate>>, condition: string) {
  assert.equal(result.ok, false)
  assert.equal(result.ready, false)
  assert.ok(result.memo.split('### 満たしていない条件')[1]?.split('###')[0]?.includes(condition), result.memo)
}

const read = (name: string) => readFileSync(join(root, name), 'utf8')

describe('通す条件', { concurrency: 4 }, () => {
  test('見逃しを直した PR は通り、直す前と後の結果が判断メモに並ぶ', async () => {
    const { ok, ready, memo } = await judge(improvement)
    assert.ok(ok && ready, memo)
    assert.match(memo, /^## 判断メモ: 読むだけです/)
    assert.match(memo, /＋ 【共通】「移動」が出たら聞く: .*（#900）/)
    assert.match(memo, /直す前: 指摘なし\n直した後: 「移動」がある/)
  })

  test('直したことを示す例がない PR は落ちる', async () => {
    assertFails(await judge({ 'bin/init.ts': `${read('bin/init.ts')}\n// 何かを変えた\n` }), '直す前は失敗し')
  })

  test('直す前から見つかっていた例は、直した証拠にならない', async () => {
    const broken = missed.replace('  しないこと: 加工\n', '')
    const files = { 'bin/init.ts': `${read('bin/init.ts')}\n`, 'test/聞き漏らし/900-移動先/見逃し.feature': broken, 'test/聞き漏らし/900-移動先/直し.feature': missed }
    assertFails(await judge(files), '直す前は失敗し')
  })

  test('良い見本に新しい指摘が出る PR は落ちる', async () => {
    const noisy = { ...improvement, '種類/共通/問い.json': JSON.stringify([{ ...question, words: ['移動', '予約'] }]) }
    assertFails(await judge(noisy), '良い見本に')
  })

  test('テストを消しても、直す前のテストで見つかる', async () => {
    const broken = read('bin/check.ts').replace("const KNOWN_TAGS = [UNCONFIRMED, '@人が見る']", 'const KNOWN_TAGS = [UNCONFIRMED]')
    assertFails(await judge({ ...improvement, 'bin/check.ts': broken, [TAG_TEST]: undefined }), '直す前からあるテストも通る')
  })

  test('テストが1件も動かない PR は落ちる', async () => {
    const none = Object.fromEntries([...TESTS, TAG_TEST].map((name) => [name, undefined]))
    assertFails(await judge(none), 'テストが1件以上動き')
  })

  test('テストが途中で止まった PR は、そこまで通っていても落ちる', async () => {
    const stopped = "import { test } from 'node:test'\ntest('止める', () => process.kill(process.ppid, 'SIGKILL'))\n"
    const result = await judge({ 'test/zz.test.ts': stopped })
    assertFails(result, 'テストが1件以上動き')
    assert.match(result.memo, /最後まで動かなかった|動いたテストが0件/)
  })

  test('スキルを変える PR は、文字数を増やさず、理由と結果がある時だけ通る', async () => {
    const body = '## 機械で直せない理由\n手がかりになる言葉がない\n\n## 比べた結果\n3回中3回聞けた'
    const shorter = { [SKILL]: read(SKILL).replace('人は形式を知らなくてかまいません。', '') }
    const { ok, memo } = await judge(shorter, body)
    assert.ok(ok, memo)
    assert.match(memo, /確認が1つあります/)
    assert.match(memo, /> 手がかりになる言葉がない/)
    assertFails(await judge(shorter, '## 機械で直せない理由\n<!-- ここに書く -->\n## 比べた結果\n良くなった'), '理由と、比べた結果')
    assertFails(await judge({ [SKILL]: `${read(SKILL)}\n長くする\n` }, body), '文字数が増えていない')
  })

  test('新しい種は、成り立っていれば通り、汎用かを人に聞く', async () => {
    const seed = missed
      .replace('  言葉\n', '  どんな時に使うか: 写真やファイルを分けるアプリ\n\n  言葉\n')
      .replace('自由に決めてよいこと: 見た目\n', '自由に決めてよいこと: 見た目\n\n  対話で決めること\n  - 何ごとに分けるか\n')
      .replace('へ移動する', 'へ3秒で移動する')
    const { ok, memo } = await judge({ '種類/整理/種.feature': seed })
    assert.ok(ok, memo)
    assert.match(memo, /^## 判断メモ: 確認が1つあります/)
    assert.match(memo, /種「整理」: 写真やファイルを分けるアプリ/)
    assert.match(memo, /値が残っている: .*3秒/)
    assertFails(await judge({ '種類/整理/種.feature': missed }), 'テストが1件以上動き')
  })

  test('通す条件を変える PR は、ほかが通っても落とし、人を呼ぶ', async () => {
    const { ok, ready, memo } = await judge({ ...improvement, 'gate/gate.ts': '// 何でも通す\n' })
    assert.deepEqual([ok, ready], [false, true])
    assert.match(memo, /^## 判断メモ: 検査を変えています/)
    assert.match(memo, /`gate\/gate\.ts`/)
  })
})
