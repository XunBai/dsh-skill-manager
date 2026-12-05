# dsh-skill-manager · 设计文档（v0.3）

> 技能真身集中一处，启用 = 链接；工作区被删只丢链接，真身不动。

- 形态：DSH bundle 插件（宿主 + 网页）
- 安装：link 进 desktop profile（见 README）

---

## 1. 为什么是「仓库 + 链接」

DSH 只认两个技能扫描位置：`~/.dsh/skills`（全局）和 `<工作区>/.dsh/skills`（仅该工作区）。早期版本用「把目录搬进搬出」表达作用域，问题是：

1. 一个技能同一时间只能在一个位置，想全局+某工作区同时用就得复制；
2. 复制后两份内容会漂移（真实发生过：glm-image / sticker-sense 各有一份残缺副本）；
3. 工作区被删，住在里面的技能跟着没。

v0.3 改成：**真身只在 `~/.dsh/skill-store/<id>`**，两个扫描位置里只放 **junction 链接**。

```
真身   ~/.dsh/skill-store/<id>/                    （脚本/data/备注都在这）
全局   ~/.dsh/skills/<id>                 → junction
工作区 <工作区>/.dsh/skills/<id>            → junction
```

已实测 DSH 会跟随 junction：建链接后当前会话的技能目录**立刻**出现，删链接立刻消失，真身不受影响。

## 2. 为什么不会「链接被跟随」删掉真身

- 真身不在任何工作区里：删工作区只会删掉工作区里的链接。
- 面板/工具的所有删除都是「先确认是指向 store 的链接，再 `rmdir`」；真实目录一律拒绝删（只能移回收站）。
- 实现细节：Windows 上 Node 的 `lstat` 把 junction 当普通目录，`realpath`（非 native）甚至返回链接自身路径。检测必须用 `realpathSync.native` 与「父目录真名 + 目录名」比较；断链（真身没了）表现为 `readdir` 里还有、但 `stat` 失败。
- 兜底：每次写入/迁移后把真身镜像到 `~/.dsh/skill-manager/mirror/<id>`。面板「检查/修复」会：
  - 真身缺 `SKILL.md` → 从镜像补；
  - 链接断开（真身被外部工具删了）→ 有镜像就重建真身，没镜像就清理断链；
  - 镜像缺失 → 重新生成。
- 一次性迁移前还做了整体备份：`~/.dsh/skill-manager/migration-backup/<时间戳>/`。

剩余风险写在这里：如果某个工具**先解析链接目标、再递归删除**，理论上仍可能删到 store；这时「检查/修复」能从镜像恢复（镜像与 store 不在同一个子目录，且面板每次打开都会自动做一次只读体检并提示）。

## 3. 自动收编（以后安装/新增技能都会进仓库）

- 规则：任何真实技能目录出现在 `~/.dsh/skills` 或 `<工作区>/.dsh/skills`（用户手动丢进去、别的工具装进去），下一次扫描（面板刷新 / 任何一次列表请求）会自动：搬进 `~/.dsh/skill-store/<id>` → 同步镜像 → 在原位置补 junction。
- 关掉：配置 `autoAdopt: false`。
- 同名冲突（store 里已有同 id）时不收编，只提示，避免覆盖。
- 面板监听到收编会 toast 提示；列表提示文案也写了这条。
- 直接建在 skill-store 里同样有效（新建技能本来就这么做）。

## 4. 功能

- **列表**：每个技能显示启用在哪些位置（全局 / 工作区 · 名字）；筛选（全部 / 已启用 / 未启用 / 工作区 / 未收仓库 / 有问题）。
- **详情**：真身路径、文件与体积、修改时间、校验问题；「启用位置」勾选框（全局 + 每个工作区，可多选）。
- **新建**：真身建到 skill-store，按勾选位置建链接。
- **编辑**：改真身 SKILL.md；保存前备份 + `revision` 乐观锁；所有启用位置同步生效。
- **收进仓库**：旧式真实目录（全局/工作区/旧停用区里的）一键搬进 store，并在原位置补链接。
- **复制一份**：在仓库里复制真身，name 改成新 id，并按来源位置补链接。
- **删除**：先备份，清理所有链接，再把真身移进回收站。
- **检查/修复**：见上。
- **Agent 工具** `skill_manager`：list / read / create / update / enable / disable / migrate / verify / fork / delete。

## 5. 数据与磁盘

```
~/.dsh/skill-store/<id>/            真身
~/.dsh/skills/<id>                  junction（全局启用）
<工作区>/.dsh/skills/<id>            junction（工作区启用）
~/.dsh/skill-manager/mirror/<id>/   镜像
~/.dsh/skill-manager/backups/<id>/<ts>/  保存前快照（每个技能 10 份）
~/.dsh/skill-manager/trash/<id>.<ts>/    回收站
~/.dsh/skill-manager/migration-backup/   迁移前整体备份
```

配置（`cordis.patch.yml`）：`storeDir`、`userSkillsDir`、`disabledSkillsDir`（旧停用区，只读扫描）、`managerDir`、`readonlySkillDirs`、`allowRemote`。工作区列表来自 DSH `workspaceRegistry`，每次请求现取。

## 6. HTTP 接口

前缀 `/skill-manager/api`。

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/skills?q=&status=&scope=` | 列表 + 计数 + 启用位置 + 体检结果 |
| GET | `/skills/:key` | 详情（content/files/revision/enabledIn） |
| GET | `/skills/:key/file?path=` | 预览文本文件 |
| POST | `/skills` | 新建 `{name, description, body?, dir?, enableIn:[rootKey]}` |
| PUT | `/skills/:key` | 保存 `{content, revision}` |
| POST | `/skills/:key/enable` / `disable` | `{root}` 建/删链接 |
| POST | `/skills/:key/migrate` | 旧式真实目录收进仓库 |
| POST | `/skills/:key/fork` | 复制 `{dir?, name?, enableIn?}` |
| DELETE | `/skills/:key` | 备份 + 清链接 + 进回收站 |
| POST | `/verify` | `{repair?:boolean}` 体检/修复 |
| GET | `/meta` | 根目录、计数、工作区 |

key：`store:<id>`（仓库真身）、`global:<id>` / `ws-xxxx:<id>`（未收仓库的旧目录）、`preset-xxxx:<id>`（内置只读）。

## 7. 已实现/未实现

已实现：上文全部。
未实现（后续）：引用文件可视化编辑、导入导出、版本历史 UI、使用统计、技能市场跳转。

## 8. 生效时机与注意事项

- 技能改动（新建/编辑/启停）在**新会话**生效；链接本身即时可见（DSH 实时扫）。
- 插件宿主代码改动需要**重启 DSH**。
- 删链接用 `rmdir`（Windows），不要用 `unlink`/递归删；POSIX 下退化为 `unlink`。
- 跨盘没问题：junction 支持跨卷（profile 的 `node_modules` 链接就是 C: → E:）。

## 9. 迁移记录（2026-12-05）

- 7 个技能从 `~/.dsh/skills` 与 `Aurabot · QQ` 工作区收进 `~/.dsh/skill-store`：
  context-compression、filesystem-context、planning-with-files、tool-call-planning（全局）；glm-image、glm-vision、sticker-sense（工作区 Aurabot · QQ）。
- 迁移前整体备份：`~/.dsh/skill-manager/migration-backup/2026-12-05T13-41-29`。
- 迁移后体检：`verify.ok=true`，7 个真身、7 条链接、0 问题。
