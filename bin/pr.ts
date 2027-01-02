// アプリの PR を調べる。PR のファイルは読むだけで、中のコードは動かさない。
import { spawnSync } from 'node:child_process'
import { END, START } from './init.ts'
import { REPORTS, reportProblems } from './report.ts'

const DOCUMENT = /\.(md|txt)$|(^|\/)(LICENSE|\.gitignore)$/i
/** tane が入れた検査。ここを変える PR は必ず落とし、本人だけが例外としてマージする。 */
const WORKFLOWS = /^\.github\/workflows\/tane[^/]*\.yml$/

export type Result = { ok: boolean; ready: boolean; memo: string }

/** 直す前の HEAD^1 と、直した後の HEAD を比べる。issueExists は、アプリの Issue が本当にあるかを調べる。 */
export async function checkPr(repo: string, body: string, names: string[], issueExists: (number: string) => Promise<boolean>): Promise<Result> {
  const git = (...args: string[]) => {
    const { status, stdout, stderr } = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 1 << 28 })
    if (status !== 0) throw new Error(`git ${args[0]}: ${stderr}`)
    return stdout
  }
  const files = (commit: string) => git('ls-tree', '-r', '-z', '--name-only', commit).split('\0').filter(Boolean)
  const [old, now] = [files('HEAD^1'), files('HEAD')]
  const read = (commit: string, file: string) => ((commit === 'HEAD' ? now : old).includes(file) ? git('show', `${commit}:${file}`) : '')
  const changed = git('diff', '--name-only', '--no-renames', '-z', 'HEAD^1', 'HEAD').split('\0').filter(Boolean)

  const genes = changed.filter(isGene)
  const built = old.some(isGene) && old.some(isCode)
  const geneChanged = genes.some((file) => meaning(read('HEAD^1', file)) !== meaning(read('HEAD', file)))
  const codeChanged = changed.some(isCode)
  const reports = changed.filter((file) => file.startsWith(REPORTS) && now.includes(file))
  const guarded = changed.filter((file) => WORKFLOWS.test(file) || (/(^|\/)AGENTS\.md$/.test(file) && ruleOf(read('HEAD^1', file)) !== ruleOf(read('HEAD', file))))

  const noticed = line(body, 'tane への気づき')
  const unchanged = line(body, '動きは変わらない')
  const failures: string[] = []
  for (const file of reports) failures.push(...reportProblems(read('HEAD', file), names).map((problem) => `${file}: ${problem}`))
  if (built && (geneChanged || codeChanged) && !noticed) {
    failures.push('PR の説明に「tane への気づき: …」の行がない。記録したなら「記録した」、なければ「なし」と書く')
  }
  if (built && geneChanged && reports.length === 0) {
    const wish = noticed.match(/^新しい要望\s*(?:#(\d+)|「.+」)/)
    if (!wish) failures.push(`遺伝子が変わったのに、${REPORTS} に記録がない。聞き漏らしでなければ「tane への気づき: 新しい要望 #番号」か「新しい要望 「本人の言葉」」と書く`)
    else if (wish[1] && !(await issueExists(wish[1]))) failures.push(`「新しい要望 #${wish[1]}」の Issue がない`)
  }
  if (built && codeChanged && !geneChanged && !unchanged) {
    failures.push('コードだけが変わっている。先に .feature を直すか、「動きは変わらない: 理由」と書く')
  }

  const rules = genes.flatMap((file) => ruleChanges(read('HEAD^1', file), read('HEAD', file)))
  const questions = genes.flatMap((file) => asked(read('HEAD', file)))
  const title = guarded.length ? '検査を変えています' : failures.length ? 'まだ判断できません。条件を満たしていません' : questions.length ? `確認が${questions.length}個あります` : '読むだけです'
  const block = (heading: string, lines: string[]) => (lines.length ? ['', `### ${heading}`, '', ...lines] : [])
  const list = (items: string[]) => items.map((item) => `- ${item}`)
  return {
    ok: failures.length === 0 && guarded.length === 0,
    ready: failures.length === 0 || guarded.length > 0,
    memo: [
      `## 判断メモ: ${title}`,
      ...block('先に見てほしいこと', guarded.length ? ['tane の検査か決まりを変えるので、自動では通しません。差分を見て、よければ例外としてマージしてください。', '', ...list(guarded)] : []),
      ...block('変わること', rules.length ? list(rules) : ['遺伝子のルールは変わりません。', ...(unchanged ? [`動きは変わらない理由: ${unchanged}`] : [])]),
      ...block('答えてほしいこと', list(questions)),
      ...block('マージすると tane に送る文（公開されます）', reports.flatMap((file) => read('HEAD', file).trim().split('\n').map((text) => `> ${text}`).concat(''))),
      ...block('新しい要望の出どころ', noticed.startsWith('新しい要望') ? [noticed] : []),
      ...block('満たしていない条件', list(failures)),
      '', '戻し方: マージした後に、この PR を取り消す（Revert）。', '',
    ].join('\n'),
  }
}

function isGene(file: string) {
  return file.endsWith('.feature')
}

function isCode(file: string) {
  return !isGene(file) && !DOCUMENT.test(file) && !file.startsWith('.tane/') && !file.startsWith('.github/')
}

/** 遺伝子の中身。コメント、空の行、タグ、行の前後の空きの違いは、変わったことにしない。 */
function meaning(source: string) {
  const lines = source.split(/\r?\n/).map((text) => text.trim().replace(/(?:(?:^|\s+)@[^\s@]+)+$/, ''))
  return lines.filter((text) => text && !text.startsWith('#')).join('\n')
}

function ruleChanges(before: string, after: string) {
  const rules = (source: string) => [...source.matchAll(/^\s*(?:ルール|シナリオ|シナリオアウトライン|シナリオテンプレート):\s*(.+?)\s*$/gm)].map(([, name]) => name!)
  const [old, now] = [rules(before), rules(after)]
  const names = [...now.filter((name) => !old.includes(name)).map((name) => `＋ ${name}`), ...old.filter((name) => !now.includes(name)).map((name) => `− ${name}`)]
  return names.length || meaning(before) === meaning(after) ? names : ['ルールや例の名前は同じで、中身が変わる']
}

/** 本人の確認が残っている所。 */
function asked(source: string) {
  const lines = source.split(/\r?\n/).map((text) => text.trim())
  return lines.flatMap((text, index) => {
    const mark = ['@未確認', '@人が見る'].find((tag) => text.split(/\s+/).includes(tag))
    if (!mark || text.startsWith('#')) return []
    const target = text.startsWith('@') ? lines.slice(index + 1).find((next) => next && !/^[#@]/.test(next)) : text.replace(/(?:\s+@[^\s@]+)+$/, '')
    return [`${mark === '@未確認' ? '合っていますか' : '動かして見てください'}: ${target ?? ''}`]
  })
}

function ruleOf(text: string) {
  const [start, end] = [text.indexOf(START), text.indexOf(END)]
  return start === -1 || end === -1 ? '' : text.slice(start, end)
}

function line(body: string, name: string) {
  const text = body.replace(/<!--[\s\S]*?-->/g, '')
  return text.match(new RegExp(`^[-*\\s]*${name}[ \\t]*[:：][ \\t]*(.+)$`, 'm'))?.[1]?.trim() ?? ''
}
