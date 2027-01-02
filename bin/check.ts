import { basename } from 'node:path'
import { AstBuilder, Errors, GherkinClassicTokenMatcher, Parser } from '@cucumber/gherkin'
import { IdGenerator } from '@cucumber/messages'
import type { Feature, Rule, Scenario, Step, Tag } from '@cucumber/messages'
import { COMMON, readKinds } from './kinds.ts'
import type { Question } from './kinds.ts'

export type Source = { file: string; source: string }
export type Problem = { line: number; message: string }
export type Located = Problem & { file: string }
export type Findings = { ruleCounts: { file: string; count: number }[] } & Record<
  'complete' | 'checkable' | 'consistent' | 'unanswered' | 'unconfirmed',
  Located[]
>
type Gene = { file: string; feature: Feature; lines: string[]; rules: Rule[] }
type Parsed = { feature?: Feature; errors: Problem[] }
type Line = { line: number; text: string }

const ITEMS = ['言葉', '外とのつながり', 'しないこと', '自由に決めてよいこと']
const KIND = 'アプリの種類'
/** 遺伝子のベースにした種（Genome）。使わなかった時は「なし」。 */
export const ORIGIN = 'もとの Genome'
/** 種に書く、選ぶための短い説明。 */
export const USE = 'どんな時に使うか'
/** 種に書く、アプリごとに答えが変わること。写した後、答えをルールにしたら行を消す。 */
export const TO_DECIDE = '対話で決めること'
const OPTIONAL_ITEMS = [KIND, ORIGIN, USE, TO_DECIDE]
export const UNCONFIRMED = '@未確認'
const TAGS_AT_END = /(?:\s*@[^\s@]+)+$/
const KNOWN_TAGS = [UNCONFIRMED, '@人が見る']
/** 出てきても、問いのきっかけにしない項目。 */
const NOT_ASKED = [...OPTIONAL_ITEMS, 'しないこと', '自由に決めてよいこと']
const answerTag = (question: Question) => `@問い:${question.id}`

/** 問いの表。kind が共通か、遺伝子に書いた種類と同じ問いだけを使う。遺伝子に words のどれかが出たら ask を聞く。issue は、その問いの元になった tane の Issue。 */
export const QUESTIONS = [...readKinds().values()].flat()

/**
 * 1つのアプリの遺伝子を調べ、機械でわかる問題を返す。
 * files は { file, source } の並びで、先頭がアプリ全体のこと、残りは機能ごとのファイル。
 * unreadable があれば Gherkin として読めておらず、ほかの項目は調べていない。
 */
export function check(files: Source[], questions = QUESTIONS): (Findings & { unreadable?: undefined }) | { unreadable: Located[] } {
  const parsed = files.map(({ file, source }) => ({ file, source, ...parse(source) }))
  const unreadable = collect(parsed, ({ errors }) => errors)
  if (unreadable.length > 0) return { unreadable }

  const genes: Gene[] = parsed.map(({ file, source, feature }) => ({
    file,
    feature: feature!,
    lines: source.split(/\r?\n/),
    rules: feature!.children.flatMap((child) => child.rule ?? []),
  }))
  const app = genes[0]!
  const features = genes.slice(1)
  const kinds = kindsIn(app.feature, app.lines)
  return {
    ruleCounts: genes.map(({ file, rules }) => ({ file, count: rules.length })),
    complete: [
      ...collect([app], ({ feature, lines }) => checkApp(feature, lines)),
      ...collect(features, ({ file, feature, lines }) => checkFeature(feature, lines, file)),
      ...collect(genes, (gene) => checkRules(gene, features.length > 0 && gene === app)),
      ...collect(genes, ({ feature, rules }) => findTagTypos(feature, rules, questions)),
    ],
    checkable: collect(genes, ({ rules }) => rules.flatMap(checkExamples)),
    consistent: [
      ...collect([app], ({ feature, lines }) => findRepeatedWords(feature, lines)),
      ...findRepeatedRules(genes),
    ],
    unanswered: [
      ...collect([app], ({ feature, lines }) => findUndecided(feature, lines)),
      ...findUnanswered(genes, questions.filter(({ kind }) => kind === COMMON || kinds.includes(kind))),
    ],
    unconfirmed: collect(genes, ({ feature, rules, lines }) => findUnconfirmed(feature, rules, lines)),
  }
}

/** 遺伝子に書いたアプリの種類。読めない時と、書いていない時は空。 */
export function appKinds(files: Source[]) {
  const source = files[0]?.source ?? ''
  const { feature } = parse(source)
  return feature ? kindsIn(feature, source.split(/\r?\n/)) : []
}

