// 一次性迁移：把全局 / 旧停用区 / 各工作区里的真实技能目录收进 skill-store，
// 再在原位置补 junction；重复的先备份并报告，不覆盖。
//
// 用法：node scripts/migrate-to-store.mjs [工作区路径 ...]
import {
  mkdirSync, readdirSync, copyFileSync, rmSync, renameSync, symlinkSync,
  existsSync, statSync, realpathSync,
} from 'node:fs'
import { join, resolve, dirname, basename } from 'node:path'
import os from 'node:os'

const HOME = os.homedir()
const storeDir = join(HOME, '.dsh', 'skill-store')
const globalDir = join(HOME, '.dsh', 'skills')
const legacyDisabled = join(HOME, '.dsh', 'skills-disabled')
const managerDir = join(HOME, '.dsh', 'skill-manager')
const backupDir = join(managerDir, 'migration-backup', new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19))
const mirrorDir = join(managerDir, 'mirror')

const workspaces = process.argv.slice(2).filter(Boolean).map((p) => resolve(p))
const sources = [
  { key: 'global', dir: globalDir, enable: true, label: '全局' },
  ...workspaces.map((ws) => ({ key: 'ws-' + hash8(ws), dir: join(ws, '.dsh', 'skills'), enable: true, label: '工作区 · ' + basename(ws) })),
  { key: 'legacy-disabled', dir: legacyDisabled, enable: false, label: '旧停用区' },
]

function hash8(text) {
  let h = 0
  for (const ch of String(text)) h = (h * 31 + ch.codePointAt(0)) >>> 0
  return h.toString(16).padStart(8, '0')
}
const isDir = (p) => { try { return statSync(p).isDirectory() } catch { return false } }
const realOf = (p) => { try { return realpathSync.native(p) } catch { return '' } }
const isLink = (p, name) => {
  const rp = realOf(p)
  const parent = realOf(dirname(p))
  if (!rp || !parent) return false
  return rp.toLowerCase() !== join(parent, name).toLowerCase()
}

mkdirSync(storeDir, { recursive: true })
mkdirSync(mirrorDir, { recursive: true })
mkdirSync(backupDir, { recursive: true })

const moved = []
const skipped = []
const conflicts = []

function backupOnce(label, name, dir) {
  const dest = join(backupDir, label.replace(/[\\/:*?"<>|]/g, '_'), name)
  if (existsSync(dest)) return
  mkdirSync(dest, { recursive: true })
  copyTree(dir, dest)
}

function copyTree(src, dest) {
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    const s = join(src, entry.name)
    const d = join(dest, entry.name)
    if (entry.isDirectory()) { mkdirSync(d, { recursive: true }); copyTree(s, d) }
    else { copyFileSync(s, d) }
  }
}

function mirror(id) {
  const src = join(storeDir, id)
  const dest = join(mirrorDir, id)
  rmSync(dest, { recursive: true, force: true })
  mkdirSync(dest, { recursive: true })
  copyTree(src, dest)
}

for (const source of sources) {
  if (!isDir(source.dir)) continue
  for (const entry of readdirSync(source.dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const dir = join(source.dir, entry.name)
    if (!isDir(dir)) continue
    if (isLink(dir, entry.name)) { skipped.push(`${source.label}/${entry.name}：已经是链接`); continue }
    if (!existsSync(join(dir, 'SKILL.md'))) { skipped.push(`${source.label}/${entry.name}：没有 SKILL.md`); continue }

    const target = join(storeDir, entry.name)
    backupOnce(source.label, entry.name, dir)
    if (existsSync(target)) {
      conflicts.push(`${source.label}/${entry.name}：skill-store 里已有同名，未动（旧副本已备份）`)
      continue
    }
    try {
      renameSync(dir, target)
    } catch (error) {
      copyTree(dir, target)
      rmSync(dir, { recursive: true, force: true })
    }
    mirror(entry.name)
    if (source.enable) {
      try { symlinkSync(target, dir, 'junction') } catch (error) {
        console.error(`✗ ${source.label}/${entry.name} 补链接失败：${error.message}`)
      }
    }
    moved.push(`${source.label}/${entry.name} → ${target}${source.enable ? '（已补链接）' : '（未启用）'}`)
  }
}

console.log('备份：' + backupDir)
console.log(`\n迁移 ${moved.length} 个：`)
for (const line of moved) console.log('  ✓ ' + line)
if (conflicts.length) {
  console.log(`\n冲突 ${conflicts.length} 个（需人工合并）：`)
  for (const line of conflicts) console.log('  ! ' + line)
}
if (skipped.length) {
  console.log(`\n跳过 ${skipped.length} 个：`)
  for (const line of skipped) console.log('  · ' + line)
}
