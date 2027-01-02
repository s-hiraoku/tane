/** Markdown から、見出しの下の文を取り出す。書式に残っているコメントは、書いたことにしない。 */
export function section(body: string, title: string) {
  const lines = body.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)
  const start = lines.findIndex((line) => line.replace(/^#+\s*/, '').trim() === title && line.startsWith('#'))
  if (start === -1) return ''
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((line) => /^#{1,6}\s/.test(line))
  return rest.slice(0, end === -1 ? undefined : end).join('\n').trim()
}
