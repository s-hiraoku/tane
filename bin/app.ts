// アプリの GitHub Actions（.github/workflows/app.yml）から動かす。
// 使い方: node bin/app.ts check <PR をマージした形のアプリ> <結果を書くフォルダ>
//         node bin/app.ts send <アプリ>
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { check } from './check.ts'
import { checkPr } from './pr.ts'
import { crashIssue, REPORTS, reportProblems, send, toIssue } from './report.ts'
import type { Issue } from './report.ts'

const { GH_TOKEN = '', GITHUB_REPOSITORY = '', PR_BODY = '', TANE_ISSUE_TOKEN = '', GITHUB_API_URL = 'https://api.github.com' } = process.env
const [command, app, out] = process.argv.slice(2)
if (command === 'check' && app && out) await checkApp(app, out)
else if (command === 'send' && app) await sendReports(app)
else throw new Error('使い方: node bin/app.ts check <アプリ> <結果のフォルダ> または send <アプリ>')

async function checkApp(app: string, out: string) {
  const result = await checkPr(app, PR_BODY, names(app), async (number) => {
    const response = await call(GH_TOKEN, `/repos/${GITHUB_REPOSITORY}/issues/${number}`)
    if (!response.ok && response.status !== 404) throw new Error(`Issue #${number} を調べられない（${response.status}）`)
    return response.ok && !('pull_request' in ((await response.json()) as object))
  })
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'memo.md'), result.memo)
  writeFileSync(join(out, 'ready'), String(result.ready))
  console.log(result.memo)
  process.exitCode = result.ok ? 0 : 1
}

/** main に入った記録と、チェックツールの異常終了を、tane の Issue にする。 */
async function sendReports(app: string) {
  const dir = join(app, REPORTS)
  const texts = existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.md')).map((name) => [name, readFileSync(join(dir, name), 'utf8')] as const) : []
  const problems = texts.flatMap(([name, text]) => reportProblems(text, names(app)).map((problem) => `${name}: ${problem}`))
  for (const problem of problems) console.log(`::error::${problem}`)
  const issues: Issue[] = texts.filter(([name]) => !problems.some((problem) => problem.startsWith(`${name}: `))).map(([, text]) => toIssue(text))
  try {
    for (const file of genes(app)) check([{ file, source: readFileSync(join(app, file), 'utf8') }])
  } catch (error) {
    issues.push(crashIssue(error, JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version))
  }
  if (issues.length > 0 && !TANE_ISSUE_TOKEN) throw new Error('tane に送る物があるのに、秘密の値 TANE_ISSUE_TOKEN が登録されていない')
  const count = await send(issues, async (path, init) => {
    const response = await call(TANE_ISSUE_TOKEN, path, init)
    if (!response.ok) throw new Error(`tane に送れない（${response.status}）`)
    return response.json()
  })
  console.log(`tane に出した Issue: ${count}件`)
  if (problems.length > 0) process.exitCode = 1
}

function call(token: string, path: string, init?: { method: string; body: string }) {
  return fetch(`${GITHUB_API_URL}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' } })
}

function genes(app: string) {
  const files = readdirSync(app, { recursive: true, encoding: 'utf8' })
  return files.filter((name) => name.endsWith('.feature') && !/(^|\/)(node_modules|\.git)\//.test(name))
}

/** 公開の場所に出してはいけない名前。 */
function names(app: string) {
  const files = genes(app)
  const main = files.length === 1 ? files : files.filter((file) => file.normalize('NFC').endsWith('アプリ.feature'))
  const titles = main.map((file) => readFileSync(join(app, file), 'utf8').match(/^\s*機能:\s*(.+?)\s*$/m)?.[1] ?? '')
  return [...GITHUB_REPOSITORY.split('/'), ...titles].filter(Boolean)
}
