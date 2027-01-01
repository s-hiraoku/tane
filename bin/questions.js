/**
 * 聞き漏らしから作った問い。スキルの文章には足さず、ここに1件ずつ足す。
 * words のどれかがルールの名前にあれば、そのルールはこの問いに答えるまで下書きになる。
 */
export const QUESTIONS = [
  {
    id: '外の物',
    ask: 'この操作で、アプリの外の物（ほかのアプリ、ファイル、コピーした中身）を壊さないか',
    words: ['コピー', '貼り付け', '書き出', '上書き', 'ショートカット'],
  },
  {
    id: '途中',
    ask: '途中で止まる、重なる、失敗する時も、この約束は守られるか',
    words: ['消えない', '消えず', '残る', '残って', '失わ', '変わらない'],
  },
  {
    id: '読み方',
    ask: 'この言葉は、2通りに読めないか。例だけで1つに決まるか',
    words: ['数える', '文字数', '近い', 'すぐ', '最後の', '元の'],
  },
]

const ANSWER = '@答え:'
const UNRELATED = '@関係なし:'

/** ルールが答えていない問いと、問いの名前を書き間違えたタグを返す。 */
export function checkQuestions(rules, questions = QUESTIONS) {
  const unanswered = []
  const unknown = []
  for (const rule of rules) {
    const scenarios = rule.children.flatMap((child) => child.scenario ?? [])
    const tags = [
      ...rule.tags.filter(({ name }) => name.startsWith(UNRELATED)),
      ...scenarios.flatMap((scenario) => scenario.tags).filter(({ name }) => name.startsWith(ANSWER)),
    ]
    const answered = new Set()
    for (const { name, location } of tags) {
      const id = name.slice(name.indexOf(':') + 1)
      answered.add(id)
      if (!questions.some((question) => question.id === id)) {
        unknown.push({ line: location.line, message: `タグ「${name}」の問いは、ない` })
      }
    }
    for (const { id, ask, words } of questions) {
      const word = words.find((one) => rule.name.includes(one))
      if (word && !answered.has(id)) {
        unanswered.push({
          line: rule.location.line,
          message: `ルール「${rule.name}」の「${word}」: ${ask}（例に ${ANSWER}${id}、関係なければルールに ${UNRELATED}${id}）`,
        })
      }
    }
  }
  return { unanswered, unknown }
}
