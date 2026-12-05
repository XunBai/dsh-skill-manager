// dsh-skill-manager · 网页半边（v0.3）
//
// 侧栏「技能」入口 + 整页面板。
// 模型：真身统一在 skill-store；「启用位置」是全局/各工作区的链接，勾选即建/删链接。
// 工作区被删只会丢链接，真身不动；面板还有「检查/修复」用镜像兜底。
window.__ModuleLoader__.load({
  id: 'dsh-skill-manager',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    const React = require('react')
    const { useState, useEffect, useCallback, useRef } = React
    const h = React.createElement

    const inject = ['slots']
    const PANEL_ID = 'skill-manager'
    const API = '/skill-manager/api'

    const CSS = `
.sm-page{display:flex;flex-direction:column;height:100%;min-height:0;padding:18px 22px;gap:12px;color:var(--dsw-alias-label-primary,#1f2328);font-size:13px}
.sm-header{display:flex;align-items:flex-end;gap:12px;flex-wrap:wrap}
.sm-title{margin:0;font-size:18px;font-weight:600}
.sm-sub{color:var(--dsw-alias-label-tertiary,#8a8f98);font-size:12px}
.sm-spacer{flex:1}
.sm-btn{appearance:none;border:1px solid var(--dsw-alias-border-primary,rgba(0,0,0,.14));background:var(--dsw-alias-bg-secondary,rgba(0,0,0,.03));color:inherit;border-radius:7px;padding:5px 11px;font-size:12px;cursor:pointer;line-height:1.6}
.sm-btn:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary,#3b82f6);color:var(--dsw-alias-brand-primary,#3b82f6)}
.sm-btn:disabled{opacity:.45;cursor:not-allowed}
.sm-btn.primary{background:var(--dsw-alias-brand-primary,#3b82f6);border-color:transparent;color:#fff}
.sm-btn.primary:hover:not(:disabled){opacity:.9;color:#fff}
.sm-btn.danger:hover:not(:disabled){border-color:#d9534f;color:#d9534f}
.sm-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.sm-input{appearance:none;border:1px solid var(--dsw-alias-border-primary,rgba(0,0,0,.14));background:var(--dsw-alias-bg-primary,#fff);color:inherit;border-radius:7px;padding:5px 9px;font-size:12px;min-width:200px;outline:none}
.sm-input:focus{border-color:var(--dsw-alias-brand-primary,#3b82f6)}
.sm-chip{border:1px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary,#57606a);border-radius:999px;padding:3px 10px;font-size:12px;cursor:pointer}
.sm-chip.on{background:var(--dsw-alias-bg-secondary,rgba(0,0,0,.06));color:var(--dsw-alias-label-primary,#1f2328);border-color:var(--dsw-alias-border-primary,rgba(0,0,0,.14))}
.sm-body{display:flex;gap:14px;flex:1;min-height:0}
.sm-list{width:290px;flex:none;overflow:auto;display:flex;flex-direction:column;gap:6px;padding-right:2px}
.sm-row{text-align:left;appearance:none;border:1px solid var(--dsw-alias-border-primary,rgba(0,0,0,.1));background:var(--dsw-alias-bg-primary,#fff);color:inherit;border-radius:9px;padding:9px 11px;cursor:pointer;display:flex;flex-direction:column;gap:4px}
.sm-row:hover{border-color:var(--dsw-alias-brand-primary,#3b82f6)}
.sm-row.active{border-color:var(--dsw-alias-brand-primary,#3b82f6);box-shadow:0 0 0 1px var(--dsw-alias-brand-primary,#3b82f6) inset}
.sm-row.off{opacity:.62}
.sm-row-top{display:flex;align-items:center;gap:6px}
.sm-name{font-weight:600;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sm-desc{color:var(--dsw-alias-label-tertiary,#8a8f98);font-size:12px;line-height:1.5;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.sm-badge{font-size:10px;line-height:1;padding:3px 6px;border-radius:5px;background:var(--dsw-alias-bg-secondary,rgba(0,0,0,.06));color:var(--dsw-alias-label-secondary,#57606a);white-space:nowrap}
.sm-badge.ok{background:rgba(34,197,94,.14);color:#15803d}
.sm-badge.ws{background:rgba(59,130,246,.14);color:#1d4ed8}
.sm-badge.off{background:rgba(148,163,184,.18);color:#475569}
.sm-badge.warn{background:rgba(234,179,8,.18);color:#a16207}
.sm-badge.err{background:rgba(239,68,68,.14);color:#b91c1c}
.sm-detail{flex:1;min-width:0;display:flex;flex-direction:column;gap:10px;overflow:auto;border:1px solid var(--dsw-alias-border-primary,rgba(0,0,0,.1));border-radius:11px;padding:16px 18px;background:var(--dsw-alias-bg-primary,#fff)}
.sm-detail-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.sm-detail-head h2{margin:0;font-size:16px}
.sm-meta{display:flex;gap:14px;flex-wrap:wrap;color:var(--dsw-alias-label-tertiary,#8a8f98);font-size:11.5px}
.sm-meta code{font-size:11px;background:var(--dsw-alias-bg-secondary,rgba(0,0,0,.05));padding:1px 5px;border-radius:4px}
.sm-issues{display:flex;flex-direction:column;gap:5px}
.sm-issue{font-size:12px;line-height:1.5;padding:5px 9px;border-radius:6px;background:var(--dsw-alias-bg-secondary,rgba(0,0,0,.04))}
.sm-issue.error{background:rgba(239,68,68,.1);color:#b91c1c}
.sm-issue.warn{background:rgba(234,179,8,.12);color:#a16207}
.sm-editor{width:100%;box-sizing:border-box;flex:1;min-height:320px;resize:vertical;border:1px solid var(--dsw-alias-border-primary,rgba(0,0,0,.14));border-radius:8px;padding:10px 12px;font:12px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:var(--dsw-alias-bg-primary,#fff);color:inherit;outline:none}
.sm-editor:focus{border-color:var(--dsw-alias-brand-primary,#3b82f6)}
.sm-files{display:flex;flex-wrap:wrap;gap:6px}
.sm-file{font:11px/1.4 ui-monospace,Menlo,Consolas,monospace;background:var(--dsw-alias-bg-secondary,rgba(0,0,0,.05));border-radius:5px;padding:2px 7px;color:var(--dsw-alias-label-secondary,#57606a)}
.sm-empty{color:var(--dsw-alias-label-tertiary,#8a8f98);padding:40px 0;text-align:center;font-size:13px}
.sm-toast{position:fixed;left:50%;bottom:26px;transform:translateX(-50%);background:#1f2328;color:#fff;padding:8px 16px;border-radius:8px;font-size:12.5px;z-index:9999;max-width:70vw;box-shadow:0 6px 24px rgba(0,0,0,.25)}
.sm-toast.error{background:#b91c1c}
.sm-overlay{position:fixed;inset:0;background:rgba(0,0,0,.4);display:flex;align-items:center;justify-content:center;z-index:9998}
.sm-modal{width:min(640px,92vw);max-height:86vh;overflow:auto;background:var(--dsw-alias-bg-primary,#fff);color:var(--dsw-alias-label-primary,#1f2328);border-radius:12px;padding:20px 22px;display:flex;flex-direction:column;gap:12px;box-shadow:0 20px 60px rgba(0,0,0,.3)}
.sm-modal h3{margin:0;font-size:15px}
.sm-field{display:flex;flex-direction:column;gap:5px}
.sm-field label{font-size:12px;font-weight:600}
.sm-field .sm-sub{font-weight:400}
.sm-modal .sm-editor{min-height:150px;flex:none}
.sm-hint{font-size:11.5px;color:var(--dsw-alias-label-tertiary,#8a8f98);line-height:1.6}
.sm-box{border:1px solid var(--dsw-alias-border-primary,rgba(0,0,0,.1));border-radius:9px;padding:10px 12px;display:flex;flex-direction:column;gap:8px;background:var(--dsw-alias-bg-secondary,rgba(0,0,0,.02))}
.sm-scope{display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:8px;background:var(--dsw-alias-bg-secondary,rgba(0,0,0,.04));flex-wrap:wrap}
.sm-scope-label{font-size:12px;font-weight:600;white-space:nowrap}
select.sm-input{min-width:150px;cursor:pointer}
.sm-box-title{font-size:12px;font-weight:600}
.sm-checks{display:flex;flex-wrap:wrap;gap:8px 18px}
.sm-check{display:inline-flex;align-items:center;gap:6px;font-size:12px;cursor:pointer;user-select:none}
.sm-check input{cursor:pointer}
.sm-check .lnk{font-size:10px;color:var(--dsw-alias-label-tertiary,#8a8f98)}
`

    let styleInjected = false
    function ensureStyle() {
      if (styleInjected || typeof document === 'undefined') return
      if (document.getElementById('sm-style')) { styleInjected = true; return }
      const el = document.createElement('style')
      el.id = 'sm-style'
      el.textContent = CSS
      document.head.appendChild(el)
      styleInjected = true
    }

    async function api(path, options) {
      const res = await fetch(API + path, {
        cache: 'no-store',
        headers: options && options.body ? { 'content-type': 'application/json' } : undefined,
        ...options,
      })
      let data = null
      try { data = await res.json() } catch { data = null }
      if (!res.ok || !data || data.ok === false) {
        const error = new Error((data && data.message) || `请求失败（HTTP ${res.status}）`)
        error.code = data && data.code
        error.status = res.status
        error.detail = data && data.detail
        throw error
      }
      return data
    }

    const fmtSize = (bytes) => (bytes > 1024 * 1024 ? (bytes / 1024 / 1024).toFixed(1) + ' MB' : bytes > 1024 ? Math.round(bytes / 1024) + ' KB' : bytes + ' B')
    const fmtTime = (ms) => {
      try {
        const d = new Date(ms)
        const pad = (n) => String(n).padStart(2, '0')
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
      } catch { return '' }
    }

    function Badge({ kind, children }) {
      return h('span', { className: 'sm-badge ' + (kind || '') }, children)
    }

    function locationOf(skill) {
      const list = (skill && skill.enabledIn) || []
      if (!list.length) return null
      return list.find((e) => e.scope === 'global') || list[0]
    }

    function KindBadge({ skill }) {
      if (skill.kind === 'preset') return h(Badge, { kind: 'warn' }, '内置 · 只读')
      if (skill.kind === 'foreign') return h(Badge, { kind: 'warn' }, '未收进仓库')
      const loc = locationOf(skill)
      if (!loc) return h(Badge, { kind: 'off' }, '未启用')
      if (loc.scope === 'global') return h(Badge, { kind: 'ok' }, '全局')
      return h(Badge, { kind: 'ws' }, loc.label)
    }

    function SkillIcon({ size }) {
      const s = size || 16
      return h('svg', { width: s, height: s, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('path', { d: 'M12 3 3 7.5l9 4.5 9-4.5L12 3Z' }),
        h('path', { d: 'M3 12.5 12 17l9-4.5' }),
        h('path', { d: 'M3 17.5 12 22l9-4.5' }),
      )
    }

    /** 启用位置下拉：全局 / 停用 / 各工作区（单选）。 */
    function ScopePicker({ skill, roots, busy, onChange }) {
      const loc = locationOf(skill)
      const value = loc ? loc.key : 'off'
      const hint = !loc
        ? '不加载；选一个位置才会在对应目录建链接。'
        : loc.scope === 'global'
          ? '所有工作区都能用。'
          : '只在这个工作区的会话里出现。'
      return h('div', { className: 'sm-scope' },
        h('span', { className: 'sm-scope-label' }, '启用位置'),
        h('select', {
          className: 'sm-input',
          value,
          disabled: busy || skill.kind === 'preset',
          title: '真身只有一份：选全局 = 挂到 ~/.dsh/skills；选工作区 = 只挂到那个工作区。',
          onChange: (e) => onChange(e.target.value),
        },
          h('option', { value: 'off' }, '停用（不启用）'),
          roots.filter((r) => r.scope === 'global').map((r) => h('option', { key: r.key, value: r.key }, '全局')),
          roots.filter((r) => r.scope === 'workspace').map((r) => h('option', { key: r.key, value: r.key }, r.label)),
        ),
        h('span', { className: 'sm-hint' }, hint),
      )
    }

    function CreateDialog({ roots, toast, onClose, onCreated }) {
      const [name, setName] = useState('')
      const [description, setDescription] = useState('')
      const [body, setBody] = useState('')
      const [scopeKey, setScopeKey] = useState('global')
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')

      const submit = async () => {
        if (!name.trim()) return setError('先给技能起个名字')
        if (!description.trim()) return setError('description 必填：写清「什么情况下该用这个技能」')
        setBusy(true)
        setError('')
        try {
          const data = await api('/skills', {
            method: 'POST',
            body: JSON.stringify({ name: name.trim(), description: description.trim(), body, enableIn: scopeKey === 'off' ? [] : [scopeKey] }),
          })
          toast(data.message || '已创建', 'ok')
          onCreated(data.skill && data.skill.key)
        } catch (e) {
          setError(e.message)
        } finally {
          setBusy(false)
        }
      }

      return h('div', { className: 'sm-overlay', onMouseDown: (e) => { if (e.target === e.currentTarget) onClose() } },
        h('div', { className: 'sm-modal', role: 'dialog', 'aria-label': '新建技能' },
          h('h3', null, '新建技能'),
          h('p', { className: 'sm-hint' }, '真身会建在 ~/.dsh/skill-store/ 下，再按选的位置建链接。'),
          h('div', { className: 'sm-field' },
            h('label', null, '技能名（同时是目录名）'),
            h('input', { className: 'sm-input', value: name, autoFocus: true, placeholder: '例如：weekly-report', onChange: (e) => setName(e.target.value) }),
            h('span', { className: 'sm-hint' }, '建议用英文小写 + 连字符；不能含 / \\ : * ? " < > |'),
          ),
          h('div', { className: 'sm-field' },
            h('label', null, 'description', h('span', { className: 'sm-sub' }, '　—— 什么时候该用它（自动匹配的唯一依据）')),
            h('input', { className: 'sm-input', value: description, placeholder: '例如：用户要把这周的聊天整理成周报时使用', onChange: (e) => setDescription(e.target.value) }),
          ),
          h('div', { className: 'sm-field' },
            h('label', null, '启用位置'),
            h('select', { className: 'sm-input', value: scopeKey, onChange: (e) => setScopeKey(e.target.value) },
              h('option', { value: 'global' }, '全局'),
              roots.filter((r) => r.scope === 'workspace').map((r) => h('option', { key: r.key, value: r.key }, r.label)),
              h('option', { value: 'off' }, '先不启用（只进仓库）'),
            ),
          ),
          h('div', { className: 'sm-field' },
            h('label', null, '正文（可留空，生成模板）'),
            h('textarea', { className: 'sm-editor', value: body, placeholder: '## 什么时候用\n\n## 怎么做\n\n## 验收', onChange: (e) => setBody(e.target.value) }),
          ),
          error ? h('div', { className: 'sm-issue error' }, error) : null,
          h('div', { className: 'sm-toolbar', style: { justifyContent: 'flex-end' } },
            h('button', { className: 'sm-btn', onClick: onClose, disabled: busy }, '取消'),
            h('button', { className: 'sm-btn primary', onClick: submit, disabled: busy }, busy ? '创建中…' : '创建'),
          ),
        ),
      )
    }

    function SkillManagerPage() {
      useEffect(() => { ensureStyle() }, [])
      const [skills, setSkills] = useState([])
      const [counts, setCounts] = useState({})
      const [roots, setRoots] = useState([])
      const [storeDir, setStoreDir] = useState('')
      const [health, setHealth] = useState(null)
      const [loading, setLoading] = useState(true)
      const [loadError, setLoadError] = useState('')
      const [q, setQ] = useState('')
      const [filter, setFilter] = useState('all')
      const [selectedKey, setSelectedKey] = useState(null)
      const [detail, setDetail] = useState(null)
      const [draft, setDraft] = useState('')
      const [dirty, setDirty] = useState(false)
      const [detailError, setDetailError] = useState('')
      const [saving, setSaving] = useState(false)
      const [busy, setBusy] = useState(false)
      const [creating, setCreating] = useState(false)
      const [toastState, setToastState] = useState(null)
      const toastTimer = useRef(null)

      const toast = useCallback((text, kind) => {
        setToastState({ text, kind })
        if (toastTimer.current) clearTimeout(toastTimer.current)
        toastTimer.current = setTimeout(() => setToastState(null), 3600)
      }, [])
      useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current) }, [])

      const loadList = useCallback(async () => {
        setLoadError('')
        try {
          const data = await api('/skills')
          setSkills(data.skills || [])
          setCounts(data.counts || {})
          const enable = (data.roots || []).filter((r) => r.scope === 'global' || r.scope === 'workspace')
          setRoots(enable)
          setStoreDir(data.store ? data.store.dir : '')
          setHealth(data.health || null)
          if (data.autoAdopted && data.autoAdopted.length) {
            toast('已自动收进 skill-store：' + data.autoAdopted.map((x) => x.id).join('、'), 'ok')
          }
          setSelectedKey((current) => current || (data.skills && data.skills[0] ? data.skills[0].key : null))
        } catch (e) {
          setLoadError(e.message)
        } finally {
          setLoading(false)
        }
      }, [])

      useEffect(() => { loadList() }, [loadList])

      const loadDetail = useCallback(async (key) => {
        if (!key) { setDetail(null); setDraft(''); return }
        setDetailError('')
        try {
          const data = await api('/skills/' + encodeURIComponent(key))
          setDetail(data.skill)
          setDraft(data.skill.content)
          setDirty(false)
        } catch (e) {
          setDetailError(e.message)
        }
      }, [])

      useEffect(() => { loadDetail(selectedKey) }, [selectedKey, loadDetail])

      const filtered = skills.filter((s) => {
        const where = (s.enabledIn || []).map((e) => e.scope)
        if (filter === 'enabled' && !where.length) return false
        if (filter === 'disabled' && where.length) return false
        if (filter === 'workspace' && !where.includes('workspace')) return false
        if (filter === 'foreign' && s.kind !== 'foreign') return false
        if (filter === 'issues' && s.valid) return false
        const needle = q.trim().toLowerCase()
        if (!needle) return true
        return (s.name + ' ' + s.id + ' ' + s.description + ' ' + (s.enabledIn || []).map((e) => e.label).join(' ')).toLowerCase().includes(needle)
      })

      const pick = (key) => {
        if (dirty && !window.confirm('当前编辑还没保存，确定切走？')) return
        setSelectedKey(key)
      }

      const changeScope = async (value) => {
        if (!detail) return
        const current = (detail.enabledIn || []).map((e) => e.key)
        if (value !== 'off' && current.length === 1 && current[0] === value) return
        setBusy(true)
        try {
          if (value !== 'off') {
            await api('/skills/' + encodeURIComponent(detail.key) + '/enable', {
              method: 'POST',
              body: JSON.stringify({ root: value }),
            })
          }
          for (const rootKey of current) {
            if (rootKey === value) continue
            await api('/skills/' + encodeURIComponent(detail.key) + '/disable', {
              method: 'POST',
              body: JSON.stringify({ root: rootKey }),
            })
          }
          toast('已更新启用位置（新会话生效）', 'ok')
          await loadList()
          await loadDetail(detail.key)
        } catch (e) {
          toast(e.message, 'error')
          await loadList()
          if (detail) await loadDetail(detail.key)
        } finally {
          setBusy(false)
        }
      }

      const migrate = async () => {
        if (!detail) return
        setBusy(true)
        try {
          const data = await api('/skills/' + encodeURIComponent(detail.key) + '/migrate', { method: 'POST' })
          toast(data.message || '已收进仓库', 'ok')
          await loadList()
          setSelectedKey(data.skill.key)
          await loadDetail(data.skill.key)
        } catch (e) {
          toast(e.message, 'error')
        } finally {
          setBusy(false)
        }
      }

      const verify = async () => {
        setBusy(true)
        try {
          const data = await api('/verify', { method: 'POST', body: JSON.stringify({ repair: true }) })
          toast(data.repaired && data.repaired.length ? '已修复：' + data.repaired.join('；') : (data.ok ? `仓库正常（${data.storeCount} 个技能）` : '发现问题，详见详情'), data.ok ? 'ok' : 'error')
          await loadList()
          if (selectedKey) await loadDetail(selectedKey)
        } catch (e) {
          toast(e.message, 'error')
        } finally {
          setBusy(false)
        }
      }

      const save = async () => {
        if (!detail) return
        setSaving(true)
        try {
          const data = await api('/skills/' + encodeURIComponent(detail.key), {
            method: 'PUT',
            body: JSON.stringify({ content: draft, revision: detail.revision }),
          })
          setDetail(data.skill)
          setDraft(data.skill.content)
          setDirty(false)
          toast(data.message || '已保存', 'ok')
          await loadList()
        } catch (e) {
          if (e.code === 'stale') {
            toast('磁盘上的文件已被别处改动，已刷新草稿', 'error')
            await loadDetail(detail.key)
          } else {
            toast(e.message, 'error')
          }
        } finally {
          setSaving(false)
        }
      }

      const remove = async () => {
        if (!detail) return
        if (!window.confirm(`把「${detail.name || detail.id}」移入回收站？真身会移走，所有链接会被清理。`)) return
        try {
          const data = await api('/skills/' + encodeURIComponent(detail.key), { method: 'DELETE' })
          toast(data.message || '已删除', 'ok')
          setDetail(null)
          setDraft('')
          setSelectedKey(null)
          await loadList()
        } catch (e) {
          toast(e.message, 'error')
        }
      }

      const fork = async () => {
        if (!detail) return
        try {
          const enableIn = (detail.enabledIn || []).map((e) => e.key)
          const data = await api('/skills/' + encodeURIComponent(detail.key) + '/fork', {
            method: 'POST',
            body: JSON.stringify({ enableIn: enableIn.length ? enableIn : ['global'] }),
          })
          toast(data.message || '已复制', 'ok')
          await loadList()
          if (data.skill) setSelectedKey(data.skill.key)
        } catch (e) {
          toast(e.message, 'error')
        }
      }

      const editable = detail && detail.kind === 'store'
      const visible = filtered

      return h('div', { className: 'sm-page' },
        h('div', { className: 'sm-header' },
          h('h1', { className: 'sm-title' }, '技能管理'),
          h('span', { className: 'sm-sub' }, `共 ${counts.total || 0} 个 · 仓库 ${counts.store || 0} · 已启用 ${counts.enabled || 0} · 未收仓库 ${counts.foreign || 0} · 内置 ${counts.preset || 0}`),
          h('div', { className: 'sm-spacer' }),
          h('button', { className: 'sm-btn', onClick: verify, disabled: busy, title: '检查真身/链接是否一致，并用镜像修复' }, '检查/修复'),
          h('button', { className: 'sm-btn', onClick: () => { loadList(); if (selectedKey) loadDetail(selectedKey) } }, '刷新'),
          h('button', { className: 'sm-btn primary', onClick: () => setCreating(true) }, '＋ 新建技能'),
        ),
        h('div', { className: 'sm-toolbar' },
          h('input', { className: 'sm-input', value: q, placeholder: '搜名字或描述…', onChange: (e) => setQ(e.target.value) }),
          [
            ['all', '全部'], ['enabled', '已启用'], ['disabled', '未启用'], ['workspace', '工作区'], ['foreign', '未收仓库'], ['issues', '有问题'],
          ].map(([key, label]) => h('button', { key, className: 'sm-chip' + (filter === key ? ' on' : ''), onClick: () => setFilter(key) }, label)),
        ),
        h('div', { className: 'sm-hint' },
          `真身统一在 ${storeDir || '~/.dsh/skill-store'}；启用 = 在全局/工作区放链接，停用 = 删链接。删工作区只丢链接，真身不动。直接往全局/工作区技能目录里丢的新技能，会自动收进仓库。改动在新会话生效。`),
        health && !health.ok
          ? h('div', { className: 'sm-issue warn' },
              `检测到 ${health.issues.length} 个问题（可能是跟随链接的工具删到了真身）。点「检查/修复」会用镜像恢复。`,
              h('button', { className: 'sm-btn', style: { marginLeft: 10 }, onClick: verify, disabled: busy }, '立即修复'))
          : null,
        h('div', { className: 'sm-body' },
          h('div', { className: 'sm-list' },
            loading ? h('div', { className: 'sm-empty' }, '加载中…') : null,
            loadError ? h('div', { className: 'sm-issue error' }, loadError) : null,
            !loading && !visible.length ? h('div', { className: 'sm-empty' }, skills.length ? '没有匹配的技能' : '还没有任何技能') : null,
            visible.map((s) => h('button', {
              key: s.key,
              className: 'sm-row' + (s.key === selectedKey ? ' active' : '') + (s.enabledIn && s.enabledIn.length ? '' : ' off'),
              onClick: () => pick(s.key),
            },
              h('div', { className: 'sm-row-top' },
                h('span', { className: 'sm-name' }, s.name || s.id),
                h('span', { className: 'sm-spacer' }),
                !s.valid ? h(Badge, { kind: 'err' }, '有问题') : null,
                h(KindBadge, { skill: s }),
              ),
              h('div', { className: 'sm-desc' }, s.description || '（没有 description）'),

            )),
          ),
          h('div', { className: 'sm-detail' },
            !selectedKey ? h('div', { className: 'sm-empty' }, '左边选一个技能看详情') : null,
            selectedKey && detailError ? h('div', { className: 'sm-issue error' }, detailError) : null,
            selectedKey && detail && !detailError ? h(React.Fragment, null,
              h('div', { className: 'sm-detail-head' },
                h('h2', null, detail.name || detail.id),
                h(KindBadge, { skill: detail }),
                detail.valid ? null : h(Badge, { kind: 'err' }, '校验未通过'),
                h('div', { className: 'sm-spacer' }),
                detail.kind === 'foreign' ? h('button', { className: 'sm-btn primary', onClick: migrate, disabled: busy }, '收进仓库') : null,
                detail.kind !== 'preset' ? h('button', { className: 'sm-btn', onClick: fork, disabled: busy, title: '在仓库里复制一份' }, '复制一份') : null,
                detail.kind !== 'preset' ? h('button', { className: 'sm-btn danger', onClick: remove }, '删除') : null,
              ),
              detail.kind !== 'preset'
                ? h(ScopePicker, { skill: detail, roots, busy, onChange: changeScope })
                : h('div', { className: 'sm-hint' }, '内置技能是只读的，可以「复制一份」到仓库后再启用。'),
              h('div', { className: 'sm-meta' },
                h('span', null, '目录 ', h('code', null, detail.id)),
                h('span', null, `文件 ${detail.fileCount} 个 · ${fmtSize(detail.size)}`),
                h('span', null, '修改 ', fmtTime(detail.mtime)),
                h('span', null, '路径 ', h('code', null, detail.dir)),
              ),
              detail.issues && detail.issues.length
                ? h('div', { className: 'sm-issues' }, detail.issues.map((issue, index) => h('div', { key: index, className: 'sm-issue ' + issue.level },
                    (issue.level === 'error' ? '✕ ' : '⚠ ') + issue.message,
                  )))
                : null,
              detail.files && detail.files.length > 1
                ? h('div', { className: 'sm-files' }, detail.files.map((file) => h('span', { key: file.path, className: 'sm-file', title: fmtSize(file.size) }, file.path)))
                : null,
              editable
                ? h(React.Fragment, null,
                    h('div', { className: 'sm-toolbar' },
                      h('span', { className: 'sm-sub' }, '编辑 SKILL.md（改的是仓库真身，所有启用位置同步）'),
                      h('div', { className: 'sm-spacer' }),
                      dirty ? h('span', { className: 'sm-badge warn' }, '未保存') : null,
                      h('button', { className: 'sm-btn primary', onClick: save, disabled: saving || !dirty }, saving ? '保存中…' : '保存'),
                    ),
                    h('textarea', { className: 'sm-editor', value: draft, spellCheck: false, onChange: (e) => { setDraft(e.target.value); setDirty(e.target.value !== detail.content) } }),
                  )
                : h(React.Fragment, null,
                    h('div', { className: 'sm-hint' }, detail.kind === 'foreign' ? '这是还没收进仓库的真实目录（旧式技能）。看下面内容，点「收进仓库」后就能编辑和勾选启用位置。' : '内置技能，只读。'),
                    h('pre', { style: { whiteSpace: 'pre-wrap', font: '12px/1.6 ui-monospace,Menlo,Consolas,monospace', margin: 0 } }, detail.content),
                  ),
            ) : null,
            selectedKey && !detail && !detailError ? h('div', { className: 'sm-empty' }, '读取中…') : null,
          ),
        ),
        h('div', { className: 'sm-hint' },
          '扫描位置：' + roots.map((r) => r.label + '（' + r.dir + '）').join(' · ')),
        creating ? h(CreateDialog, {
          roots,
          toast,
          onClose: () => setCreating(false),
          onCreated: (key) => { setCreating(false); loadList().then(() => { if (key) setSelectedKey(key) }) },
        }) : null,
        toastState ? h('div', { className: 'sm-toast ' + (toastState.kind === 'error' ? 'error' : '') }, toastState.text) : null,
      )
    }

    function apply(ctx) {
      const slots = ctx.get('slots')
      if (slots === undefined) return
      slots.inject('main', () => slots.register({ name: 'main', key: PANEL_ID }, SkillManagerPage))
      slots.inject('sidebar.panellist', () => slots.register({
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 21,
        label: () => '技能',
      }, (props) => h(SkillIcon, { size: props && props.size })))
    }

    exports.apply = apply
    exports.inject = inject
    exports.SkillManagerPage = SkillManagerPage
    return module.exports
  },
})
