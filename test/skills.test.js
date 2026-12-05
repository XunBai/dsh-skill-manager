// dsh-skill-manager · 文件系统层自测（node --test 直接跑）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync, realpathSync, rmdirSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { createSkills, SkillError, parseFrontmatter } from '../src/skills.js'

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'sm-test-'))
  const workspaceA = join(root, 'ws-a')
  const workspaceB = join(root, 'ws-b')
  mkdirSync(workspaceA, { recursive: true })
  mkdirSync(workspaceB, { recursive: true })
  const config = {
    storeDir: join(root, 'store'),
    userSkillsDir: join(root, 'skills'),
    disabledSkillsDir: join(root, 'skills-disabled'),
    managerDir: join(root, 'manager'),
    agentsFile: join(root, 'AGENTS.md'),
    readonlySkillDirs: [join(root, 'builtin')],
    autoAdopt: false,
  }
  const builtin = join(root, 'builtin', 'builtin-one')
  mkdirSync(builtin, { recursive: true })
  writeFileSync(join(builtin, 'SKILL.md'), '---\nname: builtin-one\ndescription: "内置技能，只读"\n---\n\n# 内置\n')
  const workspaces = [
    { path: workspaceA, title: '工作区 A' },
    { path: workspaceB, title: '工作区 B' },
  ]
  return { root, config, workspaceA, workspaceB, skills: createSkills({ config, listWorkspaces: () => workspaces }) }
}

const isLink = (p) => {
  try {
    const rp = realpathSync.native(p).toLowerCase()
    const expected = join(realpathSync.native(dirname(p)), basename(p)).toLowerCase()
    return rp !== expected
  } catch { return false }
}

