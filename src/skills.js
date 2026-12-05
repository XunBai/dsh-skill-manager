// dsh-skill-manager · 技能文件系统层（v0.3：单一仓库 + 链接启用）
//
// 真身只有一份：~/.dsh/skill-store/<技能名>/
// 启用 = 在「扫描目录」里放一个指向真身的 junction（不是复制、不是搬移）：
//   全局   ~/.dsh/skills/<技能名>              → junction
//   工作区 <workspace>/.dsh/skills/<技能名>     → junction
// 停用 = 删掉对应 junction（真身不动）。
//
// 防「跟随链接的工具」误删真身：
//   1) 真身放在任何工作区之外（工作区被整个删掉也碰不到它）；
//   2) 启用目录里出现真实目录时，只认作「收进仓库前的旧副本」，绝不当链接删；
//   3) 每次写入/迁移后同步一份镜像到 ~/.dsh/skill-manager/mirror/，verify(repair) 可恢复；
//   4) 本文件里所有删除都先确认「这是链接且指向 store」才 rmdir；真实目录只允许 move 到回收站。
//
// Windows 注意：Node 的 lstat 对 junction 返回 isDirectory=true / isSymbolicLink=false，
// 所以链接检测用 realpath 比较，不用 lstat；删链接用 rmdir，不能用 unlink/rm 递归。
import {
  readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, lstatSync,
  existsSync, renameSync, rmSync, cpSync, unlinkSync, rmdirSync,
  realpathSync, symlinkSync,
} from 'node:fs'
import { join, resolve, sep, dirname } from 'node:path'
import os from 'node:os'

const MAX_SKILL_BYTES = 1024 * 1024
const MAX_FILES = 500
const MAX_DEPTH = 4
const MAX_BACKUPS = 10
const ID_RE = /^[^\s\\/:*?"<>|\u0000-\u001f]{1,64}$/u
const BAD_ID = /[\\/:*?"<>|\u0000-\u001f]/

export class SkillError extends Error {
  constructor(message, { status = 400, code = 'bad_request' } = {}) {
    super(message)
    this.name = 'SkillError'
    this.status = status
    this.code = code
  }
}

const isDir = (p) => { try { return statSync(p).isDirectory() } catch { return false } }
const isFile = (p) => { try { return statSync(p).isFile() } catch { return false } }
const normPath = (p) => String(p || '').replace(/[\\/]+$/, '').replace(/\\/g, '/').toLowerCase()

const expandHome = (p) => {
  const s = String(p || '')
  if (s === '~') return os.homedir()
  if (s.startsWith('~/') || s.startsWith('~\\')) return join(os.homedir(), s.slice(2))
  return s
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19)

const ALWAYS_FILE = 'ALWAYS.md'
const alwaysBegin = (id) => `<!-- dsh-skill-manager:begin ${id} -->`
const alwaysEnd = (id) => `<!-- dsh-skill-manager:end ${id} -->`

/** YAML 标量：一律双引号（JSON 字符串是合法 YAML），换行折成空格。 */
function yamlScalar(value) {
  return JSON.stringify(String(value ?? '').replace(/\r?\n/g, ' ').trim())
}

// 注意：必须用 realpathSync.native —— 非 native 版本在 Windows 上对 junction 返回链接自身路径。
const realOf = (p) => { try { return realpathSync.native(p) } catch { return '' } }

/** Windows 的 junction 在 lstat 里是普通目录，只能靠 native realpath 与「父目录真名 + 目录名」的差异判断。 */
function isLinkLike(p, name = '') {
  const rp = realOf(p)
  const parent = realOf(dirname(p))
  if (!rp || !parent) return false
  return normPath(rp) !== normPath(join(parent, name || p.split(/[\\/]/).pop()))
}

/** 断链检测：lstat 说目录、但跟进去 stat 失败（目标没了）。 */
function isBrokenLink(p) {
  try { if (!lstatSync(p).isDirectory()) return false } catch { return false }
  try { statSync(p); return false } catch { return true }
}

/** p 是不是指向 target 的链接。 */
function isLinkInto(p, target) {
  const rp = realOf(p)
  const rt = realOf(target)
  return !!rp && !!rt && normPath(rp) === normPath(rt)
}

/** 只删「链接」：Windows 用 rmdir，POSIX 用 unlink；绝不对真实目录递归删。 */
function removeLinkAt(p, name = '') {
  if (!isLinkLike(p, name)) throw new SkillError('拒绝删除真实目录（只允许删链接）', { code: 'not_a_link' })
  try { rmdirSync(p) } catch { try { unlinkSync(p) } catch (error) {
    throw new SkillError(`删链接失败：${error.message}`, { status: 500, code: 'unlink_failed' })
  } }
}

/** 跨盘/被占用时 rename 失败：退回复制 + 删除（仅用于真实目录）。 */
function moveDir(src, dest) {
  try { renameSync(src, dest); return } catch (error) {
    if (!['EXDEV', 'EPERM', 'EACCES'].includes(error.code)) throw error
  }
  cpSync(src, dest, { recursive: true })
  rmSync(src, { recursive: true, force: true })
}

// ---------------------------------------------------------------------------
// frontmatter
// ---------------------------------------------------------------------------

export function parseFrontmatter(text) {
  const raw = String(text ?? '')
  const lines = raw.split(/\r?\n/)
  if (!lines.length || lines[0].trim() !== '---') {
    return { present: false, closed: false, data: {}, body: raw }
  }
  let end = -1
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') { end = i; break }
  }
  if (end === -1) return { present: true, closed: false, data: {}, body: raw }
  const data = {}
  for (let i = 1; i < end; i++) {
    const line = lines[i]
    if (!line || /^\s/.test(line)) continue
    const m = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line)
    if (!m) continue
    let v = m[2].trim()
    if (v === '' || /^[|>][+-]?$/.test(v)) continue
    if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) {
      try { v = JSON.parse(v) } catch { v = v.slice(1, -1) }
    } else if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) {
      v = v.slice(1, -1).replace(/''/g, "'")
    }
    data[m[1]] = String(v)
  }
  return { present: true, closed: true, data, body: lines.slice(end + 1).join('\n') }
}

