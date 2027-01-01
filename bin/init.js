import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const START = '<!-- tane:start -->'
const END = '<!-- tane:end -->'

/** アプリのリポジトリで働く AI に読ませる決まり。詳しい手順は tane に1つだけ置き、ここからは指すだけにする。 */
const SECTION = `${START}
## アプリの遺伝子（tane）

このアプリは、\`.feature\` ファイル（アプリの遺伝子）から育てています。

- **コードより先に \`.feature\` を直す。** アプリの動きを変える前に、[tane の手順](https://raw.githubusercontent.com/s-hiraoku/tane/main/.claude/skills/tane/SKILL.md)の「遺伝子から作る時・直す時」を読み、それに従います。
- **聞き漏らしを tane に返す。** 使って気づいたことや、\`.feature\` に書かれていなかった動きが見つかったら、作業の終わりに次のようにします。
  1. 「どう聞いていれば気づけたか」という、どのアプリでも使える問いに直す。このアプリだけの話なら、\`.feature\` に足すだけで終わりにする。
  2. [tane の Issue](https://github.com/s-hiraoku/tane/issues) に同じ種類のものがないか調べる。
  3. 下書きを本人に見せる。公開の場所なので、個人の話や、公開していないアプリの名前と中身は書かない。本人とその場で話せない時は、PR の説明に「tane への聞き漏らし」として下書きを載せる。
  4. よいと言われたら、同じ種類の Issue に書き足すか、題名を「聞き漏らし: 」で始めて新しく出す。自分で出せない時は、[書式](https://github.com/s-hiraoku/tane/issues/new?template=kikimorashi.yml)のリンクと下書きを本人に渡す。
${END}`

/** AGENTS.md に決まりを書く。すでにあれば、その部分だけ新しくする。変えたファイル名を返す。 */
export function init(dir) {
  const changed = []
  const write = (name, before, after) => {
    if (before === after) return
    writeFileSync(join(dir, name), after)
    changed.push(name)
  }
  const agents = join(dir, 'AGENTS.md')
  const before = existsSync(agents) ? readFileSync(agents, 'utf8') : ''
  write('AGENTS.md', before, withSection(before))

  // Claude Code は、CLAUDE.md があると AGENTS.md を読まないので、読み込む行を足す。
  for (const name of ['CLAUDE.md', join('.claude', 'CLAUDE.md')]) {
    const claude = join(dir, name)
    if (!existsSync(claude) || realpathSync(claude) === realpathSync(agents)) continue
    const text = readFileSync(claude, 'utf8')
    if (/@\S*AGENTS\.md/.test(text)) continue
    write(name, text, append(text, name === 'CLAUDE.md' ? '@AGENTS.md' : '@../AGENTS.md'))
  }
  return changed
}

function withSection(text) {
  const start = text.indexOf(START)
  const end = text.indexOf(END)
  if (start === -1 && end === -1) return append(text, SECTION)
  if (start === -1 || end < start) throw new Error(`AGENTS.md の ${START} と ${END} がそろっていない`)
  return text.slice(0, start) + SECTION + text.slice(end + END.length)
}

function append(text, addition) {
  return `${text.trim() ? `${text.trimEnd()}\n\n` : ''}${addition}\n`
}
