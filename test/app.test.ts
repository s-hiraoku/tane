// アプリの PR の検査と、tane への送信を確かめる。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, test } from 'node:test'
import { init } from '../bin/init.ts'
import { checkPr } from '../bin/pr.ts'
import { crashIssue, reportProblems, send, toIssue } from '../bin/report.ts'
import type { Issue, Request } from '../bin/report.ts'

const gene = `# language: ja
機能: たなメモ
  家にある物を覚えておく。

  ルール: 名前を入れて足す
    シナリオ: 1つ足す
      もし 「牛乳」を足す
      ならば 一覧に「牛乳」がある
`
const grown = `${gene}
  ルール: 同じ名前は1つにまとめる
    シナリオ: 2回足す
      もし 「牛乳」を2回足す
      ならば 一覧の「牛乳」は1つ
`
const report = `# 同じ物を2回足した時

## 種類
聞き漏らし

## アプリの種類
在庫の記録

## 見つかったこと
同じ物が2つ並んだ。

## どう聞いていれば気づけたか
同じ物をもう一度足したら、どうなるか。
`
const REPORT = '.tane/報告/2027-01-02-重なり.md'
const names = ['hanako', 'tana-memo', 'たなメモ']

/** 一度作ったアプリに files の変更を足した PR を作って調べる。 */
async function judge(files: Record<string, string>, body = '') {
  const repo = mkdtempSync(join(tmpdir(), 'tane-app-'))
  const git = (...args: string[]) => {
    const { status, stderr } = spawnSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' })
    assert.equal(status, 0, stderr)
  }
  const write = (entries: Record<string, string>) => {
    for (const [name, text] of Object.entries(entries)) {
      mkdirSync(dirname(join(repo, name)), { recursive: true })
      writeFileSync(join(repo, name), text)
    }
    git('add', '-A')
    git('commit', '-qm', '変更')
  }
  try {
    git('init', '-q')
    init(repo)
    write({ 'たなメモ.feature': gene, 'src/app.js': '1\n', 'README.md': 'メモ\n' })
    write(files)
    return await checkPr(repo, body, names, async (number) => number === '12')
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
}

const changedGene = { 'たなメモ.feature': grown, 'src/app.js': '2\n' }

describe('アプリの PR', { concurrency: 4 }, () => {
  test('遺伝子を変えて記録を足した PR は通り、変わることと、送る文が判断メモに出る', async () => {
    const { ok, ready, memo } = await judge({ ...changedGene, [REPORT]: report }, 'tane への気づき: 記録した')
    assert.ok(ok && ready, memo)
    assert.match(memo, /^## 判断メモ: 読むだけです/)
    assert.match(memo, /＋ 同じ名前は1つにまとめる/)
    assert.match(memo, /> 同じ物をもう一度足したら/)
  })

  test('遺伝子を変えたのに記録がない PR は落ち、新しい要望の出どころを書けば通る', async () => {
    for (const [body, expected] of [
      ['tane への気づき: なし', false],
      ['tane への気づき: 新しい要望', false],
      ['tane への気づき: 新しい要望 #99', false],
      ['<!-- tane への気づき: 新しい要望 #12 -->', false],
      ['tane への気づき: 新しい要望 #12', true],
      ['- tane への気づき: 新しい要望 「まとめてほしい」', true],
    ] as const) {
      const { ok, memo } = await judge(changedGene, body)
      assert.equal(ok, expected, `${body}\n${memo}`)
    }
  })

  test('遺伝子を変えずにコードを変えた PR は、動きが変わらない理由がなければ落ちる', async () => {
    const files = { 'src/app.js': '2\n' }
    assert.equal((await judge(files, 'tane への気づき: なし')).ok, false)
    assert.equal((await judge(files, 'tane への気づき: なし\n動きは変わらない: 名前を直しただけ')).ok, true)
    assert.equal((await judge(files, '動きは変わらない: 名前を直しただけ')).ok, false)
  })

  test('タグやコメントだけの変化は、遺伝子が変わったことにしない', async () => {
    const source = gene.replace('  ルール:', '  # 確かめる\n  @未確認\n  ルール:')
    const { ok, memo } = await judge({ 'たなメモ.feature': source })
    assert.ok(ok, memo)
    assert.match(memo, /確認が1個あります[\s\S]*合っていますか: ルール: 名前を入れて足す/)
  })

  test('文書だけの PR には、何も求めない', async () => {
    assert.equal((await judge({ 'README.md': '直した\n' })).ok, true)
  })

  test('検査や tane の決まりを変える PR は、ほかが通っても落とし、人を呼ぶ', async () => {
    for (const [name, text] of [['.github/workflows/tane-check.yml', 'name: 何もしない\n'], ['AGENTS.md', '決まりを消した\n']] as const) {
      const { ok, ready, memo } = await judge({ [name]: text })
      assert.deepEqual([ok, ready], [false, true])
      assert.match(memo, /^## 判断メモ: 検査を変えています/)
    }
  })
})

test('記録に足りない項目や、公開できない中身があれば見つける', () => {
  assert.deepEqual(reportProblems(report, names), [])
  const add = (text: string) => reportProblems(report.replace('同じ物が2つ並んだ。', text), names).join()
  assert.match(add('たなメモで起きた'), /名前「たなメモ」/)
  assert.match(add('Tana-Memo で起きた'), /名前「tana-memo」/)
  assert.match(add('https://example.com/a で起きた'), /URL/)
  assert.match(add('a@example.com が見つけた'), /メールアドレス/)
  assert.match(add('/Users/a/b で起きた'), /ファイルの場所/)
  assert.match(add('C:\\a で起きた'), /ファイルの場所/)
  assert.equal(add('1/2 の量や、読み書き/保存で起きた'), '')
  assert.match(reportProblems(report.replace('どう聞いていれば気づけたか', '問い'), names).join(), /どう聞いていれば気づけたか/)
  assert.match(reportProblems(report.replace('聞き漏らし', 'メモ'), names).join(), /種類/)
})

test('同じ記録は、二度送らない', async () => {
  const stored: Issue[] = []
  const request: Request = async (path, init) => {
    if (!init) return path.endsWith('page=1') ? stored : []
    stored.push(JSON.parse(init.body))
    return {}
  }
  const issues = [toIssue(report), crashIssue(new TypeError('中身'), '0.1.0')]
  assert.equal(await send(issues, request), 2)
  assert.equal(await send([...issues, toIssue(report)], request), 0)
  assert.equal(stored[0]!.title, '聞き漏らし: 同じ物を2回足した時')
  assert.deepEqual(stored[0]!.labels, ['聞き漏らし'])
  assert.doesNotMatch(stored[1]!.body, /中身/)
})

test('記録に、鍵や電話番号の形をした文字があれば、送らない', () => {
  for (const [text, expected] of [['ghp_abcdefghij0123456789', /鍵/], ['090-1234-5678', /電話番号/]] as const) {
    assert.match(reportProblems(`${report}\n${text}\n`, []).join(), expected)
  }
})

test('アプリの種類にアプリの名前を書いても、名前を見逃さない', () => {
  const leaked = report.replace('在庫の記録', 'hanako-zaiko').replace('同じ物が2つ並んだ。', 'hanako-zaiko で、同じ物が2つ並んだ。')
  assert.match(reportProblems(leaked, ['hanako-zaiko']).join(), /名前「hanako-zaiko」が入っている/)
})