function normalizeContent(text, id) {
  const fm = parseFrontmatter(text)
  if (!fm.present || !fm.closed) {
    throw new SkillError('SKILL.md 必须以 --- 开头的 frontmatter 开始，并以第二行 --- 结束', { code: 'frontmatter_missing' })
  }
  const name = String(fm.data.name || '').trim()
  const description = String(fm.data.description || '').trim()
  if (!name) throw new SkillError('frontmatter 缺少 name', { code: 'name_missing' })
  if (!description) throw new SkillError('frontmatter 缺少 description', { code: 'description_missing' })
  if (id && BAD_ID.test(name)) throw new SkillError('name 不能包含路径或 Windows 保留字符', { code: 'name_invalid' })
  if (Buffer.byteLength(text, 'utf8') > MAX_SKILL_BYTES) {
    throw new SkillError(`SKILL.md 超过 ${Math.round(MAX_SKILL_BYTES / 1024)} KB`, { code: 'too_large' })
  }
  return { name, description, data: fm.data }
}

// ---------------------------------------------------------------------------
// 技能对象
// ---------------------------------------------------------------------------

export function createSkills({ config = {}, logger, listWorkspaces = () => [] } = {}) {
  const storeDir = resolve(expandHome(config.storeDir || '~/.dsh/skill-store'))
  const globalDir = resolve(expandHome(config.userSkillsDir || '~/.dsh/skills'))
  const legacyDisabledDir = resolve(expandHome(config.disabledSkillsDir || '~/.dsh/skills-disabled'))
  const managerDir = resolve(expandHome(config.managerDir || '~/.dsh/skill-manager'))
  const backupsDir = join(managerDir, 'backups')
  const trashDir = join(managerDir, 'trash')
  const mirrorDir = join(managerDir, 'mirror')
  // 常驻规则的目标文件：全局启用写 ~/.dsh/AGENTS.md，工作区启用写 <工作区>/AGENTS.md
  const agentsFile = resolve(expandHome(config.agentsFile || '~/.dsh/AGENTS.md'))

  const presetRoots = []
  function addPresetRoot(dir, label) {
    const abs = resolve(expandHome(dir))
    if (!abs || presetRoots.some((r) => r.dir === abs)) return
    if (!isDir(abs)) return
    presetRoots.push({ dir: abs, label: label || '内置技能' })
  }
  for (const item of Array.isArray(config.readonlySkillDirs) ? config.readonlySkillDirs : []) {
    addPresetRoot(typeof item === 'object' ? item.dir : item, typeof item === 'object' ? item.label : undefined)
  }
  if (process.resourcesPath) {
    const packagesDir = join(process.resourcesPath, 'app.asar', 'dsh', 'node_modules', '@deepseek-ai')
    try {
      for (const pkg of readdirSync(packagesDir)) addPresetRoot(join(packagesDir, pkg, 'skills'), '内置 · ' + pkg)
    } catch { /* 非桌面版或打包方式不同：忽略 */ }
  }

  function safeWorkspaces() {
    let items = []
    try { items = listWorkspaces() || [] } catch (error) {
      logger?.warn?.(`[skill-manager] 读取工作区失败: ${error.message}`)
      return []
    }
    const seen = new Set()
    const out = []
    for (const item of Array.isArray(items) ? items : []) {
      const abs = String(item && item.path ? item.path : '')
      if (!abs || seen.has(normPath(abs))) continue
      seen.add(normPath(abs))
      out.push({
        path: resolve(abs),
        title: String(item.title || item.name || abs.split(/[\\/]/).filter(Boolean).pop() || abs),
      })
    }
    return out
  }

  /** 启用位置：全局 + 每个工作区。panel/工具都用这里的 key。 */
  function enableRoots() {
    const all = [{ key: 'global', scope: 'global', label: '全局', dir: globalDir }]
    for (const ws of safeWorkspaces()) {
      all.push({
        key: 'ws-' + hash8(ws.path),
        scope: 'workspace',
        label: '工作区 · ' + ws.title,
        dir: join(ws.path, '.dsh', 'skills'),
        workspacePath: ws.path,
        workspaceTitle: ws.title,
      })
    }
    return all
  }

  function hash8(text) {
    let h = 0
    for (const ch of String(text)) h = (h * 31 + ch.codePointAt(0)) >>> 0
    return h.toString(16).padStart(8, '0')
  }

  // --- 常驻规则：技能真身的 ALWAYS.md → 启用位置的 AGENTS.md ---------------
  // 「启用」= 链接出现在该位置的技能目录里，同时把 ALWAYS.md 的正文写进该位置的
  // AGENTS.md（带 begin/end 标记，便于停用/作用域切换时精确删除，不动别的段落）。
  // 没有 ALWAYS.md 的技能完全不受影响（不会凭空建 AGENTS.md）。
  function alwaysTarget(root) {
    if (root.scope === 'global') return agentsFile
    return root.workspacePath ? join(root.workspacePath, 'AGENTS.md') : null
  }

  function readAlways(id) {
    const file = join(storeDir, id, ALWAYS_FILE)
    if (!isFile(file)) return null
    try {
      const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n').trim()
      return text || null
    } catch (error) {
      logger?.warn?.(`[skill-manager] 读取常驻规则 ${file} 失败: ${error.message}`)
      return null
    }
  }

  function tidyText(text) {
    return String(text)
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+$/gm, '')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/^\n+/, '')
      .replace(/\n*$/, '\n')
      .replace(/^\n+$/, '')
  }

  function stripAlways(text, id) {
    const begin = alwaysBegin(id)
    const end = alwaysEnd(id)
    let out = String(text)
    for (;;) {
      const s = out.indexOf(begin)
      if (s === -1) break
      const e = out.indexOf(end, s)
      out = e === -1 ? out.slice(0, s) : out.slice(0, s) + out.slice(e + end.length)
    }
    return out
  }

  /** enabled=true：写入/刷新该位置；false：删掉该技能的块（其它内容不动）。 */
  function syncAlwaysFor(root, id, enabled = true) {
    const target = alwaysTarget(root)
    if (!target) return { target: null, changed: false }
    const exists = isFile(target)
    let current = ''
    if (exists) {
      try { current = readFileSync(target, 'utf8') } catch (error) {
        logger?.warn?.(`[skill-manager] 读取 ${target} 失败: ${error.message}`)
        return { target, changed: false }
      }
    }
    const desired = enabled ? readAlways(id) : null
    const base = tidyText(stripAlways(current, id))
    let next = base
    if (desired) {
      const block = `${alwaysBegin(id)}\n${desired}\n${alwaysEnd(id)}`
      next = tidyText(base ? `${base}\n${block}\n` : `${block}\n`)
    }
    if (next === tidyText(current)) return { target, changed: false }
    if (!exists && !desired) return { target, changed: false }
    mkdirSync(dirname(target), { recursive: true })
    atomicWrite(target, next)
    logger?.info?.(`[skill-manager] 常驻规则已同步 ${id} → ${target}（${desired ? '写入' : '移除'}）`)
    return { target, changed: true }
  }

  /** 按当前启用状态，把该技能在所有位置的常驻块对齐。 */
  function syncAlwaysAll(id) {
    const out = []
    for (const root of enableRoots()) {
      const link = join(root.dir, id)
      const on = existsSync(link) && isLinkInto(link, join(storeDir, id))
      try { out.push(syncAlwaysFor(root, id, on)) } catch (error) {
        logger?.warn?.(`[skill-manager] 同步常驻规则 ${root.label}/${id} 失败: ${error.message}`)
      }
    }
    return out
  }

  function ensureDirs() {
    for (const dir of [storeDir, globalDir, managerDir, backupsDir, trashDir, mirrorDir]) {
      try { mkdirSync(dir, { recursive: true }) } catch (error) {
        logger?.warn?.(`[skill-manager] 无法创建目录 ${dir}: ${error.message}`)
      }
    }
  }

  // --- 自动收编 -----------------------------------------------------------
  // 以后无论谁往 ~/.dsh/skills 或工作区 .dsh/skills 里直接丢一个技能目录（安装/新增），
  // 下一次扫描就把它搬进 skill-store，并在原地补一个链接。config.autoAdopt === false 可关。
  let lastAdoptAt = 0

  function adoptForeign() {
    if (config.autoAdopt === false) return []
    ensureDirs()
    const adopted = []
    for (const root of enableRoots()) {
      let entries = []
      try { entries = readdirSync(root.dir, { withFileTypes: true }) } catch { continue }
      for (const entry of entries) {
        if (!ID_RE.test(entry.name)) continue
        const dir = join(root.dir, entry.name)
        if (!isDir(dir)) continue
        if (isLinkLike(dir, entry.name)) continue
        if (!isFile(join(dir, 'SKILL.md'))) continue
        const target = join(storeDir, entry.name)
        if (existsSync(target)) {
          logger?.warn?.(`[skill-manager] ${root.label}/${entry.name} 未自动收编：skill-store 里已有同名`)
          continue
        }
        try {
          moveDir(dir, target)
        } catch (error) {
          logger?.warn?.(`[skill-manager] 自动收编 ${root.label}/${entry.name} 失败: ${error.message}`)
          continue
        }
        mirrorSkill(entry.name)
        try {
          symlinkSync(target, dir, 'junction')
        } catch (error) {
          logger?.warn?.(`[skill-manager] 收编后补链接失败 ${root.label}/${entry.name}: ${error.message}`)
        }
        adopted.push({ id: entry.name, rootKey: root.key, label: root.label })
        logger?.info?.(`[skill-manager] 已自动收编 ${entry.name}（${root.label}）→ skill-store`)
      }
    }
    return adopted
  }

  // --- 读取 ---------------------------------------------------------------

  function walkFiles(dir, depth = 0, acc = []) {
    if (depth > MAX_DEPTH || acc.length >= MAX_FILES) return acc
    let entries = []
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return acc }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (acc.length >= MAX_FILES) break
      if (entry.name === 'node_modules' || entry.name === '.git') continue
      const abs = join(dir, entry.name)
      if (entry.isDirectory()) walkFiles(abs, depth + 1, acc)
      else if (entry.isFile()) {
        let size = 0
        try { size = statSync(abs).size } catch { /* ignore */ }
        acc.push({ path: relPosix(dir, abs), size })
      }
    }
    return acc
  }

  function relPosix(base, target) {
    return resolve(target).slice(resolve(base).length + 1).split(sep).join('/')
  }

  function readSkillDir(dir) {
    const file = join(dir, 'SKILL.md')
    if (!isFile(file)) return null
    let text = ''
    let stat = null
    try {
      stat = statSync(file)
      text = readFileSync(file, 'utf8')
    } catch (error) {
      logger?.warn?.(`[skill-manager] 读取 ${file} 失败: ${error.message}`)
      return null
    }
    const fm = parseFrontmatter(text)
    const files = walkFiles(dir)
    return {
      text,
      fm,
      name: String(fm.data.name || '').trim(),
      description: String(fm.data.description || '').trim(),
      size: files.reduce((sum, f) => sum + f.size, 0),
      fileCount: files.length,
      files,
      mtime: stat.mtimeMs,
      revision: `${Math.round(stat.mtimeMs)}:${stat.size}`,
    }
  }

  function issuesOf({ id, name, description, fm, size, linked }) {
    const issues = []
    if (!fm.present || !fm.closed) issues.push({ level: 'error', code: 'frontmatter_missing', message: 'SKILL.md 缺少完整 frontmatter' })
    if (!name) issues.push({ level: 'error', code: 'name_missing', message: 'frontmatter 缺少 name' })
    if (!description) issues.push({ level: 'error', code: 'description_missing', message: 'frontmatter 缺少 description（自动匹配的唯一依据）' })
    if (name && name !== id) issues.push({ level: 'warn', code: 'name_mismatch', message: `name「${name}」与目录名「${id}」不一致` })
    if (description && description.length > 800) issues.push({ level: 'warn', code: 'description_long', message: `description 有 ${description.length} 字，会每轮进上下文，建议精简` })
    if (size > 512 * 1024) issues.push({ level: 'warn', code: 'skill_large', message: `技能目录 ${Math.round(size / 1024)} KB，建议把大资料放进 references/` })
    if (linked) issues.push({ level: 'warn', code: 'linked', message: '这个目录是指向 skill-store 的链接（正常）' })
    return issues
  }

  /** 扫 store 里的真身。 */
  function scanStore() {
    const out = []
    let entries = []
    try { entries = readdirSync(storeDir, { withFileTypes: true }) } catch { return out }
    for (const entry of entries) {
      if (!ID_RE.test(entry.name)) continue
      const dir = join(storeDir, entry.name)
      if (!isDir(dir)) continue
      const data = readSkillDir(dir)
      if (!data) continue
      out.push({
        key: 'store:' + entry.name,
        kind: 'store',
        id: entry.name,
        dir,
        ...pickSkill(data, entry.name),
        linked: false,
        writable: true,
        issues: issuesOf({ id: entry.name, ...data }),
        valid: !issuesOf({ id: entry.name, ...data }).some((i) => i.level === 'error'),
        enabledIn: [],
      })
    }
    return out
  }

  function pickSkill(data, id) {
    return {
      name: data.name || id,
      description: data.description,
      size: data.size,
      fileCount: data.fileCount,
      mtime: data.mtime,
      revision: data.revision,
    }
  }

  /** 扫一个启用目录：链接归属 store，真实目录算「收进仓库前的旧副本」。 */
  function scanEnableRoot(root) {
    const links = []
    const foreign = []
    let entries = []
    try { entries = readdirSync(root.dir, { withFileTypes: true }) } catch { return { links, foreign, exists: false } }
    for (const entry of entries) {
      if (!ID_RE.test(entry.name)) continue
      const p = join(root.dir, entry.name)
      const target = join(storeDir, entry.name)
      if (isLinkInto(p, target)) { links.push(entry.name); continue }
      if (!isDir(p)) continue
      if (isLinkLike(p, entry.name)) { foreign.push({ id: entry.name, dir: p, brokenLink: true }); continue }
      foreign.push({ id: entry.name, dir: p, brokenLink: false })
    }
    return { links, foreign, exists: true }
  }

  function buildAll() {
    ensureDirs()
    if (Date.now() - lastAdoptAt > 1000) {
      lastAdoptAt = Date.now()
      adoptForeign()
    }
    const store = scanStore()
    const byId = new Map(store.map((s) => [s.id, s]))
    const roots = enableRoots()
    const foreign = []
    for (const root of roots) {
      const { links, foreign: f } = scanEnableRoot(root)
      for (const id of links) {
        const hit = byId.get(id)
        if (hit) hit.enabledIn.push({ key: root.key, label: root.label, scope: root.scope, workspacePath: root.workspacePath || '' })
        else foreign.push({ id, dir: join(root.dir, id), brokenLink: true, root, storeMissing: true })
      }
      for (const item of f) {
        if (item.brokenLink) {
          foreign.push({ ...item, root, brokenLink: true })
          continue
        }
        if (byId.has(item.id)) {
          // 同名真实目录 + store 真身同时存在：列出来让用户决定，不当链接处理
          foreign.push({ ...item, root, duplicate: true })
          continue
        }
        foreign.push({ ...item, root })
      }
    }

    const all = [...store]
    for (const item of foreign) {
      const data = readSkillDir(item.dir)
      if (!data) continue
      const entry = {
        key: (item.root ? item.root.key : 'global') + ':' + item.id,
        kind: 'foreign',
        id: item.id,
        dir: item.dir,
        ...pickSkill(data, item.id),
        linked: !!item.brokenLink,
        writable: false,
        foreign: true,
        brokenLink: !!item.brokenLink,
        storeMissing: !!item.storeMissing,
        duplicate: !!item.duplicate,
        rootKey: item.root ? item.root.key : 'global',
        scope: item.root ? item.root.scope : 'global',
        scopeLabel: item.root ? item.root.label : '全局',
        workspacePath: item.root ? item.root.workspacePath || '' : '',
        issues: [
          { level: 'warn', code: 'not_in_store', message: item.brokenLink ? '链接指向的真身在 skill-store 里不见了（可能是被跟随链接的工具删了）' : '这个技能还没收进 skill-store（旧式真实目录）' },
          ...issuesOf({ id: item.id, ...data }),
        ],
        valid: !!data.name && !!data.description,
        enabledIn: item.root ? [{ key: item.root.key, label: item.root.label, scope: item.root.scope }] : [],
      }
      all.push(entry)
    }

    // 旧停用区：只列，不参与启用
    let legacy = []
    try { legacy = readdirSync(legacyDisabledDir, { withFileTypes: true }) } catch { legacy = [] }
    for (const entry of legacy) {
      if (!ID_RE.test(entry.name)) continue
      const dir = join(legacyDisabledDir, entry.name)
      if (!isDir(dir) || isLinkLike(dir, entry.name)) continue
      const data = readSkillDir(dir)
      if (!data) continue
      all.push({
        key: 'disabled:' + entry.name,
        kind: 'foreign',
        id: entry.name,
        dir,
        ...pickSkill(data, entry.name),
        linked: false,
        writable: false,
        foreign: true,
        legacyDisabled: true,
        scope: 'disabled',
        scopeLabel: '旧停用区',
        issues: [{ level: 'warn', code: 'legacy_disabled', message: '在旧停用区里，可以「收进仓库」后选择启用位置' }],
        valid: !!data.name && !!data.description,
        enabledIn: [],
      })
    }

    // 内置
    for (const preset of presetRoots) {
      let entries = []
      try { entries = readdirSync(preset.dir, { withFileTypes: true }) } catch { entries = [] }
      for (const entry of entries) {
        if (!ID_RE.test(entry.name)) continue
        const dir = join(preset.dir, entry.name)
        if (!isDir(dir)) continue
        const data = readSkillDir(dir)
        if (!data) continue
        all.push({
          key: 'preset-' + hash8(preset.dir) + ':' + entry.name,
          kind: 'preset',
          id: entry.name,
          dir,
          ...pickSkill(data, entry.name),
          linked: false,
          writable: false,
          foreign: false,
          scope: 'preset',
          scopeLabel: preset.label,
          issues: issuesOf({ id: entry.name, ...data }),
          valid: !!data.name && !!data.description,
          enabledIn: [{ key: 'preset', label: preset.label, scope: 'preset' }],
        })
      }
    }

    return { all, store, roots }
  }

  function list({ q = '', status = 'all', scope = 'all' } = {}) {
    let skills = buildAll().all
    if (status === 'enabled') skills = skills.filter((s) => s.enabledIn.length > 0)
    else if (status === 'disabled') skills = skills.filter((s) => s.enabledIn.length === 0)
    else if (status === 'issues') skills = skills.filter((s) => !s.valid)
    else if (status === 'foreign') skills = skills.filter((s) => s.foreign)
    else if (status === 'store') skills = skills.filter((s) => s.kind === 'store')
    if (scope && scope !== 'all') skills = skills.filter((s) => s.scope === scope || s.enabledIn.some((e) => e.scope === scope))
    const needle = String(q || '').trim().toLowerCase()
    if (needle) {
      skills = skills.filter((s) =>
        s.name.toLowerCase().includes(needle) ||
        s.id.toLowerCase().includes(needle) ||
        s.description.toLowerCase().includes(needle) ||
        s.scopeLabel.toLowerCase().includes(needle))
    }
    const order = { store: 0, foreign: 1, preset: 2 }
    skills.sort((a, b) => (order[a.kind] ?? 3) - (order[b.kind] ?? 3) || a.name.localeCompare(b.name, 'zh-Hans-CN'))
    return skills
  }

  function find(key) {
    const text = String(key || '')
    if (!text) throw new SkillError('缺技能 key 或 id', { code: 'key_missing' })
    const { all } = buildAll()
    const hit = all.find((s) => s.key === text)
    if (hit) return hit
    // 只给 id：store 优先，其次任意
    const byId = all.filter((s) => s.id === text)
    if (byId.length) return byId[0]
    throw new SkillError(`没有找到技能「${text}」`, { status: 404, code: 'not_found' })
  }

  function detail(key) {
    const entry = find(key)
    const data = readSkillDir(entry.dir)
    if (!data) throw new SkillError('读取技能失败', { status: 500, code: 'read_failed' })
    return { ...entry, ...pickSkill(data, entry.id), content: data.text, body: data.fm.body, frontmatter: data.fm.data, files: data.files }
  }

  function safeChild(baseDir, relPath) {
    const rel = String(relPath || '').replace(/\\/g, '/')
    if (!rel || rel.includes('\0')) throw new SkillError('缺文件路径', { code: 'path_invalid' })
    const target = resolve(baseDir, rel)
    const base = resolve(baseDir)
    if (target !== base && !target.startsWith(base + sep)) throw new SkillError('路径越界', { code: 'path_invalid' })
    return target
  }

  function readFile(key, relPath) {
    const entry = find(key)
    const target = safeChild(entry.dir, relPath)
    if (!isFile(target)) throw new SkillError('文件不存在', { status: 404, code: 'file_not_found' })
    const size = statSync(target).size
    if (size > 256 * 1024) throw new SkillError('文件太大，只预览 256 KB 以内的文本', { status: 413, code: 'file_too_large' })
    const buf = readFileSync(target)
    if (buf.includes(0)) throw new SkillError('这是二进制文件，不预览', { status: 415, code: 'binary' })
    return { path: relPosix(entry.dir, target), size, content: buf.toString('utf8') }
  }

  // --- 写入 / 镜像 / 回收站 -----------------------------------------------

  function mirrorSkill(id) {
    const src = join(storeDir, id)
    const dest = join(mirrorDir, id)
    try {
      rmSync(dest, { recursive: true, force: true })
      cpSync(src, dest, { recursive: true, filter: (p) => !p.includes(`${sep}node_modules${sep}`) })
    } catch (error) {
      logger?.warn?.(`[skill-manager] 镜像 ${id} 失败: ${error.message}`)
    }
  }

  function backup(entry) {
    ensureDirs()
    const dest = join(backupsDir, entry.id, stamp())
    mkdirSync(dest, { recursive: true })
    cpSync(entry.dir, dest, { recursive: true, filter: (p) => !p.includes(`${sep}node_modules${sep}`) })
    try {
      const items = readdirSync(join(backupsDir, entry.id)).sort()
      while (items.length > MAX_BACKUPS) rmSync(join(backupsDir, entry.id, items.shift()), { recursive: true, force: true })
    } catch { /* ignore */ }
    return dest
  }

  function atomicWrite(file, content) {
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
    writeFileSync(tmp, content, 'utf8')
    try { renameSync(tmp, file) } catch (error) {
      try { unlinkSync(tmp) } catch { /* ignore */ }
      throw new SkillError(`写入失败：${error.message}`, { status: 500, code: 'write_failed' })
    }
  }

  function assertStore(entry) {
    if (entry.kind !== 'store') {
      throw new SkillError('这个技能还没收进 skill-store，先点「收进仓库」再编辑', { status: 403, code: 'not_in_store' })
    }
  }

  function buildSkillText({ name, description, body }) {
    const bodyText = String(body || '').trim() || `# ${name}\n\n## 什么时候用\n\n（写清楚触发场景。）\n\n## 怎么做\n\n1. 第一步\n\n## 验收\n\n（怎么算做完。）`
    return `---\nname: ${yamlScalar(name)}\ndescription: ${yamlScalar(description)}\n---\n\n${bodyText}\n`
  }

  function create({ name, description, body, dir, enableIn = ['global'] } = {}) {
    ensureDirs()
    const id = String(dir || name || '').trim()
    if (!ID_RE.test(id)) throw new SkillError('技能名不能为空，且不能包含路径分隔符或 Windows 保留字符（最长 64 字）', { code: 'id_invalid' })
    const nameText = String(name || id).trim()
    const descText = String(description || '').trim()
    if (!descText) throw new SkillError('description 必填：写清「什么情况下该用这个技能」', { code: 'description_missing' })
    const target = join(storeDir, id)
    if (existsSync(target)) throw new SkillError(`「${id}」已经在 skill-store 里`, { status: 409, code: 'exists' })
    const text = buildSkillText({ name: nameText, description: descText, body })
    normalizeContent(text, id)
    mkdirSync(target, { recursive: true })
    writeFileSync(join(target, 'SKILL.md'), text, 'utf8')
    mirrorSkill(id)
    const wanted = Array.isArray(enableIn) ? enableIn : [enableIn]
    for (const rootKey of wanted) {
      try { setEnabled('store:' + id, rootKey, true) } catch (error) {
        logger?.warn?.(`[skill-manager] 建链接 ${rootKey}:${id} 失败: ${error.message}`)
      }
    }
    return detail('store:' + id)
  }

  function update(key, content, expectedRevision) {
    const entry = find(key)
    assertStore(entry)
    normalizeContent(content, entry.id)
    const storeData = readSkillDir(join(storeDir, entry.id))
    if (expectedRevision && storeData && expectedRevision !== storeData.revision) {
      throw new SkillError('磁盘上的文件已被别处改动，先刷新再保存', { status: 409, code: 'stale', detail: { revision: storeData.revision } })
    }
    backup(entry)
    atomicWrite(join(storeDir, entry.id, 'SKILL.md'), String(content))
    mirrorSkill(entry.id)
    syncAlwaysAll(entry.id)
    return detail('store:' + entry.id)
  }

  /** 启用/停用某个位置：建或删 junction。 */
  function setEnabled(key, rootKey, enabled = true) {
    const entry = find(key)
    assertStore(entry)
    const root = enableRoots().find((r) => r.key === rootKey)
    if (!root) throw new SkillError(`没有这个启用位置：${rootKey}`, { status: 404, code: 'root_not_found' })
    const link = join(root.dir, entry.id)
    const target = join(storeDir, entry.id)
    if (enabled) {
      if (existsSync(link)) {
        if (isLinkInto(link, target)) {
          // 已经启用：仍刷一遍常驻规则（ALWAYS.md 可能刚改过）
          try { syncAlwaysFor(root, entry.id, true) } catch (error) {
            logger?.warn?.(`[skill-manager] 同步常驻规则（${root.label}/${entry.id}）失败: ${error.message}`)
          }
          return detail('store:' + entry.id)
        }
        throw new SkillError(`${root.label}里已有同名目录「${entry.id}」（不是指向仓库的链接），先处理它`, { status: 409, code: 'conflict' })
      }
      mkdirSync(root.dir, { recursive: true })
      symlinkSync(target, link, 'junction')
    } else {
      if (!existsSync(link)) {
        try { syncAlwaysFor(root, entry.id, false) } catch (error) {
          logger?.warn?.(`[skill-manager] 清理常驻规则（${root.label}/${entry.id}）失败: ${error.message}`)
        }
        return detail('store:' + entry.id)
      }
      if (!isLinkInto(link, target)) throw new SkillError(`${root.label}里的「${entry.id}」是真实目录，不是链接；为安全起见不删它`, { status: 409, code: 'not_a_link' })
      removeLinkAt(link, entry.id)
    }
    try { syncAlwaysFor(root, entry.id, enabled) } catch (error) {
      logger?.warn?.(`[skill-manager] 同步常驻规则（${root.label}/${entry.id}）失败: ${error.message}`)
    }
    return detail('store:' + entry.id)
  }

  /** 把旧式真实目录收进 skill-store，并在原位置补一个链接。 */
  function migrate(key) {
    const entry = find(key)
    if (entry.kind === 'store') return { skill: detail(entry.key), moved: false }
    if (entry.kind === 'preset') throw new SkillError('内置技能是只读的，不能收进仓库（可以复制一份）', { status: 403, code: 'readonly' })
    if (entry.brokenLink) throw new SkillError('这个链接指向的真身已经不见了，无法收进仓库', { status: 409, code: 'broken_link' })
    const target = join(storeDir, entry.id)
    if (existsSync(target)) throw new SkillError(`skill-store 里已经有「${entry.id}」，先手动合并`, { status: 409, code: 'exists' })
    ensureDirs()
    moveDir(entry.dir, target)
    mirrorSkill(entry.id)
    // 在原位置补链接（原位置是真实目录，已被搬走）
    const root = enableRoots().find((r) => r.key === (entry.rootKey || 'global'))
    if (root) {
      mkdirSync(root.dir, { recursive: true })
      try { symlinkSync(target, join(root.dir, entry.id), 'junction') } catch (error) {
        logger?.warn?.(`[skill-manager] 迁移后补链接失败: ${error.message}`)
      }
    }
    syncAlwaysAll(entry.id)
    return { skill: detail('store:' + entry.id), moved: true }
  }

  function remove(key) {
    const entry = find(key)
    if (entry.kind === 'preset') throw new SkillError('内置技能不能删', { status: 403, code: 'readonly' })
    ensureDirs()
    const trashTarget = join(trashDir, `${entry.id}.${stamp()}`)
    if (entry.kind === 'store') {
      backup(entry)
      // 先清链接，再搬真身：万一中途失败也不会留下悬空链接
      for (const root of enableRoots()) {
        const link = join(root.dir, entry.id)
        if (existsSync(link) && isLinkInto(link, join(storeDir, entry.id))) {
          try { removeLinkAt(link, entry.id) } catch { /* 继续 */ }
        }
      }
      for (const root of enableRoots()) {
        try { syncAlwaysFor(root, entry.id, false) } catch (error) {
          logger?.warn?.(`[skill-manager] 清理常驻规则 ${root.label}/${entry.id} 失败: ${error.message}`)
        }
      }
      moveDir(join(storeDir, entry.id), trashTarget)
      try { rmSync(join(mirrorDir, entry.id), { recursive: true, force: true }) } catch { /* ignore */ }
    } else {
      moveDir(entry.dir, trashTarget)
    }
    return { key: entry.key, id: entry.id, trashedTo: trashTarget }
  }

  function fork(key, { dir, name, enableIn = ['global'] } = {}) {
    const entry = detail(key)
    const baseId = String(dir || '').trim() || entry.id + '-copy'
    let targetId = baseId
    for (let i = 2; existsSync(join(storeDir, targetId)); i++) targetId = `${baseId}-${i}`
    if (!ID_RE.test(targetId)) throw new SkillError('目标技能名不合法', { code: 'id_invalid' })
    const target = join(storeDir, targetId)
    cpSync(entry.dir, target, { recursive: true, filter: (p) => !p.includes(`${sep}node_modules${sep}`) })
    const file = join(target, 'SKILL.md')
    const text = readFileSync(file, 'utf8')
    writeFileSync(file, text.replace(/^name\s*:.*$/m, `name: ${yamlScalar(String(name || targetId).trim())}`), 'utf8')
    mirrorSkill(targetId)
    const wanted = Array.isArray(enableIn) ? enableIn : [enableIn]
    for (const rootKey of wanted) {
      try { setEnabled('store:' + targetId, rootKey, true) } catch (error) { logger?.warn?.(`[skill-manager] 复制后建链接失败: ${error.message}`) }
    }
    return detail('store:' + targetId)
  }

  /**
   * 完整性检查：真身、镜像、链接是否一致；repair=true 时用镜像补真身、删悬空链接。
   * 主要防「会跟随链接的清理工具」把真身删了。
   */
  function verify({ repair = false } = {}) {
    ensureDirs()
    const issues = []
    const repaired = []
    const storeIds = new Set()
    let storeEntries = []
    try { storeEntries = readdirSync(storeDir, { withFileTypes: true }) } catch { storeEntries = [] }
    for (const entry of storeEntries) {
      if (!entry.isDirectory() || !ID_RE.test(entry.name)) continue
      storeIds.add(entry.name)
      const skillFile = join(storeDir, entry.name, 'SKILL.md')
      const mirror = join(mirrorDir, entry.name)
      if (!isFile(skillFile)) {
        issues.push({ severity: 'error', id: entry.name, message: '真身缺少 SKILL.md' })
        if (repair && isFile(join(mirror, 'SKILL.md'))) {
          cpSync(mirror, join(storeDir, entry.name), { recursive: true })
          repaired.push(`${entry.name}：已从镜像恢复`)
        }
      } else if (!isFile(join(mirror, 'SKILL.md'))) {
        issues.push({ severity: 'warn', id: entry.name, message: '镜像缺失（下次保存或迁移会补）' })
        if (repair) { mirrorSkill(entry.name); repaired.push(`${entry.name}：已补镜像`) }
      }
    }
    // 悬空链接：链接还在、真身没了
    for (const root of enableRoots()) {
      let entries = []
      try { entries = readdirSync(root.dir, { withFileTypes: true }) } catch { entries = [] }
      for (const entry of entries) {
        if (!ID_RE.test(entry.name)) continue
        const p = join(root.dir, entry.name)
        if (!isDir(p)) {
          // readdir 里还在、但跟进去 stat 失败：Windows 上断链的 junction 就是这样
          issues.push({ severity: 'error', id: entry.name, message: `${root.label}里有断链（真身不见了）` })
          if (repair) {
            const target = join(storeDir, entry.name)
            if (isFile(join(mirrorDir, entry.name, 'SKILL.md'))) {
              cpSync(join(mirrorDir, entry.name), target, { recursive: true })
              storeIds.add(entry.name)
              repaired.push(`${entry.name}：已从镜像重建真身`)
            } else {
              try { rmdirSync(p); repaired.push(`${entry.name}：已删除断链（没有镜像可恢复）`) } catch { /* ignore */ }
            }
          }
          continue
        }
        if (!isLinkLike(p, entry.name)) continue
        const target = join(storeDir, entry.name)
        if (!isLinkInto(p, target)) continue
        if (!storeIds.has(entry.name)) {
          issues.push({ severity: 'error', id: entry.name, message: `${root.label}里有悬空链接（真身不见了）` })
          if (repair && isFile(join(mirrorDir, entry.name, 'SKILL.md'))) {
            cpSync(join(mirrorDir, entry.name), target, { recursive: true })
            storeIds.add(entry.name)
            repaired.push(`${entry.name}：已从镜像重建真身`)
          } else if (repair) {
            removeLinkAt(p, entry.name)
            repaired.push(`${entry.name}：已删除悬空链接（没有镜像可恢复）`)
          }
        }
      }
    }
    // 常驻规则：按启用状态对齐各位置的 AGENTS.md（repair 时顺带补/清）
    let alwaysSynced = 0
    if (repair) {
      for (const root of enableRoots()) {
        for (const id of storeIds) {
          const link = join(root.dir, id)
          const on = existsSync(link) && isLinkInto(link, join(storeDir, id))
          try {
            if (syncAlwaysFor(root, id, on).changed) alwaysSynced++
          } catch (error) {
            issues.push({ severity: 'warn', id, message: `常驻规则同步失败：${error.message}` })
          }
        }
      }
      if (alwaysSynced) repaired.push(`常驻规则：已同步 ${alwaysSynced} 处`)
    }
    return { ok: issues.length === 0, issues, repaired, storeCount: storeIds.size }
  }

  function meta() {
    const { all, roots } = buildAll()
    const store = all.filter((s) => s.kind === 'store')
    const foreign = all.filter((s) => s.kind === 'foreign')
    const preset = all.filter((s) => s.kind === 'preset')
    return {
      store: { dir: storeDir, mirrorDir, skillCount: store.length },
      roots: [
        ...roots.map((r) => ({
          key: r.key,
          scope: r.scope,
          label: r.label,
          dir: r.dir,
          writable: true,
          exists: isDir(r.dir),
          workspacePath: r.workspacePath || '',
          workspaceTitle: r.workspaceTitle || '',
          skillCount: store.filter((s) => s.enabledIn.some((e) => e.key === r.key)).length,
        })),
        { key: 'store', scope: 'store', label: '仓库（真身）', dir: storeDir, writable: true, exists: isDir(storeDir), skillCount: store.length },
        ...presetRoots.map((p) => ({ key: 'preset-' + hash8(p.dir), scope: 'preset', label: p.label, dir: p.dir, writable: false, exists: true, skillCount: preset.filter((s) => s.scopeLabel === p.label).length })),
      ],
      counts: {
        total: all.length,
        store: store.length,
        foreign: foreign.length,
        preset: preset.length,
        enabled: store.filter((s) => s.enabledIn.length > 0).length,
        disabled: store.filter((s) => s.enabledIn.length === 0).length,
        issues: all.filter((s) => !s.valid).length,
      },
      workspaces: safeWorkspaces().map((ws) => ({
        path: ws.path,
        title: ws.title,
        skillsDir: join(ws.path, '.dsh', 'skills'),
        exists: isDir(join(ws.path, '.dsh', 'skills')),
      })),
    }
  }

  return {
    dirs: { storeDir, globalDir, legacyDisabledDir, managerDir, backupsDir, trashDir, mirrorDir },
    list, detail, readFile, create, update, setEnabled, migrate, remove, fork, verify, meta, find, enableRoots, adoptForeign,
  }
}
