import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const START = '<!-- tane:start -->'
const END = '<!-- tane:end -->'

/** アプリのリポジトリで働く AI に読ませる決まり。詳しい手順は tane に1つだけ置き、ここからは指すだけにする。 */
const SECTION = `${START}
## アプリの遺伝子（tane）

このアプリは、\`.feature\` ファイル（アプリの遺伝子）から育てています。

- **コードより先に \`.feature\` を直す。** アプリの動きを変える前に、[tane の手順](https://raw.githubusercontent.com/s-hiraoku/tane/main/.claude/skills/tane/SKILL.md)の「遺伝子から作る時・直す時」を読み、それに従います。
- **聞き漏らしを tane に返す。** 使って気づいたことや、\`.feature\` に書かれていなかった動きが見つかったら、作業の終わりに次のようにします。
  1. 「どう聞いていれば気づけたか」という、同じ種類のアプリで使える問いに直す。このアプリだけの話なら、\`.feature\` に足すだけで終わりにする。
  2. [tane の Issue](https://github.com/s-hiraoku/tane/issues) に同じ種類のものがないか調べる。
  3. 見つかったこと、問い、出たアプリの種類の3つを下書きにし、本人に見せる。公開の場所なので、個人の話や、公開していないアプリの名前と中身は書かない。本人とその場で話せない時は、PR の説明に「tane への聞き漏らし」として下書きを載せる。
  4. よいと言われたら、同じ種類の Issue に書き足すか、題名を「聞き漏らし: 」で始め、ラベル「聞き漏らし」を付けて新しく出す。自分で出せない時は、[書式](https://github.com/s-hiraoku/tane/issues/new?template=kikimorashi.yml)のリンクと下書きを本人に渡す。
${END}`

/** AGENTS.md に決まりを書く。すでにあれば、その部分だけ新しくする。変えたファイル名を返す。 */
export function init(dir: string) {
  const changed: string[] = []
  const write = (name: string, before: string, after: string) => {
    if (before === after) return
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
  return changed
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
