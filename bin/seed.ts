import { createHash } from 'node:crypto'
import { check, confirmable, itemOf, ORIGIN, outline, QUESTIONS, TO_DECIDE, UNCONFIRMED, USE } from './check.ts'

/** 選ぶための一覧。中身は出さず、名前と、どんな時に使うかだけを並べる。 */
export function seedList(seeds: Map<string, string>) {
  return [...seeds].map(([name, source]) => `${name}: ${itemOf(source, USE)}`)
}

/**
 * 種を写して、新しいアプリの遺伝子の始まりを作る。
 * 本人がまだ見ていないので、ルール、シナリオ、説明文のすべてに @未確認 を付ける。
 */
export function startFrom(name: string, source: string) {
  const { purposeEnd, described, nodes, optional } = confirmable(source)
  const version = createHash('sha256').update(source).digest('hex').slice(0, 8)
  const marks = new Map(nodes.map(({ tags, location }) => [tags.at(-1)?.location.line ?? location.line, tags.length > 0]))
  const lines = source.split(/\r?\n/)
  // 外した行の前と後ろが両方空いていると、空の行が続く。後ろの1行も外す。
  const spare = (index: number) => {
    let before = index - 1
    while (optional.has(before + 1)) before--
    return before < index - 1 && !lines[index]!.trim() && !lines[before]?.trim()
  }
  return lines.flatMap((text, index) => {
    const line = index + 1
    const marked = described.includes(line) ? `${text.trimEnd()} ${UNCONFIRMED}` : text
    if (line === purposeEnd) return [marked, '', `  アプリの種類: ${name}`, `  ${ORIGIN}: ${name}（版 ${version}）`]
    if (optional.has(line) || spare(index)) return []
    if (described.includes(line)) return [marked]
    const tagged = marks.get(line)
    if (tagged === undefined) return [text]
    return tagged ? [`${text.trimEnd()} ${UNCONFIRMED}`] : [`${text.match(/^\s*/)![0]}${UNCONFIRMED}`, text]
  }).join('\n')
}

/** 種として成り立っていない所。写した時と同じ形にして調べ、その種類の問いにも当てる。 */
export function seedProblems(name: string, source: string, questions = QUESTIONS) {
  const problems = [USE, TO_DECIDE].filter((item) => !itemOf(source, item)).map((item) => `「${item}」がない`)
  if (source.includes(UNCONFIRMED)) problems.push(`${UNCONFIRMED} が残っている`)
  const result = check([{ file: '種.feature', source }], questions)
  if (result.unreadable) return [...problems, ...result.unreadable.map(({ line, message }) => `${line}行目: ${message}`)]
  const copied = check([{ file: '種.feature', source: startFrom(name, source) }], questions)
  if (copied.unreadable) throw new Error(`写した種が読めない: ${copied.unreadable[0]?.message}`)
  const undecided = result.unanswered.filter(({ message }) => message.startsWith('まだ決めていない')).length
  return [
    ...problems,
    ...[...copied.complete, ...copied.checkable, ...copied.consistent].map(({ message }) => message),
    ...copied.unanswered.slice(undecided).map(({ message }) => message),
  ]
}

/** 1つのアプリだけの値かもしれない所。例の中の数字は題材なので見ない。残してよいかは人が決める。 */
export function seedNotices(source: string) {
  const { rules, described } = outline(source)
  const values = [...rules, ...described].filter((text) => /[0-9０-９]+\s*(円|ドル|時|分|秒|日|週|月|年|回|人|件|個|%|％)/.test(text))
  return [...values, ...(source.match(/https?:\/\/\S+/g) ?? [])]
}

/** 種から試しに作った別のアプリの遺伝子を調べる。使われなかったルールは、汎用ではない候補。 */
export function compareTrial(seed: string, trial: string) {
  const result = check([{ file: '試し.feature', source: trial }])
  const found = result.unreadable ?? [...result.complete, ...result.checkable, ...result.consistent, ...result.unanswered]
  const used = outline(trial).rules
  return { problems: found.map(({ message }) => message), dropped: outline(seed).rules.filter((name) => !used.includes(name)) }
}
