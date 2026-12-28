#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { check } from './check.js'

const files = process.argv.slice(2)
if (files.length === 0 || files.some((file) => file.startsWith('-'))) {
  console.error('使い方: tane アプリ名.tane')
  process.exit(2)
}
process.exitCode = Math.max(...files.map(report))

/** 結果を表示し、終了コードを返す。0: 機械でわかる問題なし、1: 下書き、2: 読めない */
function report(file) {
  let source
  try {
    source = readFileSync(file, 'utf8')
  } catch (error) {
    console.error(`${file}: 開けない（${error.code}）`)
    return 2
  }

  const result = check(source)
  const list = (problems) => {
    for (const { line, message } of problems) console.log(`   ${file}:${line}: ${message}`)
  }
  if (result.unreadable) {
    console.log(`${file}: Gherkin として読めない`)
    list(result.unreadable)
    return 2
  }

  const { ruleCount, complete, checkable, unconfirmed } = result
  console.log(`${file}: ルール ${ruleCount}個`)
  console.log(`1. そろっている: ${complete.length ? 'いいえ' : '書く場所はそろっている。中身は AI の確認が要る'}`)
  list(complete)
  console.log(
    `2. 確かめられる: ${checkable.length ? 'いいえ' : 'どのルールにも例がある。結果で合否がわかるかは AI の確認が要る'}`
  )
  list(checkable)
  console.log('3. 食い違わない: 機械ではわからない。AI の確認が要る')
  console.log('4. これだけで作れる: 機械ではわからない。対話に加わっていない AI か人の確認が要る')
  console.log(
    `5. 人が合っていると言った: ${unconfirmed.length ? `いいえ。@未確認 が${unconfirmed.length}個残っている` : '@未確認 は残っていない'}`
  )
  list(unconfirmed)

  const draft = complete.length + checkable.length + unconfirmed.length > 0
  console.log(draft ? '結果: 下書き' : '結果: 機械でわかる問題はない。残りの確認が済むまでは、まだ下書き')
  return draft ? 1 : 0
}
