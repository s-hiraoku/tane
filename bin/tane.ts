#!/usr/bin/env node
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { appKinds, check } from './check.ts'
import type { Located } from './check.ts'
import { init } from './init.ts'
import { COMMON, readKinds } from './kinds.ts'

const EXT = '.feature'
const APP_FILE = `アプリ${EXT}`
/** 1ファイルのルールがこれを超えたら、分けることをすすめる。 */
const RULES_PER_FILE = 20

const paths = process.argv.slice(2)
if (paths.length === 0 || paths.some((path) => path.startsWith('-'))) {
  console.error('使い方: tane アプリ名.feature または tane アプリ名のフォルダ')
  console.error('        tane init（アプリのリポジトリに、tane の決まりを入れる）')
  process.exit(2)
}
process.exitCode = paths[0] === 'init' && paths.length === 1 ? setUp() : Math.max(...paths.map(report))

/** 今いるフォルダに tane の決まりを入れ、終了コードを返す。 */
function setUp() {
  try {
    const changed = init(process.cwd())
    console.log(changed.length ? `tane の決まりを入れた: ${changed.join('、')}` : 'tane の決まりは、もう入っている')
    console.log('次に本人がすること: 秘密の値 TANE_ISSUE_TOKEN（tane の Issue だけを書ける鍵）を登録し、「tane の検査」を main の必須の検査にする')
    return 0
  } catch (error) {
    console.error(`tane の決まりを入れられない: ${(error as Error).message}`)
    return 2
  }
}

/** 結果を表示し、終了コードを返す。0: 機械でわかる問題なし、1: 下書き、2: 読めない */
function report(path: string) {
  let files
  let nested
  try {
    const listed = listFiles(path)
    nested = listed.nested
    files = listed.paths.map((file) => ({ file, source: readFileSync(file, 'utf8') }))
  } catch (error) {
    const { code, path: failed } = error as NodeJS.ErrnoException
    if (!code) throw error
    console.error(`${failed ?? path}: 開けない（${code}）`)
    return 2
  }

  const result = check(files)
  const list = (problems: Located[]) => {
    for (const { file, line, message } of problems) console.log(`   ${file}:${line}: ${message}`)
  }
  if (result.unreadable) {
    console.log(`${path}: Gherkin として読めない`)
    list(result.unreadable)
    return 2
  }

  const { ruleCounts, complete, checkable, consistent, unanswered, unconfirmed } = result
  const completeProblems = [
    ...complete,
    ...nested.map((file) => ({
      file,
      line: 1,
      message: '入れ子のフォルダにあるので調べない（機能ごとのファイルは直下に置く）',
    })),
  ]
  const total = ruleCounts.reduce((sum, { count }) => sum + count, 0)
  console.log(`${path}: ルール ${total}個`)
  console.log(`アプリの種類: ${describeKinds(appKinds(files))}`)
  for (const { file, count } of ruleCounts) {
    if (files.length > 1) console.log(`   ${file}: ${count}個`)
    if (count > RULES_PER_FILE) {
      console.log(`   ${file}: ルールが${RULES_PER_FILE}個を超えた。機能ごとのファイルに分けると読みやすい`)
    }
  }
  console.log(`1. そろっている: ${completeProblems.length ? 'いいえ' : '書く場所はそろっている。中身は AI の確認が要る'}`)
  list(completeProblems)
  console.log(
    `2. 確かめられる: ${checkable.length ? 'いいえ' : 'どのルールにも例がある。結果で合否がわかるかは AI の確認が要る'}`
  )
  list(checkable)
  console.log(
    `3. 食い違わない: ${consistent.length ? 'いいえ' : '同じ言葉やルールの重なりはない。中身の食い違いは AI の確認が要る'}`
  )
  list(consistent)
  console.log(
    `4. これだけで作れる: ${unanswered.length ? `いいえ。答えのない問いが${unanswered.length}個ある` : '機械ではわからない。対話に加わっていない AI か人の確認が要る'}`
  )
  list(unanswered)
  console.log(
    `5. 人が合っていると言った: ${unconfirmed.length ? `いいえ。@未確認 が${unconfirmed.length}個残っている` : '@未確認 は残っていない'}`
  )
  list(unconfirmed)

  const problems = [completeProblems, checkable, consistent, unanswered, unconfirmed]
  const draft = problems.some((found) => found.length > 0)
  console.log(draft ? '結果: 下書き' : '結果: 機械でわかる問題はない。残りの確認が済むまでは、まだ下書き')
  return draft ? 1 : 0
}

/** 種類が書かれていない時や、その種類の問いがまだない時に、調べていないことが見えるようにする。 */
function describeKinds(kinds: string[]) {
  const known = [...readKinds().keys()].filter((kind) => kind !== COMMON)
  const list = known.length ? `今ある種類: ${known.join('、')}` : '種類ごとの問いは、まだない'
  if (kinds.length === 0) return `書かれていない。共通の問いだけで調べた。目的の下に「アプリの種類: 予約」のように書く（${list}）`
  const missing = kinds.filter((kind) => !known.includes(kind))
  return kinds.join('、') + (missing.length ? `（「${missing.join('」「')}」の問いはまだない。${list}）` : '')
}

/** 調べるファイルの並びと、入れ子のフォルダにあったファイル。フォルダなら アプリ.feature を先頭にする。 */
function listFiles(path: string) {
  if (!statSync(path).isDirectory()) return { paths: [path], nested: [] }
  const genes = readdirSync(path, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith(EXT))
  const nested = genes
    .filter((name) => dirname(name) !== '.')
    .map((name) => join(path, name))
    .sort()
  const topLevel = genes.filter((name) => dirname(name) === '.')
  const appFile = topLevel.find((name) => name.normalize('NFC') === APP_FILE) ?? APP_FILE
  const features = topLevel
    .filter((name) => name.normalize('NFC') !== APP_FILE)
    .map((name) => join(path, name))
    .sort()
  return { paths: [join(path, appFile), ...features], nested }
}
