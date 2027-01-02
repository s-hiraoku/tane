import assert from 'node:assert/strict'
import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../bin/tane.ts', import.meta.url))

type Repo = {
  dir: string
  init: () => SpawnSyncReturns<string>
  read: (name: string) => string
  write: (name: string, text: string) => void
}

function inRepo(run: (repo: Repo) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'tane-init-'))
  try {
    run({
      dir,
      init: () => spawnSync(process.execPath, [cli, 'init'], { cwd: dir, encoding: 'utf8' }),
      read: (name) => readFileSync(join(dir, name), 'utf8'),
      write: (name, text) => writeFileSync(join(dir, name), text),
    })
  } finally {
    rmSync(dir, { recursive: true })
  }
}

test('空のリポジトリに、AGENTS.md と検査のワークフローだけを作る', () => {
  inRepo(({ dir, init, read }) => {
    assert.equal(init().status, 0)
    assert.deepEqual(readdirSync(dir), ['.github', 'AGENTS.md'])
    assert.deepEqual(readdirSync(join(dir, '.github/workflows')), ['tane-check.yml', 'tane.yml'])
    assert.match(read('AGENTS.md'), /気づきを tane に返す/)
    assert.match(read('.github/workflows/tane-check.yml'), /app\.yml@main\n/)
  })
})

test('前からある内容を残し、2回動かしても増えない', () => {
  inRepo(({ init, read, write }) => {
    write('AGENTS.md', '# 前からの決まり\n')
    write('CLAUDE.md', '# Claude の決まり\n')
    init()
    const first = [read('AGENTS.md'), read('CLAUDE.md')]
    assert.ok(first[0]!.startsWith('# 前からの決まり\n\n<!-- tane:start -->'))
    assert.equal(first[1], '# Claude の決まり\n\n@AGENTS.md\n')
    assert.match(init().stdout, /もう入っている/)
    assert.deepEqual([read('AGENTS.md'), read('CLAUDE.md')], first)
  })
})

test('古い決まりは、その部分だけ新しくする', () => {
  inRepo(({ init, read, write }) => {
    write('AGENTS.md', '前\n\n<!-- tane:start -->\n古い決まり\n<!-- tane:end -->\n\n後\n')
    init()
    const text = read('AGENTS.md')
    assert.ok(text.startsWith('前\n') && text.endsWith('<!-- tane:end -->\n\n後\n'))
    assert.doesNotMatch(text, /古い決まり/)
  })
})

test('印が片方だけの時は、何も変えずに知らせる', () => {
  inRepo(({ init, read, write }) => {
    const broken = '前\n<!-- tane:start -->\n大事な内容\n'
    write('AGENTS.md', broken)
    assert.equal(init().status, 2)
    assert.equal(read('AGENTS.md'), broken)
  })
})

test('CLAUDE.md が AGENTS.md へのリンクなら、読み込む行を足さない', () => {
  inRepo(({ dir, init, read, write }) => {
    write('AGENTS.md', '決まり\n')
    symlinkSync('AGENTS.md', join(dir, 'CLAUDE.md'))
    init()
    assert.doesNotMatch(read('AGENTS.md'), /^@AGENTS\.md$/m)
  })
})

test('別の AGENTS.md や、コードの中の @AGENTS.md は、読み込みと数えない', () => {
  for (const text of ['@docs/AGENTS.md\n', '`@AGENTS.md` と書く\n', '```\n@AGENTS.md\n```\n', '~~~\n@AGENTS.md\n~~~\n']) {
    inRepo(({ init, read, write }) => {
      write('CLAUDE.md', text)
      init()
      assert.equal(read('CLAUDE.md'), `${text}\n@AGENTS.md\n`)
    })
  }
})

test('CLAUDE.local.md だけがある時は、読み込むための CLAUDE.md を作る', () => {
  inRepo(({ init, read, write }) => {
    write('CLAUDE.local.md', '自分用\n')
    init()
    assert.equal(read('CLAUDE.md'), '@AGENTS.md\n')
    assert.equal(read('CLAUDE.local.md'), '自分用\n')
  })
})

test('文の中で印を説明しているだけなら、その文を残して後ろに足す', () => {
  inRepo(({ init, read, write }) => {
    const text = '`<!-- tane:start -->` から `<!-- tane:end -->` までは自動で書く。\n'
    write('AGENTS.md', text)
    init()
    assert.ok(read('AGENTS.md').startsWith(`${text}\n<!-- tane:start -->\n`))
  })
})
