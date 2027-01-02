// 聞き漏らしの例。test/聞き漏らし/<Issue の番号>-<名前>/ に、次のどちらかを置く。
// - 見逃し.feature と 直し.feature: 聞けていなかった遺伝子と、答えを足した遺伝子
// - 誤った指摘.feature: 正しいのに、問題があると言われた遺伝子
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Question } from '../bin/check.ts'

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url))
const root = path('./聞き漏らし')
const cases = existsSync(root) ? readdirSync(root) : []
const run = (file: string) => spawnSync(process.execPath, [path('../bin/tane.ts'), file], { encoding: 'utf8' })

for (const name of cases) {
  const file = (kind: string) => join(root, name, `${kind}.feature`)
  if (existsSync(file('誤った指摘'))) {
    test(`${name}: 正しい遺伝子に、問題があると言わない`, () => {
      const { status, stdout } = run(file('誤った指摘'))
      assert.equal(status, 0, stdout)
    })
    continue
  }
  test(`${name}: 聞き漏らしを見つける`, () => assert.equal(run(file('見逃し')).status, 1))
  test(`${name}: 答えを足すと、問題がなくなる`, () => {
    const { status, stdout } = run(file('直し'))
    assert.equal(status, 0, stdout)
  })
}

test('問いの表は、形がそろい、どの問いにも元の Issue の例がある', () => {
  const questions: Question[] = JSON.parse(readFileSync(path('../bin/questions.json'), 'utf8'))
  assert.equal(new Set(questions.map(({ id }) => id)).size, questions.length)
  for (const { id, words, ask, issue } of questions) {
    assert.match(id, /^[^\s@]+$/)
    assert.ok(words.length > 0 && words.every(Boolean) && ask, id)
    assert.ok(cases.some((name) => name.startsWith(`${issue}-`)), `${id}: #${issue} の例がない`)
  }
})