function kindsIn(feature: Feature, lines: string[]) {
  const content = readDescription(feature, lines).items.get(KIND)?.content ?? []
  return content.flatMap(({ text }) => text.replace(TAGS_AT_END, '').split(/[、,]/)).map((kind) => kind.replace(/^[-*]\s*/, '').trim().normalize('NFC')).filter((kind) => kind && kind !== 'なし')
}

/** 機能の説明文にある項目の中身。なければ undefined。 */
export function itemOf(source: string, name: string) {
  const { feature } = parse(source)
  return feature && readDescription(feature, source.split(/\r?\n/)).items.get(name)?.content.map(({ text }) => text.replace(TAGS_AT_END, '')).join(' ')
}

/** 種から写した「対話で決めること」のうち、まだ残っているもの。 */
function findUndecided(feature: Feature, lines: string[]) {
  const content = readDescription(feature, lines).items.get(TO_DECIDE)?.content ?? []
  return content.flatMap(({ line, text }) => {
    const body = text.replace(TAGS_AT_END, '').replace(/^[-*]\s*/, '')
    return body === 'なし' ? [] : [{ line, message: `まだ決めていない: ${body}（答えをルールにしたら、この行を消す）` }]
  })
}

function collect<G extends { file: string }, P extends { line: number }>(genes: G[], find: (gene: G) => P[]) {
  return genes.flatMap((gene) => find(gene).map((problem) => ({ file: gene.file, ...problem })))
}

function parse(source: string): Parsed {
  try {
    const parser = new Parser(
      new AstBuilder(IdGenerator.incrementing()),
      new GherkinClassicTokenMatcher()
    )
    const { feature } = parser.parse(source)
    return { feature, errors: feature ? [] : [{ line: 1, message: '「機能:」がない' }] }
  } catch (error) {
    if (!(error instanceof Errors.GherkinException)) throw error
    return { errors: readErrors(error, source) }
  }
}

function readErrors(error: Errors.GherkinException, source: string): Problem[] {
  const found = ((error.errors ?? [error]) as Errors.GherkinException[]).map(({ location, message }) => {
    const got = message.match(/got '(.*)'$/s)
    return {
      line: location?.line ?? 1,
      message: got ? `ここには書けない行「${got[1]}」` : message.replace(/^\(\d+:\d+\): /, ''),
    }
  })
  if (!/^\s*#\s*language\s*:/m.test(source)) {
    found.unshift({ line: 1, message: '最初の行に「# language: ja」がない' })
  }
  return found
}

/** 機能の説明文を、目的と項目ごとの行に分ける。 */
function readDescription(feature: Feature, lines: string[]) {
  const purpose: Line[] = []
  const items = new Map<string, { line: number; content: Line[] }>()
  let current = purpose
  for (let line = feature.location.line + 1; line < descriptionEnd(feature, lines); line++) {
    const text = lines[line - 1]!.trim()
    if (!text || text.startsWith('#')) continue
    const item = [...OPTIONAL_ITEMS, ...ITEMS].find((name) => new RegExp(`^${name}\\s*([:：]|$)`).test(text))
    if (!item) {
      current.push({ line, text })
      continue
    }
    const body = text.slice(item.length).replace(/^\s*[:：]\s*/, '')
    current = body ? [{ line, text: body }] : []
    items.set(item, { line, content: current })
  }
  return { purpose, items }
}

/** ルールの名前と、機能の説明文の行。 */
export function outline(source: string) {
  const { feature } = parse(source)
  if (!feature) return { rules: [], described: [] }
  return {
    rules: feature.children.flatMap(({ rule }) => rule?.name ?? []),
    described: descriptionLines(feature, source.split(/\r?\n/)).map(({ text }) => text).filter(Boolean),
  }
}

/** 種の中で、本人の確認が要る行。ルールとシナリオは行の上に、説明文は行の終わりに印を付ける。 */
export function confirmable(source: string) {
  const { feature, errors } = parse(source)
  if (!feature) throw new Error(`Gherkin として読めない: ${errors[0]?.message}`)
  const lines = source.split(/\r?\n/)
  const { purpose, items } = readDescription(feature, lines)
  const described = [...items].flatMap(([name, { content }]) => (OPTIONAL_ITEMS.includes(name) ? [] : content))
  const rules = feature.children.flatMap(({ rule }) => rule ?? [])
  return {
    purposeEnd: purpose.at(-1)?.line ?? feature.location.line,
    described: [...purpose, ...described].map(({ line }) => line),
    nodes: [...rules, ...[feature, ...rules].flatMap(scenariosOf)],
    optional: new Set(OPTIONAL_ITEMS.flatMap((name) => {
      const item = items.get(name)
      return item && name !== TO_DECIDE ? [item.line, ...item.content.map(({ line }) => line)] : []
    })),
  }
}

function checkPurpose(feature: Feature, purpose: Line[]) {
  return purpose.length
    ? []
    : [{ line: feature.location.line, message: '目的がない。「機能:」のすぐ下に書く' }]
}

