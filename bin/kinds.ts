import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** どの種類のアプリにも要る問いを置くフォルダの名前。 */
export const COMMON = '共通'
/** アプリの種類ごとに、フォルダを1つ置く。足すだけで新しい種類になり、ほかの種類やコードは変えなくてよい。 */
const ROOT = fileURLToPath(new URL('../種類', import.meta.url))

/** kind は、問いを使うアプリの種類。フォルダの名前から決まる。 */
export type Question = { id: string; kind: string; words: string[]; ask: string; issue: number }

/** 種類の名前と、その種類の問い。 */
export function readKinds(root = ROOT) {
  const names = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map(({ name }) => name).sort()
  return new Map(names.map((name) => {
    const kind = name.normalize('NFC')
    const rows: Omit<Question, 'kind'>[] = JSON.parse(readFileSync(join(root, name, '問い.json'), 'utf8'))
    return [kind, rows.map((row): Question => ({ ...row, kind }))]
  }))
}
