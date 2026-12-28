import { AstBuilder, GherkinClassicTokenMatcher, Parser } from '@cucumber/gherkin'
import { IdGenerator } from '@cucumber/messages'

const ITEMS = ['言葉', '外とのつながり', 'しないこと', '自由に決めてよいこと']
const UNCONFIRMED = '@未確認'

/**
 * .tane の中身を調べ、機械でわかる問題を返す。
 * unreadable があれば Gherkin として読めておらず、ほかの項目は調べていない。
 */
export function check(source) {
  let feature
  try {
    const parser = new Parser(
      new AstBuilder(IdGenerator.incrementing()),
      new GherkinClassicTokenMatcher()
    )
    feature = parser.parse(source).feature
  } catch (error) {
    if (!error.errors && !error.location) throw error
    return { unreadable: readErrors(error, source) }
  }
  if (!feature) return { unreadable: [{ line: 1, message: '「機能:」がない' }] }

  const rules = feature.children.flatMap((child) => child.rule ?? [])
  const lines = source.split(/\r?\n/)
  return {
    ruleCount: rules.length,
    complete: [...checkItems(feature, lines), ...checkRules(feature, rules, lines)],
    checkable: rules.flatMap(checkExamples),
    unconfirmed: findUnconfirmed(feature, rules),
  }
}

function readErrors(error, source) {
  const found = (error.errors ?? [error]).map(({ location, message }) => {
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

function checkItems(feature, lines) {
  const start = feature.location.line
  const end = descriptionEnd(feature, lines)
  const found = new Map()
  let purpose = false
  let current
  for (let line = start + 1; line < end; line++) {
    const text = lines[line - 1].trim()
    if (!text || text.startsWith('#')) continue
    const item = ITEMS.find((name) => new RegExp(`^${name}\\s*([:：]|$)`).test(text))
    if (item) {
      const body = text.slice(item.length).replace(/^\s*[:：]\s*/, '')
      current = { line, filled: body !== '' }
      found.set(item, current)
    } else if (current) {
      current.filled = true
    } else {
      purpose = true
    }
  }

  const problems = []
  if (!purpose) problems.push({ line: start, message: '目的がない。「機能:」のすぐ下に書く' })
  for (const item of ITEMS) {
    if (!found.has(item)) {
      problems.push({ line: start, message: `「${item}」がない。なければ「${item}: なし」と書く` })
    } else if (!found.get(item).filled) {
      problems.push({
        line: found.get(item).line,
        message: `「${item}」の中身がない。なければ「なし」と書く`,
      })
    }
  }
  return problems
}

/** 機能の説明文が終わる行。最初のルールやシナリオ（付いているタグを含む）の行。 */
function descriptionEnd(feature, lines) {
  const first = feature.children[0]
  if (!first) return lines.length + 1
  const node = first.rule ?? first.scenario ?? first.background
  return Math.min(node.location.line, ...(node.tags ?? []).map((tag) => tag.location.line))
}

function checkRules(feature, rules, lines) {
  const problems = []
  if (rules.length === 0) {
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

function checkExamples(rule) {
  const scenarios = scenariosOf(rule)
  if (scenarios.length === 0) {
    return [{ line: rule.location.line, message: `ルール「${rule.name}」に例（シナリオ）がない` }]
  }
  return scenarios.flatMap((scenario) => {
    const problems = []
    const add = (message) =>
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

function stepTexts({ text, docString, dataTable }) {
  const cells = dataTable?.rows.flatMap((row) => row.cells.map((cell) => cell.value)) ?? []
  return [text, docString?.content ?? '', ...cells]
}

function findUnconfirmed(feature, rules) {
  const tagged = (node, label) =>
    node.tags
      .filter((tag) => tag.name === UNCONFIRMED)
      .map((tag) => ({ line: tag.location.line, message: `${label}「${node.name}」` }))
  const scenarios = [feature, ...rules].flatMap(scenariosOf)
  return [
    ...tagged(feature, '機能'),
    ...rules.flatMap((rule) => tagged(rule, 'ルール')),
    ...scenarios.flatMap((scenario) => [
      ...tagged(scenario, 'シナリオ'),
      ...scenario.examples.flatMap((examples) => tagged(examples, '例')),
    ]),
  ].sort((a, b) => a.line - b.line)
}

function scenariosOf(node) {
  return node.children.flatMap((child) => child.scenario ?? [])
}

function distance(a, b) {
  let row = [...Array(b.length + 1).keys()]
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    row = next
  }
  return row[b.length]
}
