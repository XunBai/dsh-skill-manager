// dsh-skill-manager · 宿主半边（v0.3）
//
// 给网页面板提供 /skill-manager/api/* 接口，给 Agent 提供 skill_manager 工具。
// 模型：真身统一在 ~/.dsh/skill-store/<id>；启用 = 在全局/工作区的 .dsh/skills 里放 junction。
// 这样删工作区只丢链接，真身不动；另有镜像 + verify(repair) 兜底。
import { createSkills, SkillError } from './skills.js'

export const name = 'skill-manager'
export const inject = ['webServer', 'tools']

const PREFIX = '/skill-manager/api'
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1', 'localhost', ''])
const MAX_BODY = 2 * 1024 * 1024

const json = (res, status, value) => {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(value))
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY) {
        reject(new SkillError('请求体超过 2 MB', { status: 413, code: 'body_too_large' }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      if (!text.trim()) return resolve({})
      try { resolve(JSON.parse(text)) } catch (error) {
        reject(new SkillError('请求体不是合法 JSON', { status: 400, code: 'bad_json' }))
      }
    })
    req.on('error', reject)
  })
}

function allowed(req, { write, allowRemote }) {
  if (allowRemote) return true
  const addr = String((req.socket && req.socket.remoteAddress) || '')
  if (!LOOPBACK.has(addr)) return false
  const host = String(req.headers.host || '')
  const hostname = host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '')
  if (!LOOPBACK.has(hostname)) return false
  if (write) {
    const origin = req.headers.origin
    if (origin) {
      let originHost = ''
      try { originHost = new URL(origin).host } catch { return false }
      if (originHost !== host) return false
    }
  }
  return true
}

