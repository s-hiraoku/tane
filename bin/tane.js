#!/usr/bin/env node
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { check } from './check.js'

const APP_FILE = 'アプリ.tane'
/** 1ファイルのルールがこれを超えたら、分けることをすすめる。 */
const RULES_PER_FILE = 20

const paths = process.argv.slice(2)
if (paths.length === 0 || paths.some((path) => path.startsWith('-'))) {
  console.error('使い方: tane アプリ名.tane または tane アプリ名のフォルダ')
  process.exit(2)
}
process.exitCode = Math.max(...paths.map(report))

/** 結果を表示し、終了コードを返す。0: 機械でわかる問題なし、1: 下書き、2: 読めない */
function report(path) {
  let files
  try {
    files = listFiles(path).map((file) => ({ file, source: readFileSync(file, 'utf8') }))
  } catch (error) {
    if (!error.code) throw error
    console.error(`${error.path ?? path}: 開けない（${error.code}）`)
    return 2
  }

  const result = check(files)
  const list = (problems) => {
    for (const { file, line, message } of problems) console.log(`   ${file}:${line}: ${message}`)
  }
  if (result.unreadable) {
    console.log(`${path}: Gherkin として読めない`)
    list(result.unreadable)
    return 2
  }

  const { ruleCounts, complete, checkable, consistent, unconfirmed } = result
  const total = ruleCounts.reduce((sum, { count }) => sum + count, 0)
  console.log(`${path}: ルール ${total}個`)
  for (const { file, count } of ruleCounts) {
    if (files.length > 1) console.log(`   ${file}: ${count}個`)
    if (count > RULES_PER_FILE) {
      console.log(`   ${file}: ルールが${RULES_PER_FILE}個を超えた。機能ごとのファイルに分けると読みやすい`)
    }
  }
  console.log(`1. そろっている: ${complete.length ? 'いいえ' : '書く場所はそろっている。中身は AI の確認が要る'}`)
  list(complete)
  console.log(
    `2. 確かめられる: ${checkable.length ? 'いいえ' : 'どのルールにも例がある。結果で合否がわかるかは AI の確認が要る'}`
  )
  list(checkable)
  console.log(
    `3. 食い違わない: ${consistent.length ? 'いいえ' : '同じ言葉やルールの重なりはない。中身の食い違いは AI の確認が要る'}`
  )
  list(consistent)
  console.log('4. これだけで作れる: 機械ではわからない。対話に加わっていない AI か人の確認が要る')
  console.log(
    `5. 人が合っていると言った: ${unconfirmed.length ? `いいえ。@未確認 が${unconfirmed.length}個残っている` : '@未確認 は残っていない'}`
  )
  list(unconfirmed)

  const draft = complete.length + checkable.length + consistent.length + unconfirmed.length > 0
  console.log(draft ? '結果: 下書き' : '結果: 機械でわかる問題はない。残りの確認が済むまでは、まだ下書き')
  return draft ? 1 : 0
}

/** 調べるファイルの並び。フォルダなら アプリ.tane を先頭にし、入れ子のフォルダにあるものは知らせるだけにする。 */
function listFiles(path) {
  if (!statSync(path).isDirectory()) return [path]
  const genes = readdirSync(path, { recursive: true }).filter((name) => name.endsWith('.tane'))
  const nested = genes.filter((name) => dirname(name) !== '.')
  for (const name of nested) console.log(`${join(path, name)}: 入れ子のフォルダにあるので調べない`)
  const features = genes
    .filter((name) => !nested.includes(name) && name.normalize('NFC') !== APP_FILE)
    .map((name) => join(path, name))
    .sort()
  return [join(path, APP_FILE), ...features]
}
