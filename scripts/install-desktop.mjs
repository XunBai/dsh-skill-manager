// 把 dsh-skill-manager link 进桌面 profile（幂等，可重复跑）。
//
// 做三件事：
//   1) profile/package.json 的 dependencies 加 "dsh-skill-manager": "link:<本插件目录>"
//   2) dsh.profile.bundles 加 "dsh-skill-manager"
//   3) profile/node_modules/dsh-skill-manager 建目录 junction 指向本插件
// 改完需要重启 DSH 才会挂载（技能改动本身不需要重启，新会话即可）。
//
// 用法：node scripts/install-desktop.mjs [profileDir]
import { readFileSync, writeFileSync, copyFileSync, existsSync, lstatSync, symlinkSync, readlinkSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pluginDir = resolve(here, '..')
const pkg = JSON.parse(readFileSync(join(pluginDir, 'package.json'), 'utf8'))
const expandHome = (p) => (p === '~' ? os.homedir() : (p.startsWith('~/') || p.startsWith('~\\') ? join(os.homedir(), p.slice(2)) : p))
const profileDir = resolve(expandHome(process.argv[2] || process.env.DSH_PROFILE_DIR || '~/.dsh/profiles/desktop'))
const profileFile = join(profileDir, 'package.json')

if (!existsSync(profileFile)) {
  console.error(`✗ 找不到 profile：${profileFile}`)
  process.exit(1)
}

const profile = JSON.parse(readFileSync(profileFile, 'utf8'))
profile.dependencies = profile.dependencies || {}
profile.dsh = profile.dsh || {}
profile.dsh.profile = profile.dsh.profile || {}
const bundles = Array.isArray(profile.dsh.profile.bundles) ? profile.dsh.profile.bundles : []

const wantDep = 'link:' + pluginDir.replace(/\\/g, '/')
let changed = false
if (profile.dependencies[pkg.name] !== wantDep) {
  profile.dependencies[pkg.name] = wantDep
  changed = true
}
if (!bundles.includes(pkg.name)) {
  bundles.push(pkg.name)
  profile.dsh.profile.bundles = bundles
  changed = true
}

if (changed) {
  const backup = profileFile + '.bak-' + new Date().toISOString().replace(/[:.]/g, '-')
  copyFileSync(profileFile, backup)
  writeFileSync(profileFile, JSON.stringify(profile, null, 2) + '\n', 'utf8')
  console.log(`✓ 已更新 ${profileFile}（备份：${backup}）`)
} else {
  console.log('· profile 配置已是最新，不用改')
}

const linkPath = join(profileDir, 'node_modules', pkg.name)
let linkOk = false
try {
  const stat = lstatSync(linkPath, { throwIfNoEntry: false })
  if (stat) {
    const target = stat.isSymbolicLink() ? readlinkSync(linkPath) : ''
    linkOk = target && resolve(linkPath, '..', target) === pluginDir
    if (!linkOk) {
      console.log(`! ${linkPath} 已存在但不是指向本插件的链接（${target || '普通目录'}），未覆盖；请先手动处理`)
    }
  }
} catch { /* 不存在按未创建处理 */ }

if (!linkOk && !existsSync(linkPath)) {
  try {
    symlinkSync(pluginDir, linkPath, 'junction')
    linkOk = true
    console.log(`✓ 已建立目录链接 ${linkPath} → ${pluginDir}`)
  } catch (error) {
    console.error(`✗ 建链接失败：${error.message}`)
  }
}

if (linkOk && !existsSync(join(linkPath, 'src', 'host.js'))) {
  console.error('✗ 链接目标里找不到 src/host.js，请检查插件目录')
  process.exit(1)
}

console.log(linkOk ? '\n完成。重启 DSH 后侧栏会出现「技能」入口。' : '\n链接没建好，重启后不会挂载。')