export function apply(ctx, config = {}) {
  const cfg = config && typeof config === 'object' ? config : {}
  const allowRemote = cfg.allowRemote === true

  const listWorkspaces = () => {
    try {
      const reg = (ctx.reflect && typeof ctx.reflect.get === 'function' ? ctx.reflect.get('workspaceRegistry') : null)
        || (typeof ctx.get === 'function' ? ctx.get('workspaceRegistry') : null)
      if (!reg || typeof reg.list !== 'function') return []
      return reg.list() || []
    } catch (error) {
      ctx.logger?.warn?.(`[skill-manager] workspaceRegistry 读取失败: ${error.message}`)
      return []
    }
  }

  const skills = createSkills({ config: cfg, logger: ctx.logger, listWorkspaces })
  ctx.logger?.info?.(`[skill-manager] 仓库：${skills.dirs.storeDir}`)

  async function handle(req, res) {
    const write = req.method !== 'GET' && req.method !== 'HEAD'
    if (!allowed(req, { write, allowRemote })) {
      return json(res, 403, { ok: false, code: 'forbidden', message: '只接受本机面板的请求' })
    }
    let url = null
    try { url = new URL(req.url, 'http://x') } catch { /* 坏 URL 按 404 */ }
    const pathname = url ? decodeURIComponent(url.pathname) : ''
    if (!pathname.startsWith(PREFIX)) return json(res, 404, { ok: false, code: 'not_found', message: '没有这个接口' })
    const rest = pathname.slice(PREFIX.length).replace(/^\/+|\/+$/g, '')
    const seg = rest ? rest.split('/') : []
    const query = url ? url.searchParams : new URLSearchParams()

    if (seg.length === 1 && seg[0] === 'meta' && req.method === 'GET') {
      return json(res, 200, { ok: true, ...skills.meta() })
    }

    // 完整性检查：POST /verify {repair?:boolean}
    if (seg.length === 1 && seg[0] === 'verify' && req.method === 'POST') {
      const body = await readBody(req)
      const result = skills.verify({ repair: body.repair === true })
      return json(res, 200, { ok: true, ...result })
    }

    if (seg.length === 1 && seg[0] === 'skills' && req.method === 'GET') {
      const autoAdopted = skills.adoptForeign()
      return json(res, 200, {
        ok: true,
        autoAdopted,
        ...skills.meta(),
        health: skills.verify({ repair: false }),
        skills: skills.list({
          q: query.get('q') || '',
          status: query.get('status') || 'all',
          scope: query.get('scope') || 'all',
        }),
      })
    }

    if (seg.length === 1 && seg[0] === 'skills' && req.method === 'POST') {
      const body = await readBody(req)
      const item = skills.create({
        name: body.name,
        description: body.description,
        body: body.body,
        dir: body.dir,
        enableIn: Array.isArray(body.enableIn) ? body.enableIn : ['global'],
      })
      return json(res, 200, { ok: true, skill: item, message: `已创建「${item.name}」并链到：${item.enabledIn.map((e) => e.label).join('、') || '（未启用）'}` })
    }

    if (seg.length >= 2 && seg[0] === 'skills') {
      const key = seg[1]

      if (seg.length === 2 && req.method === 'GET') {
        return json(res, 200, { ok: true, skill: skills.detail(key) })
      }

      if (seg.length === 3 && seg[2] === 'file' && req.method === 'GET') {
        return json(res, 200, { ok: true, file: skills.readFile(key, query.get('path')) })
      }

      if (seg.length === 2 && req.method === 'PUT') {
        const body = await readBody(req)
        if (typeof body.content !== 'string' || !body.content.trim()) {
          throw new SkillError('content 不能为空', { code: 'content_empty' })
        }
        const item = skills.update(key, body.content, body.revision)
        return json(res, 200, { ok: true, skill: item, message: '已保存（所有启用位置同步，新会话生效）' })
      }

      if (seg.length === 2 && req.method === 'DELETE') {
        const result = skills.remove(key)
        return json(res, 200, { ok: true, ...result, message: `已把「${result.id}」移入回收站，相关链接已清理` })
      }

      if (seg.length === 3 && req.method === 'POST') {
        const action = seg[2]
        if (action === 'enable' || action === 'disable') {
          const body = await readBody(req)
          const root = body.root || (body.scope === 'workspace' ? 'ws' : body.scope) || 'global'
          const item = skills.setEnabled(key, root, action === 'enable')
          return json(res, 200, {
            ok: true,
            skill: item,
            message: `${action === 'enable' ? '已启用' : '已停用'}（${item.enabledIn.map((e) => e.label).join('、') || '当前没有启用位置'}），新会话生效`,
          })
        }
        if (action === 'migrate') {
          const result = skills.migrate(key)
          return json(res, 200, { ok: true, skill: result.skill, message: `已把「${result.skill.id}」收进 skill-store` })
        }
        if (action === 'fork') {
          const body = await readBody(req)
          const item = skills.fork(key, {
            dir: body.dir,
            name: body.name,
            enableIn: Array.isArray(body.enableIn) ? body.enableIn : ['global'],
          })
          return json(res, 200, { ok: true, skill: item, message: `已复制为「${item.id}」` })
        }
      }
    }

    return json(res, 404, { ok: false, code: 'not_found', message: '没有这个接口' })
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: PREFIX,
    handler: (req, res) => {
      handle(req, res).catch((error) => {
        const status = error instanceof SkillError ? error.status : 500
        const payload = {
          ok: false,
          code: error && error.code ? error.code : 'internal',
          message: error && error.message ? error.message : String(error),
        }
        if (error && error.detail) payload.detail = error.detail
        if (status >= 500) ctx.logger?.warn?.(`[skill-manager] ${req.method} ${req.url} 失败: ${error && error.stack ? error.stack : error}`)
        try { json(res, status, payload) } catch { /* 响应头已发 */ }
      })
    },
  }), 'skill-manager: 面板接口')

  const tool = {
    name: 'skill_manager',
    description:
      '管理 DSH 技能。真身统一放在 skill-store；「启用」= 在全局或某个工作区放一个指向真身的目录链接（不是复制）。'
      + 'action=list 看技能与启用位置；read 读全文；create 新建；update 修改；enable/disable 在指定位置启用/停用（root=global 或 ws-xxx）；migrate 把旧式真实目录收进仓库；verify 检查/修复真身与链接；fork 复制；delete 删真身并清链接（进回收站）。'
      + '技能真身里放 ALWAYS.md 时，启用会把那段常驻规则写进该位置对应的 AGENTS.md（全局→~/.dsh/AGENTS.md，工作区→<工作区>/AGENTS.md），停用或换位置时自动删掉，只删自己的标记块。'
      + 'description 必须写清「什么情况下该用这个技能」。改动在新会话生效。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['list', 'read', 'create', 'update', 'enable', 'disable', 'migrate', 'verify', 'fork', 'delete'] },
        key: { type: 'string', description: '技能唯一标识（list 里的 key，如 store:weekly-report）；也可以只给 id' },
        id: { type: 'string', description: '技能目录名（与 key 二选一）' },
        root: { type: 'string', description: '启用位置：global 或工作区 key（如 ws-7285de89），list/meta 里能看到' },
        q: { type: 'string', description: 'list 搜索词' },
        status: { type: 'string', enum: ['all', 'enabled', 'disabled', 'issues', 'foreign', 'store'] },
        name: { type: 'string', description: 'create 的技能名（同时是目录名）' },
        description: { type: 'string', description: 'create 时的一句话说明：什么时候该用' },
        body: { type: 'string', description: 'create 的正文（Markdown，不含 frontmatter）' },
        content: { type: 'string', description: 'update 时 SKILL.md 完整内容' },
        dir: { type: 'string', description: 'create/fork 的目标目录名' },
        enableIn: { type: 'array', items: { type: 'string' }, description: 'create/fork 后启用到哪里（root key 列表），默认 ["global"]' },
        repair: { type: 'boolean', description: 'verify 时用镜像修复、清理悬空链接' },
      },
      required: ['action'],
    },
    output: {
      schema: { type: 'object', additionalProperties: true, properties: {} },
      render: (_args, value) => [{ type: 'text', text: value && value.message ? value.message : '完成' }],
    },
    async execute(args = {}) {
      const action = args.action
      const need = (field) => {
        if (!args[field]) throw new Error(`action=${action} 需要 ${field}`)
        return args[field]
      }
      const target = () => String(args.key || args.id || '')
      switch (action) {
        case 'list': {
          const items = skills.list({ q: args.q || '', status: args.status || 'all', scope: args.scope || 'all' })
          const lines = items.map((s) => {
            const where = s.enabledIn.map((e) => e.label).join('、') || '未启用'
            return `- ${s.key} ｜${where}｜${s.description.slice(0, 70)}`
          })
          return {
            ok: true,
            skills: items.map(({ content, body, frontmatter, files, ...rest }) => rest),
            message: items.length ? `共 ${items.length} 个技能：\n${lines.join('\n')}` : '还没有任何技能。',
          }
        }
        case 'read': {
          const item = skills.detail(target())
          const where = item.enabledIn.map((e) => e.label).join('、') || '未启用'
          return { ok: true, skill: item, message: `# ${item.name}（${where}）\n\n${item.description}\n\n---\n\n${item.content}` }
        }
        case 'create': {
          const item = skills.create({
            name: need('name'),
            description: need('description'),
            body: args.body,
            dir: args.dir,
            enableIn: Array.isArray(args.enableIn) && args.enableIn.length ? args.enableIn : ['global'],
          })
          return { ok: true, skill: item, message: `已创建「${item.id}」：${item.enabledIn.map((e) => e.label).join('、')}，新会话生效。` }
        }
        case 'update': {
          const item = skills.update(target(), need('content'))
          return { ok: true, skill: item, message: `已更新「${item.id}」，所有启用位置同步。` }
        }
        case 'enable':
        case 'disable': {
          const root = args.root || 'global'
          const item = skills.setEnabled(target(), root, action === 'enable')
          return { ok: true, skill: item, message: `「${item.id}」当前启用位置：${item.enabledIn.map((e) => e.label).join('、') || '无'}，新会话生效。` }
        }
        case 'migrate': {
          const result = skills.migrate(target())
          return { ok: true, skill: result.skill, message: `已把「${result.skill.id}」收进 skill-store。` }
        }
        case 'verify': {
          const result = skills.verify({ repair: args.repair === true })
          const lines = result.issues.map((i) => `- [${i.severity}] ${i.id}：${i.message}`)
          return { ok: true, ...result, message: (result.repaired.length ? `已修复：\n${result.repaired.join('\n')}\n\n` : '') + (result.issues.length ? `问题：\n${lines.join('\n')}` : `仓库正常（${result.storeCount} 个技能）。`) }
        }
        case 'fork': {
          const item = skills.fork(target(), {
            dir: args.dir,
            name: args.name,
            enableIn: Array.isArray(args.enableIn) && args.enableIn.length ? args.enableIn : ['global'],
          })
          return { ok: true, skill: item, message: `已复制为「${item.id}」。` }
        }
        case 'delete': {
          const result = skills.remove(target())
          return { ok: true, ...result, message: `已把「${result.id}」移入回收站：${result.trashedTo}` }
        }
        default:
          throw new Error(`未知 action：${action}`)
      }
    },
  }

  try { ctx.tools.register(tool) } catch (error) {
    ctx.logger?.warn?.(`[skill-manager] skill_manager 工具注册失败: ${error.message}`)
  }
}
