# dsh-skill-manager

管 DSH 全部技能的插件：真身集中存放，启用靠链接。

![技能面板总览](docs/images/panel-overview.png)

- **单一仓库**：所有技能真身都在 `~/.dsh/skill-store/<名字>/`（脚本、data、备注都只在这里）。
- **启用 = 链接**：全局启用 → `~/.dsh/skills/<名字>` 放一个指向真身的 junction；工作区启用 → `<工作区>/.dsh/skills/<名字>` 放 junction。**不复制、不搬移**，可以同时挂到多个位置。
- **停用 = 删链接**：真身不动。
- **工作区被删只丢链接**，真身和内容不会跟着没。
- **兜底**：每次写入/迁移自动同步镜像到 `~/.dsh/skill-manager/mirror/`，面板「检查/修复」可用镜像重建真身、清理断链。
- **Agent 工具**：`skill_manager`（list / read / create / update / enable / disable / migrate / verify / fork / delete）。
- **常驻规则**：技能真身里放 `ALWAYS.md` 时，在哪个位置启用就把那段规则写进该位置的 `AGENTS.md`（带标记块）；停用或换位置自动删掉，只删自己那块。

## 界面

| 总览：列表 + 编辑 | 启用位置与体检 |
| --- | --- |
| ![总览](docs/images/panel-overview.png) | ![启用位置与检查修复](docs/images/panel-enable.png) |

- 左边是仓库里所有技能（徽章显示启用在全局 / 哪个工作区），右边直接改真身 SKILL.md。
- 「启用位置」下拉：全局 / 停用 / 某个工作区，切换只建删链接。
- 发现真身或链接异常时顶部会出现黄色横幅，点「立即修复」用镜像恢复。

设计细节见 [docs/DESIGN.md](docs/DESIGN.md)。

## 目录

```
~/.dsh/skill-store/<技能>/         真身（唯一）
~/.dsh/skills/<技能>               → junction（全局启用）
<工作区>/.dsh/skills/<技能>         → junction（仅该工作区）
~/.dsh/skill-manager/mirror/       镜像（verify 修复用）
~/.dsh/skill-manager/backups/      保存前备份（每个技能保留 10 份）
~/.dsh/skill-manager/trash/        删除进回收站
~/.dsh/skill-manager/migration-backup/  一次性迁移前的整体备份
```

## 常驻规则（ALWAYS.md）

技能目录里只注入 `name + description`，正文要等模型匹配到才加载。想让某个技能「一启用就每轮生效」，就在技能真身里放一个 `ALWAYS.md`：

- **全局启用** → 写进 `~/.dsh/AGENTS.md`
- **工作区启用** → 写进 `<工作区>/AGENTS.md`（工作区原有内容保留，块追加在末尾）
- **停用 / 换位置** → 只删 `<!-- dsh-skill-manager:begin <技能名> -->` 到 `end` 之间的块，别的段落不动
- 手改 `ALWAYS.md` 后，重新点一次该技能的启用，或跑 `skill_manager action=verify repair=true` 刷新

没有 `ALWAYS.md` 的技能行为完全不变（不会凭空创建 `AGENTS.md`）。标记块是插件管的，别在 begin/end 之间手写内容——下次同步会被覆盖。

## 安装（开发期 link）

```bash
node scripts/install-desktop.mjs
# 等价于：profile 里 pnpm add "dsh-skill-manager@link:E:/DeepSeek-DSH/dsh-skill-manager"
#         并在 dsh.profile.bundles 里加 "dsh-skill-manager"；重启 DSH
```

## 自测

```bash
node --test test/skills.test.js   # 14 项
```
