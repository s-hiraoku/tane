import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** アプリの遺伝子のファイル。 */
export function genes(app: string) {
  const files = readdirSync(app, { recursive: true, encoding: 'utf8' })
  return files.filter((name) => name.endsWith('.feature') && !/(^|\/)(node_modules|\.git)\//.test(name))
}

/** 公開の場所に出してはいけない名前。アプリの名前と、リポジトリの名前。 */
export function names(app: string, repository: string) {
  const files = genes(app)
  const main = files.length === 1 ? files : files.filter((file) => file.normalize('NFC').endsWith('アプリ.feature'))
  const titles = main.map((file) => readFileSync(join(app, file), 'utf8').match(/^\s*機能:\s*(.+?)\s*$/m)?.[1] ?? '')
  return [...repository.split('/'), ...titles].filter(Boolean)
}
