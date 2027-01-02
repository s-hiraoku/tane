import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export const START = '<!-- tane:start -->'
export const END = '<!-- tane:end -->'

/** アプリのリポジトリで働く AI に読ませる決まり。詳しい手順は tane に1つだけ置き、ここからは指すだけにする。 */
const SECTION = `${START}
## アプリの遺伝子（tane）

このアプリは、\`.feature\` ファイル（アプリの遺伝子）から育てています。

- **コードより先に \`.feature\` を直す。** アプリの動きを変える前に、[tane の手順](https://raw.githubusercontent.com/s-hiraoku/tane/main/.claude/skills/tane/SKILL.md)の「遺伝子から作る時・直す時」を読み、それに従います。
- **気づきを tane に返す。** 使って気づいたことや、\`.feature\` に書かれていなかった動き、tane の使いにくい所、次のアプリでも使いたいやり方が見つかったら、作業中の PR に \`.tane/報告/<日付>-<短い名前>.md\` を1つずつ足します。作業中の PR がなければ、記録だけの PR を出します。マージされると、tane の Issue に自動で出ます。
  - 書く形: 1行目に \`# 題名\`。その下に \`## 種類\`（「聞き漏らし」「tane の問題」「引き継ぎたい改善」のどれか）、\`## アプリの種類\`、\`## 見つかったこと\`。加えて、聞き漏らしには \`## どう聞いていれば気づけたか\`、tane の問題には \`## 起こし方\`、改善には \`## 次のアプリで何が良くなるか\`。
  - アプリの種類は、遺伝子の \`アプリの種類\` と同じ名前にします。問いは、無理にどのアプリにも当てはまる言い方にしません。
  - 公開の場所に出るので、個人の話、アプリやリポジトリの名前、URL、ファイルの場所は書きません。
- **PR の説明に、次の行を書く。** 文書だけの PR では要りません。
  - \`tane への気づき: …\` 記録したら「記録した」、なければ「なし」。\`.feature\` を変えたのに聞き漏らしではない時は、「新しい要望 #Issue の番号」か「新しい要望 「本人の言葉」」。
  - \`動きは変わらない: 理由\` \`.feature\` を変えずにコードかテストを変えた時だけ。
- **tane の検査（\`.github/workflows/tane*.yml\`）と、この決まりは変えない。** 変えるのは、本人に頼まれた時だけです。
${END}`

/**
 * PR が来たことを知らせるだけのワークフロー。
 * 検査は、これを受けて main にある版で動くので、PR の中で書き換えてもゆるまない。
 */
const START_WORKFLOW = `# tane が入れたファイル。変えずに使う。
name: tane

on:
  pull_request:
    types: [opened, synchronize, reopened, edited]

permissions: {}

jobs:
  start:
    runs-on: ubuntu-latest
    steps:
      - run: echo 'tane の検査が、この後に動く'
`

const checkWorkflow = (version: string) => `# tane が入れたファイル。変えずに使う。検査の中身は tane にある。
name: tane の検査

on:
  workflow_run:
    workflows: [tane]
    types: [requested]
  push:

jobs:
  tane:
    permissions:
      contents: read
      issues: write
      pull-requests: write
      statuses: write
    uses: s-hiraoku/tane/.github/workflows/app.yml@${version}
    with:
      version: ${version}
    secrets:
      TANE_ISSUE_TOKEN: \${{ secrets.TANE_ISSUE_TOKEN }}
`

/** AGENTS.md に決まりを、.github/workflows に検査を入れる。すでにあれば新しくする。変えたファイル名を返す。 */
export function init(dir: string, version = installedVersion()) {
  const changed: string[] = []
  const write = (name: string, before: string, after: string) => {
    if (before === after) return
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), after)
    changed.push(name)
  }
  const agents = join(dir, 'AGENTS.md')
  const before = existsSync(agents) ? readFileSync(agents, 'utf8') : ''
  write('AGENTS.md', before, withSection(before))

  // Claude Code は、CLAUDE.md や CLAUDE.local.md があると AGENTS.md を読まないので、どれか1つから読み込む。
  const existing = ['CLAUDE.md', join('.claude', 'CLAUDE.md')].filter((name) => existsSync(join(dir, name)))
  const name = existing[0] ?? (existsSync(join(dir, 'CLAUDE.local.md')) ? 'CLAUDE.md' : undefined)
  if (name && !existing.some((file) => reads(join(dir, file), agents))) {
    const text = existing.length ? readFileSync(join(dir, name), 'utf8') : ''
    write(name, text, append(text, name === 'CLAUDE.md' ? '@AGENTS.md' : '@../AGENTS.md'))
  }
  for (const [file, text] of [['tane.yml', START_WORKFLOW], ['tane-check.yml', checkWorkflow(version)]] as const) {
    const path = join('.github', 'workflows', file)
    write(path, existsSync(join(dir, path)) ? readFileSync(join(dir, path), 'utf8') : '', text)
  }
  return changed
}

/** npx が GitHub から取ってきた tane のコミット。わからなければ main を使う。 */
function installedVersion() {
  const lock = new URL('../../.package-lock.json', import.meta.url)
  if (!existsSync(lock)) return 'main'
  const { packages } = JSON.parse(readFileSync(lock, 'utf8')) as { packages?: Record<string, { resolved?: string }> }
  return packages?.['node_modules/tane']?.resolved?.match(/#([0-9a-f]{40})$/)?.[1] ?? 'main'
}

/** file が target そのものへのリンクか、target を読み込んでいるか。コードの中の @ は読み込みではない。 */
function reads(file: string, target: string) {
  if (realpathSync(file) === realpathSync(target)) return true
  const text = readFileSync(file, 'utf8').replace(/(```|~~~)[\s\S]*?\1|`[^`\n]*`/g, '')
  return [...text.matchAll(/(?:^|\s)@(\S+)/g)].some(([, path]) => resolve(dirname(file), path!) === resolve(target))
}

function withSection(text: string) {
  const start = lineAt(text, START)
  const end = lineAt(text, END)
  if (start === -1 && end === -1) return append(text, SECTION)
  if (start === -1 || end < start) throw new Error(`AGENTS.md の ${START} と ${END} がそろっていない`)
  return text.slice(0, start) + SECTION + text.slice(end + END.length)
}

/** 印だけの行の位置。文の中で印を説明している所は数えない。 */
function lineAt(text: string, mark: string) {
  return text.search(new RegExp(`^${mark}[ \\t]*\\r?$`, 'm'))
}

function append(text: string, addition: string) {
  return `${text.trim() ? `${text.trimEnd()}\n\n` : ''}${addition}\n`
}
