// 新しい種（Genome）を登録する前に調べる。.github/workflows/register.yml から動かす。
// 使い方: node bin/register.ts check <種類の名前> <元のアプリの .feature があるフォルダ> <元のリポジトリ>
//         node bin/register.ts compare <種類の名前> <その種から試しに作った .feature>
import { readFileSync } from 'node:fs'
import { readSeeds } from './kinds.ts'
import { names } from './names.ts'
import { leaks } from './report.ts'
import { compareTrial, seedNotices, seedProblems } from './seed.ts'

const [command, kind = '', path, repository = ''] = process.argv.slice(2)
if (!/^[\p{L}\p{N}ー]+$/u.test(kind)) throw new Error('種類の名前は、文字と数字だけにする')
const seed = readSeeds().get(kind.normalize('NFC'))
if (!seed) throw new Error(`種類/${kind}/種.feature がない`)

if (command === 'check' && path && repository) {
  const problems = [...seedProblems(kind, seed), ...leaks(seed, names(path, repository), [kind])]
  for (const problem of problems) console.log(`- ${problem}`)
  process.exitCode = problems.length ? 1 : 0
} else if (command === 'compare' && path) {
  const { problems, dropped } = compareTrial(seed, readFileSync(path, 'utf8'))
  console.log(['## 別のアプリで試した結果', '', ...(problems.length ? problems.map((problem) => `- 作れなかった所: ${problem}`) : ['- チェックツールで、書き方の問題は出なかった。']),
    ...(dropped.length ? dropped.map((name) => `- 外したか言い換えたルール（汎用ではない候補）: ${name}`) : ['- 種のルールは、すべてそのまま使えた。']),
    ...seedNotices(seed).map((notice) => `- 残してよいか見る所: ${notice}`)].join('\n'))
} else throw new Error('使い方: node bin/register.ts check <種類> <元のアプリ> <リポジトリ> または compare <種類> <試した遺伝子>')