function checkApp(feature: Feature, lines: string[]) {
  const { purpose, items } = readDescription(feature, lines)
  const problems = checkPurpose(feature, purpose)
  for (const name of ITEMS) {
    const item = items.get(name)
    if (!item) {
      problems.push({
        line: feature.location.line,
        message: `「${name}」がない。なければ「${name}: なし」と書く`,
      })
    } else if (item.content.length === 0) {
      problems.push({ line: item.line, message: `「${name}」の中身がない。なければ「なし」と書く` })
    }
  }
  return problems
}

function checkFeature(feature: Feature, lines: string[], file: string) {
  const { purpose, items } = readDescription(feature, lines)
  const expected = basename(file, '.feature').normalize('NFC')
  const nameMismatch =
    expected === feature.name.trim().normalize('NFC')
      ? []
      : [{ line: feature.location.line, message: `機能の名前「${feature.name}」が、ファイル名「${expected}」と違う` }]
  const misplaced = [...items].map(([name, { line }]) => ({
    line,
    message: `「${name}」は、アプリ.feature にまとめて書く`,
  }))
  return [...nameMismatch, ...checkPurpose(feature, purpose), ...misplaced]
}

function findRepeatedWords(feature: Feature, lines: string[]) {
  const words = readDescription(feature, lines).items.get('言葉')?.content ?? []
  const seen = new Map<string, number | string>()
  return words.flatMap(({ line, text }) => {
    const word = text.match(/^[-*]\s*([^:：]+?)\s*[:：]/)?.[1]
    if (!word) return []
    if (seen.has(word)) return [{ line, message: `言葉「${word}」は、${seen.get(word)}行目でも決めている` }]
    seen.set(word, line)
    return []
  })
}

function findRepeatedRules(genes: Gene[]) {
  const seen = new Map<string, number | string>()
  return collect(genes, ({ file, rules }) =>
    rules.flatMap((rule) => {
      const name = rule.name.replace(/\s/g, '')
      const line = rule.location.line
      if (seen.has(name)) return [{ line, message: `ルール「${rule.name}」は、${seen.get(name)} にもある` }]
      seen.set(name, `${file}:${line}`)
      return []
    })
  )
}

/** 機能の説明文が終わる行。最初のルールやシナリオ（付いているタグを含む）の行。 */
function descriptionEnd(feature: Feature, lines: string[]) {
  const first = feature.children[0]
  if (!first) return lines.length + 1
  const node = first.rule ?? first.scenario ?? first.background!
  return Math.min(node.location.line, ...('tags' in node ? node.tags : []).map((tag) => tag.location.line))
}

function checkRules({ feature, rules, lines }: Gene, mayBeEmpty: boolean) {
  const problems: Problem[] = []
  if (rules.length === 0 && !mayBeEmpty) {
    problems.push({ line: feature.location.line, message: '「ルール:」が1つもない' })
  }
  // 書き間違えた「ルール:」は説明文として読まれ、続くシナリオは1つ前のものに付いてしまう。
  for (const { scenario } of feature.children) {
    if (scenario) {
      problems.push({
        line: scenario.location.line,
        message: `シナリオ「${scenario.name}」がルールの中にない。上の「ルール:」の書き間違いかもしれない`,
      })
    }
  }
  for (const node of [feature, ...rules, ...scenariosOf(feature), ...rules.flatMap(scenariosOf)]) {
    let index = node.location.line - 1
    for (const text of node.description.split('\n')) {
      const at = lines.indexOf(text.replace(/\r$/, ''), index + 1)
      if (at !== -1) index = at
      const word = text.trim().match(/^([^\s:：]+)\s*[:：]/)?.[1]
      if (!word || !['ルール', 'シナリオ'].some((keyword) => distance(word, keyword) <= 1)) continue
      problems.push({
        line: index + 1,
        message: `「${text.trim()}」が説明文として読まれている。「ルール:」「シナリオ:」の書き間違いかもしれない（コロンは半角）`,
      })
    }
  }
  return problems.sort((a, b) => a.line - b.line)
}

function checkExamples(rule: Rule): Problem[] {
  const scenarios = scenariosOf(rule)
  if (scenarios.length === 0) {
    return [{ line: rule.location.line, message: `ルール「${rule.name}」に例（シナリオ）がない` }]
  }
  return scenarios.flatMap((scenario) => {
    const problems: Problem[] = []
    const add = (message: string) =>
      problems.push({ line: scenario.location.line, message: `シナリオ「${scenario.name}」${message}` })
    if (!scenario.steps.some((step) => step.keywordType === 'Outcome')) {
      add('に「ならば」（結果）がない')
    }
    const usesTable = scenario.steps.flatMap(stepTexts).some((text) => /<[^<>]+>/.test(text))
    const hasRows = scenario.examples.some((examples) => examples.tableBody.length > 0)
    if ((usesTable || scenario.examples.length > 0) && !hasRows) add('の「例:」の表に値がない')
    return problems
  })
}

