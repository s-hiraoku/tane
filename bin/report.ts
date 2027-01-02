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
const URL_PART: [RegExp, string] = [/https?:\/\/\S+/, 'URL']
/** 公開の場所に出してはいけない形の文字。 */
const PRIVATE: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY|\b(?:gh[a-z]_|github_pat_|sk-|xox[a-z]-|AKIA)[\w-]{10,}|\b(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[\w-]{32,}\b/, '鍵のような文字'],
  [/(?<!\d)0\d{1,4}-\d{1,4}-\d{3,4}(?!\d)|\+\d{1,3}[ -]?\d[\d -]{7,}/, '電話番号'],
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
  return [...problems, ...leaks(text, names, [...readKinds().keys()], [URL_PART, ...PRIVATE])]
}

/** 公開の場所に出せない所。generic は、名前と同じでも出してよい、種類の言葉。 */
export function leaks(text: string, names: string[], generic: string[], patterns = PRIVATE) {
  const lower = text.toLowerCase()
  return [
    ...patterns.filter(([pattern]) => pattern.test(text)).map(([, label]) => `${label}が入っている。公開されるので消す`),
    ...[...new Set(names)]
      .filter((name) => name.length > 1 && !generic.includes(name) && lower.includes(name.toLowerCase()))
      .map((name) => `名前「${name}」が入っている。公開されるので、アプリの種類に言い換える`),
  ]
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