test('parseFrontmatter：引号、冒号、中文、块标量', () => {
  const fm = parseFrontmatter('---\nname: demo\ndescription: "包含: 冒号 与 \\"引号\\""\nmetadata:\n  provider: x\nuser-invocable: true\n---\n\n# 正文\n')
  assert.equal(fm.present, true)
  assert.equal(fm.data.description, '包含: 冒号 与 "引号"')
  assert.equal(fm.data['user-invocable'], 'true')
  assert.match(fm.body, /# 正文/)
  assert.equal(parseFrontmatter('plain text').present, false)
})

test('创建：真身进 store，全局位置是链接（不是复制）', () => {
  const { root, skills } = sandbox()
  const created = skills.create({ name: 'demo', description: '演示' })
  assert.equal(created.key, 'store:demo')
  assert.equal(created.kind, 'store')
  assert.equal(existsSync(join(root, 'store', 'demo', 'SKILL.md')), true)
  const link = join(root, 'skills', 'demo')
  assert.equal(existsSync(link), true)
  assert.equal(isLink(link), true, '全局位置应是指向真身的链接')
  // 通过链接读到的就是真身内容
  assert.equal(readFileSync(join(link, 'SKILL.md'), 'utf8'), created.content)
  assert.deepEqual(created.enabledIn.map((e) => e.key), ['global'])
})

test('多位置启用：可同时挂到全局和多个工作区，停用只删链接', () => {
  const { root, workspaceA, workspaceB, skills } = sandbox()
  const created = skills.create({ name: 'multi', description: '演示', enableIn: ['global'] })
  skills.setEnabled(created.key, 'ws-' + hashOf(workspaceA), true)
  skills.setEnabled(created.key, 'ws-' + hashOf(workspaceB), true)
  let detail = skills.detail(created.key)
  assert.equal(detail.enabledIn.length, 3)
  assert.equal(isLink(join(workspaceA, '.dsh/skills/multi')), true)

  detail = skills.setEnabled(created.key, 'ws-' + hashOf(workspaceA), false)
  assert.equal(detail.enabledIn.length, 2)
  assert.equal(existsSync(join(workspaceA, '.dsh/skills/multi')), false)
  // 真身和内容都还在
  assert.equal(existsSync(join(root, 'store', 'multi', 'SKILL.md')), true)

  // 停用全部 = 从技能目录消失，但仓库还在
  skills.setEnabled(created.key, 'global', false)
  skills.setEnabled(created.key, 'ws-' + hashOf(workspaceB), false)
  assert.equal(skills.detail(created.key).enabledIn.length, 0)
  assert.equal(skills.list({ status: 'disabled' }).some((s) => s.id === 'multi'), true)
})

function hashOf(path) {
  // 与 skills.js 里同一套算法（FNV-ish）
  let h = 0
  for (const ch of String(path)) h = (h * 31 + ch.codePointAt(0)) >>> 0
  return h.toString(16).padStart(8, '0')
}

test('更新：直接写 store，所有链接同步；revision 过期报 stale', () => {
  const { root, skills } = sandbox()
  const created = skills.create({ name: 'edit', description: '演示' })
  const next = created.content.replace('演示', '演示改')
  const updated = skills.update(created.key, next, created.revision)
  assert.match(updated.content, /演示改/)
  assert.equal(readFileSync(join(root, 'skills', 'edit', 'SKILL.md'), 'utf8'), updated.content)
  assert.throws(() => skills.update(created.key, next, created.revision), (e) => e.code === 'stale')
  assert.equal(existsSync(join(skills.dirs.backupsDir, 'edit')), true)
})

test('收进仓库：旧式真实目录 → store + 原位置变链接', () => {
  const { root, skills } = sandbox()
  const legacy = join(root, 'skills', 'legacy-one')
  mkdirSync(legacy, { recursive: true })
  writeFileSync(join(legacy, 'SKILL.md'), '---\nname: legacy-one\ndescription: "旧副本"\n---\n\n# 旧\n')
  const listed = skills.list({ status: 'foreign' })
  assert.equal(listed.length, 1)
  assert.equal(listed[0].key, 'global:legacy-one')
  assert.equal(listed[0].writable, false)

  const result = skills.migrate('global:legacy-one')
  assert.equal(result.moved, true)
  assert.equal(existsSync(join(root, 'store', 'legacy-one', 'SKILL.md')), true)
  assert.equal(isLink(join(root, 'skills', 'legacy-one')), true)
  assert.match(result.skill.content, /旧副本/)
})

test('删除：真身进回收站，所有链接清掉，回收站可恢复', () => {
  const { root, workspaceA, skills } = sandbox()
  const created = skills.create({ name: 'doomed', description: '演示' })
  skills.setEnabled(created.key, 'ws-' + hashOf(workspaceA), true)
  const result = skills.remove(created.key)
  assert.equal(existsSync(join(root, 'store', 'doomed')), false)
  assert.equal(existsSync(join(root, 'skills', 'doomed')), false)
  assert.equal(existsSync(join(workspaceA, '.dsh/skills/doomed')), false)
  assert.equal(existsSync(join(result.trashedTo, 'SKILL.md')), true)
})

test('verify：真身被删时能从镜像恢复，悬空链接可清理', () => {
  const { root, skills } = sandbox()
  const created = skills.create({ name: 'resilient', description: '演示' })
  // 模拟「跟随链接的工具」把真身删了
  rmSync(join(root, 'store', 'resilient'), { recursive: true, force: true })
  const check = skills.verify({ repair: false })
  assert.equal(check.ok, false)
  const repaired = skills.verify({ repair: true })
  assert.equal(existsSync(join(root, 'store', 'resilient', 'SKILL.md')), true)
  assert.match(repaired.repaired.join('\n'), /resilient/)
  assert.equal(skills.detail(created.key).id, 'resilient')
})

test('内置只读：不能启用/改/删；复制到仓库可选位置', () => {
  const { skills, workspaceA } = sandbox()
  const preset = skills.list({ scope: 'preset' })[0]
  assert.equal(preset.writable, false)
  assert.throws(() => skills.update(preset.key, '---\nname: x\ndescription: y\n---\n'), (e) => e.code === 'not_in_store')
  assert.throws(() => skills.remove(preset.key), (e) => e.code === 'readonly')
  const copy = skills.fork(preset.key, { enableIn: ['global', 'ws-' + hashOf(workspaceA)] })
  assert.equal(copy.id, 'builtin-one-copy')
  assert.match(copy.content, /name: "builtin-one-copy"/)
  assert.equal(copy.enabledIn.length, 2)
})

test('新建：description 必填、非法名拒绝、重名拒绝', () => {
  const { skills } = sandbox()
  assert.throws(() => skills.create({ name: 'nod' }), /description/)
  assert.throws(() => skills.create({ name: '../evil', description: 'x' }), (e) => e.code === 'id_invalid')
  skills.create({ name: 'taken', description: 'x' })
  assert.throws(() => skills.create({ name: 'taken', description: 'y' }), (e) => e.code === 'exists')
})

test('安全：停用时遇到真实目录拒绝删；路径穿越拒绝', () => {
  const { root, skills } = sandbox()
  const created = skills.create({ name: 'safe', description: 'x' })
  // 把链接换成真实目录，模拟外部改动
  const link = join(root, 'skills', 'safe')
  rmdirSync(link)
  mkdirSync(link, { recursive: true })
  writeFileSync(join(link, 'SKILL.md'), '---\nname: safe\ndescription: "外部目录"\n---\n')
  assert.throws(() => skills.setEnabled(created.key, 'global', false), (e) => e.code === 'not_a_link')

  mkdirSync(join(root, 'store', 'safe', 'references'), { recursive: true })
  writeFileSync(join(root, 'store', 'safe', 'references', 'a.md'), '# A')
  assert.throws(() => skills.readFile(created.key, '../../etc/passwd'), (e) => e.code === 'path_invalid')
})

test('workspaces 元信息与计数', () => {
  const { workspaceA, skills } = sandbox()
  const created = skills.create({ name: 'meta-one', description: 'x', enableIn: ['global', 'ws-' + hashOf(workspaceA)] })
  const meta = skills.meta()
  assert.equal(meta.counts.store, 1)
  assert.equal(meta.counts.preset, 1)
  assert.equal(meta.workspaces.length, 2)
  assert.equal(meta.roots.find((r) => r.key === 'global').skillCount, 1)
  assert.equal(meta.roots.find((r) => r.key === 'ws-' + hashOf(workspaceA)).skillCount, 1)
  assert.equal(created.enabledIn.length, 2)
})

test('自动收编：直接丢进全局/工作区的真实目录，会被搬进 store 并补链接', () => {
  const root = mkdtempSync(join(tmpdir(), 'sm-adopt-'))
  const workspaceA = join(root, 'ws-a')
  mkdirSync(workspaceA, { recursive: true })
  const skills = createSkills({
    config: {
      storeDir: join(root, 'store'),
      userSkillsDir: join(root, 'skills'),
      disabledSkillsDir: join(root, 'skills-disabled'),
      managerDir: join(root, 'manager'),
      autoAdopt: true,
    },
    listWorkspaces: () => [{ path: workspaceA, title: '工作区 A' }],
  })
  // 模拟「安装」：直接丢真实目录进去
  for (const [base, id, desc] of [[join(root, 'skills'), 'dropped-global', '丢进全局的'], [join(workspaceA, '.dsh', 'skills'), 'dropped-ws', '丢进工作区的']]) {
    const dir = join(base, id)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${id}\ndescription: "${desc}"\n---\n`)
  }
  const adopted = skills.adoptForeign()
  assert.equal(adopted.length, 2)
  for (const id of ['dropped-global', 'dropped-ws']) {
    assert.equal(existsSync(join(root, 'store', id, 'SKILL.md')), true, `${id} 应进入 store`)
  }
  const store = skills.list()
  assert.equal(store.filter((s) => s.kind === 'store').length, 2)
  assert.equal(store.find((s) => s.id === 'dropped-global').enabledIn[0].key, 'global')
  assert.match(store.find((s) => s.id === 'dropped-ws').enabledIn[0].label, /工作区 A/)
  // 再次收编不应重复
  assert.equal(skills.adoptForeign().length, 0)
})

test('常驻规则：启用写进对应位置的 AGENTS.md，停用删掉，别的内容不动', () => {
  const { root, workspaceA, skills } = sandbox()
  const created = skills.create({ name: 'always-one', description: '常驻演示', enableIn: ['global'] })
  writeFileSync(join(root, 'store', 'always-one', 'ALWAYS.md'), '## 常驻规则 A\n\n- 第一条\n- 第二条\n')
  // 真身里的 ALWAYS.md 是后加的：再次启用应刷新
  skills.setEnabled(created.key, 'global', true)
  const globalFile = join(root, 'AGENTS.md')
  const text = readFileSync(globalFile, 'utf8')
  assert.match(text, /dsh-skill-manager:begin always-one/)
  assert.match(text, /## 常驻规则 A/)
  assert.match(text, /dsh-skill-manager:end always-one/)

  // 工作区启用 → 写工作区自己的 AGENTS.md，且保留原有内容
  const wsFile = join(workspaceA, 'AGENTS.md')
  writeFileSync(wsFile, '# 这个工作区自己的规矩\n\n- 原有内容\n')
  skills.setEnabled(created.key, 'ws-' + hashOf(workspaceA), true)
  const wsText = readFileSync(wsFile, 'utf8')
  assert.match(wsText, /# 这个工作区自己的规矩/)
  assert.match(wsText, /dsh-skill-manager:begin always-one/)

  // 停用工作区 → 块没了，原有内容还在
  skills.setEnabled(created.key, 'ws-' + hashOf(workspaceA), false)
  const wsAfter = readFileSync(wsFile, 'utf8')
  assert.doesNotMatch(wsAfter, /dsh-skill-manager:begin always-one/)
  assert.match(wsAfter, /# 这个工作区自己的规矩/)

  // 停用全局 → 全局文件也恢复干净
  skills.setEnabled(created.key, 'global', false)
  assert.doesNotMatch(readFileSync(globalFile, 'utf8'), /always-one/)
})

test('常驻规则：没有 ALWAYS.md 不凭空建文件，多技能块互不影响', () => {
  const { root, skills } = sandbox()
  skills.create({ name: 'plain-one', description: '没有常驻规则' })
  const globalFile = join(root, 'AGENTS.md')
  assert.equal(existsSync(globalFile), false, '没有常驻规则时不应创建 AGENTS.md')

  const a = skills.create({ name: 'always-a', description: 'A', enableIn: ['global'] })
  const b = skills.create({ name: 'always-b', description: 'B', enableIn: ['global'] })
  writeFileSync(join(root, 'store', 'always-a', 'ALWAYS.md'), '## 规则 A\n')
  writeFileSync(join(root, 'store', 'always-b', 'ALWAYS.md'), '## 规则 B\n')
  skills.setEnabled(a.key, 'global', true)
  skills.setEnabled(b.key, 'global', true)
  let text = readFileSync(globalFile, 'utf8')
  assert.match(text, /规则 A/)
  assert.match(text, /规则 B/)

  // 停用 A，B 的块必须保留
  skills.setEnabled(a.key, 'global', false)
  text = readFileSync(globalFile, 'utf8')
  assert.doesNotMatch(text, /规则 A/)
  assert.match(text, /规则 B/)

  // 改 ALWAYS.md 后重新启用，内容跟着变
  skills.setEnabled(b.key, 'global', false)
  writeFileSync(join(root, 'store', 'always-b', 'ALWAYS.md'), '## 规则 B2\n')
  skills.setEnabled(b.key, 'global', true)
  text = readFileSync(globalFile, 'utf8')
  assert.match(text, /规则 B2/)
  assert.doesNotMatch(text, /规则 B\n/)
})
