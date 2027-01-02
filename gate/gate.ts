// tane の PR が「通す条件」を満たすかを調べ、人が読む判断メモを書く。
// 使い方: node gate/gate.ts <PR をマージした形のリポジトリ> <結果を書くフォルダ>
// 直す前は HEAD^1、直した後は HEAD。PR の説明は、環境変数 PR_BODY で受け取る。
import { execFile, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readKinds, readSeeds } from '../bin/kinds.ts'
import type { Question } from '../bin/kinds.ts'
import { itemOf, outline, USE } from '../bin/check.ts'
import { section } from '../bin/section.ts'
import { seedNotices } from '../bin/seed.ts'

type Trees = { before: string, after: string }
type Failure = { name: string, details: string[] }
type Skill = { size: { before: number, after: number }, reason: string, compared: string }
type Memo = { failures: Failure[], passed: string[], guarded: string[], fixed: string[], changes: string[], seeds: string[], skill: Skill | false }
type Output = { status: number | string | null | undefined, stdout: string, stderr: string }

const OWN_ROOT = fileURLToPath(new URL('..', import.meta.url))
/** ここを変える PR は、条件そのものを変えられるので、必ず落とす。本人だけが、中身を見て例外としてマージする。 */
const PROTECTED = [/^\.github\//, /^gate\//, /^package(-lock)?\.json$/, /^tsconfig(\..+)?\.json$/]
const SKILLS = '.claude/skills/'
const KINDS = '種類/'
/** 種は、テストがいつも調べる。直す前に失敗する例は作れないので求めない。 */
const SEED = '/種.feature'
const CASES = 'test/聞き漏らし'
const INTERRUPTED = 'テストが最後まで動かなかった'
const SKILL_SECTIONS = ['機械で直せない理由', '比べた結果'] as const

export async function gate(repo: string, prBody = '') {
  const work = mkdtempSync(join(tmpdir(), 'tane-gate-'))
  try {
    const trees = {
      before: checkout(repo, 'HEAD^1', join(work, 'before')),
      after: checkout(repo, 'HEAD', join(work, 'after')),
    }
    return await judge(trees, work, changedFiles(repo), prBody)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

async function judge({ before, after }: Trees, work: string, changed: string[], prBody: string) {
  const failures: Failure[] = []
  const passed: string[] = []
  const require = (ok: boolean, name: string, details: string[] = []) => (ok ? passed.push(name) : failures.push({ name, details }))

  const codeChanged = changed.some((file) => file.startsWith('bin/') || (file.startsWith(KINDS) && !file.endsWith(SEED)))
  // 直す前のテストで上書きし、テストを消したりゆるめたりしても見つかるようにする。新しい例は残す。
  const oldTests = mix(work, 'old-tests', after, before)
  const newTests = mix(work, 'new-tests', before, after)
  const [now, old, unfixed, noise] = await Promise.all([
    runTests(after),
    runTests(oldTests),
    codeChanged ? runTests(newTests) : { failed: [] },
    newFindings(before, after),
  ])
  require(now.passed > 0 && now.failed.length === 0, 'テストが1件以上動き、すべて通る', now.passed ? now.failed : ['動いたテストが0件', ...now.failed])

  require(old.passed > 0 && old.failed.length === 0, '直す前からあるテストも通る', old.failed)

  // ファイルごと動かなかった時の失敗は、見逃しを再現した証拠にならない。
  const fixed = unfixed.failed.filter((name) => !name.endsWith('.ts') && name !== INTERRUPTED)
  if (codeChanged) {
    require(fixed.length > 0, '直す前は失敗し、直した後は通る例がある', ['新しいテストや例が、直す前の tane でも通ってしまう'])
  }

  require(noise.length === 0, '良い見本に、新しい指摘が出ない', noise)

  const skillChanged = changed.some((file) => file.startsWith(SKILLS))
  const size = { before: skillSize(before), after: skillSize(after) }
  if (skillChanged) {
    require(size.after <= size.before, 'スキルの文字数が増えていない', [`${size.before}字から${size.after}字に増えた`])
    const missing = SKILL_SECTIONS.filter((title) => !section(prBody, title))
    require(missing.length === 0, 'スキルを変える理由と、比べた結果がある', missing.map((title) => `PR の説明に「## ${title}」がない`))
  }

  const guarded = changed.filter((file) => PROTECTED.some((pattern) => pattern.test(file)))
  const ok = failures.length === 0 && guarded.length === 0
  return {
    ok,
    // 直す途中では呼ばない。条件を変える PR は、落ちたままでも人が決める。
    ready: failures.length === 0 || guarded.length > 0,
    memo: memo({
      failures,
      passed,
      guarded,
      fixed,
      seeds: newSeeds(before, after),
      changes: [...questionChanges(before, after), ...(await caseResults(before, after))],
      skill: skillChanged && { size, reason: section(prBody, SKILL_SECTIONS[0]), compared: section(prBody, SKILL_SECTIONS[1]) },
    }),
  }
}

function memo({ failures, passed, guarded, fixed, changes, seeds, skill }: Memo) {
  const title = guarded.length
    ? '検査を変えています'
    : failures.length
      ? 'まだ判断できません。条件を満たしていません'
      : skill || seeds.length
        ? `確認が${Number(!!skill) + Number(seeds.length > 0)}つあります`
        : '読むだけです'
  const list = (items: string[]) => items.map((item) => `- ${item}`)
  const block = (heading: string, lines: string[]) => (lines.length ? ['', `### ${heading}`, '', ...lines] : [])
  const quote = (text: string) => text.split('\n').map((line) => `> ${line}`)
  return [
    `## 判断メモ: ${title}`,
    ...block('先に見てほしいこと', guarded.length
      ? ['通す条件に関わるファイルを変えるので、自動では通しません。差分を見て、よければ例外としてマージしてください。', '', ...list(guarded.map(code))]
      : []),
    ...block('答えてほしいこと', skill
      ? [
          `スキルの文章を変えます（${skill.size.before}字から${skill.size.after}字）。機械で直せない、という次の理由に納得できますか？`,
          '', ...quote(skill.reason || '（理由が書かれていない）'), '', '比べた結果:', '', ...quote(skill.compared || '（結果が書かれていない）'),
        ]
      : []),
    ...block('種について答えてほしいこと', seeds.length ? ['次の種は、同じ種類のどのアプリにも使える中身ですか？ 1つのアプリだけの事情があれば、外すか「対話で決めること」に移します。', '', ...seeds] : []),
    ...block('変わること', changes.length ? changes : seeds.length ? [] : ['問いの表と、聞き漏らしの例は変わりません。']),
    ...block('満たしていない条件', failures.flatMap(({ name, details }) => [`- ${name}`, ...details.slice(0, 10).map((detail) => `  - ${code(detail)}`)])),
    ...block('確かめ済み', [
      `機械の条件 ${passed.length}/${passed.length + failures.length}。別の AI の確認は、まだありません。`,
      '', '<details><summary>中身</summary>', '', ...list(passed),
      ...(fixed.length ? ['', '直す前の tane で失敗したテスト:', '', ...list(fixed.map(code))] : []), '', '</details>',
    ]),
    '',
    '戻し方: マージした後に、この PR を取り消す（Revert）。',
    '',
  ].join('\n')
}

function code(text: string) {
  return `\`${text.replaceAll('`', "'").replace(/\s+/g, ' ')}\``
}

/** 問いの表の変化。 */
function questionChanges(before: string, after: string) {
  const read = (tree: string) => {
    const root = join(tree, KINDS)
    const questions = existsSync(root) ? [...readKinds(root).values()].flat() : []
    return new Map(questions.map((question) => [question.id, question]))
  }
  const [old, now] = [read(before), read(after)]
  const show = ({ kind, words, ask, issue }: Question) => `【${kind}】${words.map((word) => `「${word}」`).join('')}が出たら聞く: ${ask}（#${issue}）`
  return [
    ...[...now.values()].filter(({ id }) => !old.has(id)).map((question) => `- ＋ ${show(question)}`),
    ...[...now.values()].flatMap((question) => {
      const previous = old.get(question.id)
      return previous && JSON.stringify(previous) !== JSON.stringify(question) ? [`- 前: ${show(previous)}`, `- 後: ${show(question)}`] : []
    }),
    ...[...old.values()].filter(({ id }) => !now.has(id)).map((question) => `- − ${show(question)}`),
  ]
}

/** 足したか直した種の、使う時、ルールの変化、値が残っている所。 */
function newSeeds(before: string, after: string) {
  const read = (tree: string) => (existsSync(join(tree, KINDS)) ? readSeeds(join(tree, KINDS)) : new Map<string, string>())
  const old = read(before)
  return [...read(after)].filter(([name, source]) => old.get(name) !== source).flatMap(([name, source]) => {
    const [was, now] = [outline(old.get(name) ?? '').rules, outline(source).rules]
    return [
      `- 種「${name}」: ${itemOf(source, USE)}`,
      ...now.filter((rule) => !was.includes(rule)).map((rule) => `  - ＋ ${rule}`),
      ...was.filter((rule) => !now.includes(rule)).map((rule) => `  - − ${rule}`),
      ...seedNotices(source).map((notice) => `  - 値が残っている: ${notice}`),
    ]
  })
}

/** 新しい例を、直す前と後の tane で調べた結果。 */
async function caseResults(before: string, after: string) {
  const names = (tree: string) => (existsSync(join(tree, CASES)) ? readdirSync(join(tree, CASES)) : [])
  const results = names(after)
    .filter((name) => !names(before).includes(name))
    .map(async (name) => {
      const kind = ['見逃し', '誤った指摘'].find((kind) => existsSync(join(after, CASES, name, `${kind}.feature`)))
      if (!kind) return []
      const file = join(after, CASES, name, `${kind}.feature`)
      const show = async (tree: string) => (await findings(tree, file)).map(({ text }) => text).join('\n') || '指摘なし'
      const [old, now] = await Promise.all([show(before), show(after)])
      return ['', `例「${name}」の${kind}を調べた結果`, '', '```text', `直す前: ${old}`, `直した後: ${now}`, '```']
    })
  return (await Promise.all(results)).flat()
}

/** 直す前からある良い見本に、直した後の tane だけが出す指摘。 */
async function newFindings(before: string, after: string) {
  const entries = (dir: string) => (existsSync(join(before, dir)) ? readdirSync(join(before, dir)).map((name) => join(before, dir, name)) : [])
  const genes = [...entries('見本'), ...entries(CASES).map((dir) => join(dir, '直し.feature')).filter(existsSync)]
  const found = genes.map(async (gene) => {
    const [old, now] = await Promise.all([findings(before, gene), findings(after, gene)])
    const known = old.map(({ text }) => text)
    return now.filter(({ text }) => !known.includes(text)).map(({ text, place }) => `${place}: ${text}`)
  })
  return (await Promise.all(found)).flat()
}

/** tane のコマンドが出した指摘。異常終了も1つの指摘として数える。 */
async function findings(tree: string, gene: string) {
  const { status, stdout, stderr } = await run(tree, [join(tree, 'bin/tane.ts'), gene])
  const found = [...stdout.matchAll(/^ {3}(.+?):(\d+): (.*)$/gm)].map(([, file = '', line, text = '']) => ({ place: `${basename(file)}:${line}`, text }))
  return [0, 1, 2].some((code) => code === status) && !/^\s+at /m.test(stderr) ? found : [...found, { place: basename(gene), text: 'tane が異常終了した' }]
}

async function runTests(tree: string) {
  const { status, stdout } = await run(tree, ['--test', '--test-reporter=tap', 'test/**/*.test.ts'])
  const names = (mark: string) => [...stdout.matchAll(new RegExp(`^${mark} \\d+ - (.*)$`, 'gm'))].map(([, name = '']) => name)
  const failed = names('not ok')
  // 時間切れなどで途中で止まると、そこまでの「ok」だけが残る。
  if (status !== 0 && failed.length === 0) failed.push(INTERRUPTED)
  return { passed: names('ok').filter((name) => !/ # (SKIP|TODO)/.test(name)).length, failed }
}

/** code に、tests のテストを上書きしたフォルダを作る。 */
function mix(work: string, name: string, code: string, tests: string) {
  const dir = join(work, name)
  cpSync(code, dir, { recursive: true, verbatimSymlinks: true })
  if (existsSync(join(tests, 'test'))) cpSync(join(tests, 'test'), join(dir, 'test'), { recursive: true })
  return dir
}

function skillSize(tree: string) {
  const dir = join(tree, SKILLS)
  if (!existsSync(dir)) return 0
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .reduce((sum, entry) => sum + [...readFileSync(join(entry.parentPath, entry.name), 'utf8')].length, 0)
}

function changedFiles(repo: string) {
  return git(repo, 'diff', '--name-only', '--no-renames', '-z', 'HEAD^1', 'HEAD').split('\0').filter(Boolean)
}

function checkout(repo: string, commit: string, dir: string) {
  mkdirSync(dir)
  const archive = spawnSync('git', ['-C', repo, 'archive', '--format=tar', commit], { maxBuffer: 1 << 28 })
  if (archive.status !== 0) throw new Error(`${commit} を取り出せない: ${archive.stderr}`)
  const tar = spawnSync('tar', ['-x', '-C', dir], { input: archive.stdout })
  if (tar.status !== 0) throw new Error(`${commit} を展開できない: ${tar.stderr}`)
  installDependencies(dir)
  return dir
}

function installDependencies(dir: string) {
  const lock = (root: string) => readFileSync(join(root, 'package-lock.json'), 'utf8')
  const own = join(OWN_ROOT, 'node_modules')
  if (existsSync(own) && lock(dir) === lock(OWN_ROOT)) return symlinkSync(own, join(dir, 'node_modules'))
  const { status, stderr } = spawnSync('npm', ['ci', '--ignore-scripts'], { cwd: dir, encoding: 'utf8' })
  if (status !== 0) throw new Error(`依存する部品を入れられない: ${stderr}`)
}

function git(repo: string, ...args: string[]) {
  const { status, stdout, stderr } = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' })
  if (status !== 0) throw new Error(`git ${args[0]}: ${stderr}`)
  return stdout
}

/** PR のコードを動かす。鍵などの環境変数は渡さない。 */
function run(cwd: string, args: string[]) {
  const { PATH, HOME } = process.env
  const options = { cwd, timeout: 300_000, maxBuffer: 1 << 26, env: { PATH, HOME } }
  return new Promise<Output>((done) => {
    execFile(process.execPath, args, options, (error, stdout, stderr) => done({ status: error ? error.code : 0, stdout, stderr }))
  })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [repo, out] = process.argv.slice(2)
  if (!repo || !out) {
    console.error('使い方: node gate/gate.ts <PR をマージした形のリポジトリ> <結果を書くフォルダ>')
    process.exit(2)
  }
  const { ok, ready, memo } = await gate(resolve(repo), process.env.PR_BODY)
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'memo.md'), memo)
  writeFileSync(join(out, 'ready'), String(ready))
  console.log(memo)
  process.exitCode = ok ? 0 : 1
}
