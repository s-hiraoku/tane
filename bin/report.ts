import { createHash } from 'node:crypto'
import { readKinds } from './kinds.ts'
import { section } from './section.ts'

/** アプリの AI が tane への気づきを1つずつ書く場所。 */
export const REPORTS = '.tane/報告/'
const TANE = 's-hiraoku/tane'
/** 種類ごとに、ほかに要る項目。種類の名前は、tane の Issue のラベルになる。 */
const KINDS: Record<string, string> = {
  聞き漏らし: 'どう聞いていれば気づけたか',
  'tane の問題': '起こし方',
  引き継ぎたい改善: '次のアプリで何が良くなるか',
}
const PRIVATE: [RegExp, string][] = [
  [/https?:\/\/\S+/, 'URL'],
  [/[\w.+-]+@[\w-]+\.[\w.-]+/, 'メールアドレス'],
  [/(?:^|[\s「『(（`"'])(?:~|\.{1,2})?\/[\w.-]+\/|[A-Za-z]:\\/, 'ファイルの場所'],
]

export type Issue = { title: string; body: string; labels: string[] }
export type Request = (path: string, init?: { method: string; body: string }) => Promise<unknown>

/** 記録の、足りない所と、公開の場所に出せない所。names はアプリや repo の名前。 */
export function reportProblems(text: string, names: string[]) {
  const kind = section(text, '種類')
  const extra = KINDS[kind]
  const problems = extra ? [] : [`「## 種類」に、${Object.keys(KINDS).map((name) => `「${name}」`).join('')}のどれかを書く`]
  if (!title(text)) problems.push('1行目に「# 題名」を書く')
  for (const name of ['アプリの種類', '見つかったこと', ...(extra ? [extra] : [])]) {
    if (!section(text, name)) problems.push(`「## ${name}」がない`)
  }
  // 記録に書いた種類は、アプリの名前かもしれないので信じない。tane にある種類の名前だけは、出してよい。
  const known = [...readKinds().keys()]
  for (const [pattern, label] of PRIVATE) if (pattern.test(text)) problems.push(`${label}が入っている。公開されるので消す`)
  for (const name of new Set(names.filter((name) => name.length > 1 && !known.includes(name)))) {
    if (text.toLowerCase().includes(name.toLowerCase())) problems.push(`名前「${name}」が入っている。公開されるので、アプリの種類に言い換える`)
  }
  return problems
}

export function toIssue(text: string): Issue {
  const kind = section(text, '種類')
  const parts = ['見つかったこと', KINDS[kind]!, 'アプリの種類'].map((name) => `## ${name}\n${section(text, name)}`)
  return { title: `${kind}: ${title(text)}`, body: [...parts, mark(text)].join('\n\n'), labels: [kind] }
}

/** チェックツールが異常終了した時の Issue。中身は出さず、版とエラーの種類だけを書く。 */
export function crashIssue(error: unknown, version: string): Issue {
  const name = error instanceof Error ? error.name : typeof error
  const text = `tane ${version} のチェックツールが、${name} で異常終了した。`
  return { title: `tane の問題: チェックツールが ${name} で異常終了する`, body: `## 見つかったこと\n${text}\n\n${mark(text)}`, labels: ['tane の問題'] }
}

/** まだ出していない Issue だけを tane に出し、出した数を返す。 */
export async function send(issues: Issue[], request: Request) {
  const sent: string[] = []
  for (let page = 1; issues.length > 0; page++) {
    const found = (await request(`/repos/${TANE}/issues?state=all&per_page=100&page=${page}`)) as { body: string | null }[]
    sent.push(...found.flatMap(({ body }) => body?.match(/<!-- tane:報告 \w+ -->/g) ?? []))
    if (found.length < 100) break
  }
  const fresh = new Map(issues.map((issue) => [issue.body.slice(issue.body.lastIndexOf('<!--')), issue]))
  for (const known of sent) fresh.delete(known)
  for (const issue of fresh.values()) await request(`/repos/${TANE}/issues`, { method: 'POST', body: JSON.stringify(issue) })
  return fresh.size
}

function title(text: string) {
  return text.match(/^# +(.+)$/m)?.[1]?.trim() ?? ''
}

/** 同じ記録を二度出さないための印。 */
function mark(text: string) {
  return `<!-- tane:報告 ${createHash('sha256').update(text.trim()).digest('hex').slice(0, 16)} -->`
}