function stepTexts({ text, docString, dataTable }: Step) {
  const cells = dataTable?.rows.flatMap((row) => row.cells.map((cell) => cell.value)) ?? []
  return [text, docString?.content ?? '', ...cells]
}

function taggedNodes(feature: Feature, rules: Rule[]): { node: { name: string; tags: readonly Tag[] }; label: string }[] {
  const scenarios = [feature, ...rules].flatMap(scenariosOf)
  return [
    { node: feature, label: '機能' },
    ...rules.map((node) => ({ node, label: 'ルール' })),
    ...scenarios.flatMap((scenario) => [
      { node: scenario, label: 'シナリオ' },
      ...scenario.examples.map((node) => ({ node, label: '例' })),
    ]),
  ]
}

/** 言葉が出ているのに、答えの印「@問い:…」がどこにもない問い。言葉が最初に出た行を示す。 */
function findUnanswered(genes: Gene[], questions: Question[]): Located[] {
  const tags = new Set(
    genes.flatMap(({ feature, rules, lines }) => [
      ...taggedNodes(feature, rules).flatMap(({ node }) => node.tags.map((tag) => tag.name)),
      ...descriptionLines(feature, lines).flatMap(({ text }) => tagsAtEnd(text)),
    ])
  )
  const texts = collect(genes, ({ feature, lines }) => askedLines(feature, lines))
  return questions.flatMap((question) => {
    if (tags.has(answerTag(question))) return []
    for (const { file, line, text } of texts) {
      const word = question.words.find((word) => text.includes(word))
      if (word) return [{ file, line, message: `「${word}」がある。${question.ask}（答えの印: ${answerTag(question)}）` }]
    }
    return []
  })
}

/** 問いのきっかけを探す行。コメントとタグの行、NOT_ASKED の項目は除く。 */
function askedLines(feature: Feature, lines: string[]) {
  const { purpose, items } = readDescription(feature, lines)
  const described = [...items].flatMap(([name, { content }]) => (NOT_ASKED.includes(name) ? [] : content))
  const end = descriptionEnd(feature, lines)
  const rules = lines
    .slice(end - 1)
    .map((text, index) => ({ line: end + index, text: text.trim() }))
    .filter(({ text }) => !/^[#@]/.test(text))
  return [{ line: feature.location.line, text: feature.name }, ...purpose, ...described, ...rules]
}

function findTagTypos(feature: Feature, rules: Rule[], questions: Question[]) {
  const knownTags = [...KNOWN_TAGS, ...questions.map(answerTag)]
  return taggedNodes(feature, rules)
    .flatMap(({ node }) => node.tags)
    .flatMap((tag) => {
      if (knownTags.includes(tag.name)) return []
      const close = knownTags.find((known) => distance(tag.name, known) <= 1)
      return close
        ? [{ line: tag.location.line, message: `タグ「${tag.name}」は「${close}」の書き間違いかもしれない` }]
        : []
    })
    .sort((a, b) => a.line - b.line)
}

function findUnconfirmed(feature: Feature, rules: Rule[], lines: string[]) {
  const tagged = taggedNodes(feature, rules).flatMap(({ node, label }) =>
    node.tags
      .filter((tag) => tag.name === UNCONFIRMED)
      .map((tag) => ({ line: tag.location.line, message: `${label}「${node.name}」` }))
  )
  // タグはルールと例にしか付けられないので、目的や「しないこと」では行の終わりの印を数える。
  const described = descriptionLines(feature, lines)
    .filter(({ text }) => tagsAtEnd(text).includes(UNCONFIRMED))
    .map(({ line, text }) => ({ line, message: `「${text.replace(TAGS_AT_END, '')}」` }))
  return [...tagged, ...described].sort((a, b) => a.line - b.line)
}

/** 機能の説明文の行。コメントは除く。 */
function descriptionLines(feature: Feature, lines: string[]) {
  const start = feature.location.line
  return lines
    .slice(start, descriptionEnd(feature, lines) - 1)
    .map((text, index) => ({ line: start + index + 1, text: text.trim() }))
    .filter(({ text }) => !text.startsWith('#'))
}

function tagsAtEnd(text: string): string[] {
  return text.match(TAGS_AT_END)?.[0].match(/@[^\s@]+/g) ?? []
}

function scenariosOf(node: Feature | Rule): Scenario[] {
  return node.children.flatMap((child) => child.scenario ?? [])
}

function distance(a: string, b: string) {
  let row = [...Array(b.length + 1).keys()]
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    row = next
  }
  return row[b.length]!
}
