import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** どの種類のアプリにも要る問いを置くフォルダの名前。 */
export const COMMON = '共通'
/** アプリの種類ごとに、フォルダを1つ置く。足すだけで新しい種類になり、ほかの種類やコードは変えなくてよい。 */
const ROOT = fileURLToPath(new URL('../種類', import.meta.url))

/** kind は、問いを使うアプリの種類。フォルダの名前から決まる。 */
export type Question = { id: string; kind: string; words: string[]; ask: string; issue: number }

/** 種類の名前と、その種類の問い。問いがまだない種類は空になる。 */
export function readKinds(root = ROOT) {
  return new Map(folders(root).map((name) => {
    const kind = name.normalize('NFC')
    const rows: Omit<Question, 'kind'>[] = JSON.parse(read(root, name, '問い.json') ?? '[]')
    return [kind, rows.map((row): Question => ({ ...row, kind }))]
  }))
}

/** 種（Genome）がある種類の名前と、種の中身。 */
export function readSeeds(root = ROOT) {
  return new Map(folders(root).flatMap((name) => {
    const source = read(root, name, '種.feature')
    return source === undefined ? [] : [[name.normalize('NFC'), source] as const]
  }))
}

function folders(root: string) {
  return readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map(({ name }) => name).sort()
}

function read(root: string, name: string, file: string) {
  const path = join(root, name, file)
  return existsSync(path) ? readFileSync(path, 'utf8') : undefined
}
