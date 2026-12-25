<div align="center">

# AGY Quota Ring (`agy-quota-pill`)

**Antigravity 聊天栏极简双弧额度圆环与独立多账号管理插件**

[![Version](https://img.shields.io/badge/version-1.8.2-2563eb.svg)](./package.json)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0ea5e9.svg)](#环境要求)
[![Node](https://img.shields.io/badge/node-%3E%3D22.0.0-16a34a.svg)](#环境要求)
[![Dependencies](https://img.shields.io/badge/npm%20dependencies-0-10b981.svg)](#目录结构)
[![License: MIT](https://img.shields.io/badge/license-MIT-f59e0b.svg)](./LICENSE)

**简体中文** · [English](./README.en.md)

</div>

---

`AGY Quota Ring` 直接嵌入 Antigravity 聊天输入框底部，用一枚克制的双弧圆环实时呈现 **5 小时窗口额度** 与 **7 天周额度**，点开即可查看细粒度上下文占用、吞吐速率、双模型池额度，并内置完全独立的多账号管理与免关窗热切能力——**零外部 npm 依赖，不依赖第三方闭源切号器**。

## 界面预览

> 以下预览图由真实插件界面注入示例数据渲染，不含真实账号信息。

<p align="center">
  <img src="./docs/preview-popover.png" alt="AGY Quota Ring 双弧圆环与悬浮详情卡" width="440" />
</p>

<p align="center">
  <em>输入框底部双弧圆环 · 10 类细粒度上下文条 · Gemini / Claude 切换卡片 · 快捷切号与热切开关</em>
</p>

<p align="center">
  <img src="./docs/preview-drawer.png" alt="AGY 账号管理侧边抽屉" width="680" />
</p>

<p align="center">
  <em>侧边栏账号管理抽屉 · 套餐档位识别（U20x / U5x / PRO / TEAM）· 双池配额对比 · 图形化 OAuth 登录</em>
</p>

---

## 核心特性

- **极简双弧圆环**：上半弧显示 5 小时额度（蓝）、下半弧显示 7 天周额度（绿），低余量自动切换橙/红预警；同时覆盖主会话、新会话、侧边栏与子代理聊天框。
- **实时上下文与性能遥测**：直连本机 LanguageServer，呈现上下文使用率、10 类细分占比条（系统提示 / 规则 / 技能 / MCP / 工具定义 / 压缩摘要 / 用户输入 / AI 回复 / 工具输出 / 其他）、当前模型、TTFT、吞吐速率与缓存命中率；当前活跃账号每 5 分钟自动强制刷新一次最新额度，点开圆环立即触发刷新。
- **双池卡片与精准档位识别**：点击额度卡片即可在 `Gemini` 与 `Claude / GPT` 之间切换；自动识别 `FREE`、`PRO`、`U5x`、`U20x`、`TEAM`、`TEAM+` 档位。
- **独立官方 `agy` 隔离引擎**：刷新额度、续期与图形化 OAuth 登录（`agy login --no-browser`）全部在隔离数据目录下调用官方 `agy` CLI，不干扰当前桌面登录态。
- **快捷切号与免关窗热切**：支持在圆环弹窗和侧边抽屉一键切号；开启实验性「免关窗热切」后，仅重启主窗口直属 `language_server.exe` 并回读新旧 PID 回执（典型耗时约 3–5 秒）；常规重启切号在检测到多个主窗口时会先弹出确认。
- **系统凭据保险库**：所有敏感 OAuth 令牌加密存放在 Windows 凭据管理器（`agy-quota-pill:account:<id>`），`~/.antigravity_tools/accounts/*.json` 仅保留展示元数据与额度缓存，首次运行自动完成回读校验迁移。
- **无损自动配置快捷方式**：守护进程启动时检查桌面与开始菜单的 `Antigravity.exe` 快捷方式，仅在缺少调试端口参数时补齐 `--remote-debugging-port=0`，卸载时可一键精准还原。

---

## 工作原理

```text
Antigravity 桌面页面 (Shadow DOM 圆环 + 侧边抽屉)
        │  ▲  本机 CDP (校验主框架与可信执行上下文)
        ▼  │
sidecars/daemon/main.mjs  (零依赖 Node.js 守护进程)
  ├── 遥测读取   ──► 页面内 LanguageServer / CloudCodeService (纯本地)
  ├── 刷新/登录  ──► 隔离环境调用官方 agy CLI (不碰桌面登录态)
  ├── 令牌存储   ──► Windows 凭据管理器 (agy-quota-pill:account:<id>)
  └── 原子切号   ──► 双通道路由写入桌面凭据槽 ──► 免关窗热切 / 脱离进程组重启
```

---

## 环境要求

| 依赖项 | 最低要求 | 说明 |
| --- | --- | --- |
| **操作系统** | Windows 10 / 11 | 依赖 Windows 凭据管理器与 PowerShell |
| **Node.js** | `>= 22.0.0` | 零外部 npm 依赖，使用内置模块运行 |
| **Antigravity Desktop** | 桌面客户端 | 需以 `--remote-debugging-port` 启动（部署后自动补齐快捷方式） |
| **官方 `agy` CLI** | `>= 1.5.22`（OAuth 登录需 `>= 1.5.28`） | 默认查找 `%LOCALAPPDATA%\agy\bin\agy.exe` 或系统 `PATH` |

---

## 快速开始

### 1. 获取源码并部署

```bash
git clone https://github.com/Ammannw/agy-quota-pill.git
cd agy-quota-pill
npm run deploy
```

`npm run deploy` 会自动完成以下工作：
1. 将运行时文件复制到 `%USERPROFILE%\.gemini\config\plugins\agy-quota-pill`；
2. 清理历史废弃文件；
3. 拉起（或热重载）后台守护进程，并自动为桌面/开始菜单中的 `Antigravity.exe` 快捷方式无损补齐 `--remote-debugging-port=0`。

> 若只想复制文件、不立即启动守护进程，可执行 `node scripts/deploy-plugin.mjs --no-start`。

### 2. 重启 Antigravity（仅首次）

完全退出 Antigravity 并通过桌面或开始菜单快捷方式重新打开。加载完成后：
- 聊天输入框底部会出现 **双弧额度圆环**；
- 左侧顶栏搜索旁会出现 **账号管理抽屉入口**。

---

## 安全与隐私设计

- **无任何第三方服务器**：所有网络与本地交互仅面向本机 Antigravity 调试端口、本机 LanguageServer 与官方 `agy` CLI。
- **令牌与明文配置隔离**：`access_token`、`refresh_token`、`id_token` 均以系统加密凭据保存在 Windows 凭据管理器，与官方桌面凭据槽位严格隔离；写入与删除前均有前缀白名单和回读校验。
- **日志自动脱敏**：写入 `switch.log` 与错误提示前，自动擦除 OAuth 令牌、JWT 与敏感键值。
- **受控 CDP 通信**：只附加通过页面特征校验的本机 Antigravity 窗口，仅在主框架与执行上下文校验通过后才放行 RPC 调用，前端零 `innerHTML` / `outerHTML`。
- **事务式删号与持久化拦截**：删号执行「暂存重命名 → 原子写索引 → 清理暂存 → 删除凭据」，中途失败自动回滚；已删邮箱写入 `~/.antigravity_tools/.suppressed-emails.json`，重启后不会自动回导。

---

## 常用维护命令

```bash
# 查看守护进程、已注入页面与快捷方式修补状态
npm run status

# 运行内置自动化测试（含真实 Windows 凭据读写与快捷方式回环测试）
npm test

# 手动补齐快捷方式调试参数
node sidecars/daemon/main.mjs --ensure-shortcuts

# 立即从当前页面移除圆环与抽屉（不卸载文件）
node sidecars/daemon/main.mjs --remove
```

---

## 卸载与还原

1. 还原由本插件修补过的快捷方式（仅撤回本插件记录过的条目，不影响其他工具或手动配置）：

```bash
node sidecars/daemon/main.mjs --restore-shortcuts
```

2. 移除页面注入并停止后台进程：

```bash
node sidecars/daemon/main.mjs --remove
```

3. 删除部署目录 `%USERPROFILE%\.gemini\config\plugins\agy-quota-pill`。
4. （可选）如需一并清空本地展示缓存与凭据，可删除 `%USERPROFILE%\.antigravity_tools`，并在「Windows 凭据管理器 → Windows 凭据」中删除前缀为 `agy-quota-pill:account:` 的条目。

---

## 常见问题

<details>
<summary><strong>为什么需要 <code>--remote-debugging-port=0</code>？</strong></summary>

Antigravity 桌面端目前不提供直接往聊天输入框注入 UI 的官方接口。通过仅监听本机回环地址的随机调试端口（`=0`），守护进程可以在不修改客户端安装文件的前提下把 Shadow DOM 圆环与抽屉挂载到页面上；卸载时运行 `--restore-shortcuts` 即可完整还原快捷方式。
</details>

<details>
<summary><strong>「免关窗热切」和默认「重启切号」有什么区别？</strong></summary>

- **免关窗热切（实验）**：写入新账号凭据后，只重启当前主窗口直属的 `language_server.exe` 子进程，不关闭桌面窗口，约 3–5 秒生效；如检测到多窗口同时拥有语言服务或未找到匹配进程，会自动中止并回显原因。
- **默认重启切号**：写入凭据后脱离进程组重启 Antigravity 窗口，兼容性最高；若同时打开多个窗口，切换前会要求二次确认。
</details>

<details>
<summary><strong>支持 macOS 或 Linux 吗？</strong></summary>

当前版本专注 Windows 10/11（凭据库基于 Windows Credential Manager，进程热切与快捷方式修补依赖 PowerShell）。欢迎有需求的开发者提 Issue 或 PR 扩展 Keychain / libsecret 适配。
</details>

---

## 目录结构

```text
agy-quota-pill/
├── docs/                      # README 展示参考图（示例数据）
├── scripts/
│   └── deploy-plugin.mjs      # 一键部署、清理旧文件与重载守护进程
├── sidecars/daemon/
│   ├── main.mjs               # 后台守护进程与 CDP RPC 分发
│   └── sidecar.json           # Antigravity sidecar 托管声明
├── src/
│   ├── account-store.mjs      # 账号索引、排序、事务删号与持久化拦截名单
│   ├── agy-cli.mjs            # 官方 agy CLI 隔离刷新、续期与 OAuth 登录
│   ├── agy-switch-bridge.mjs  # 多账号调度、快速切号与实时额度同步桥接
│   ├── cdp-client.mjs         # 受控本机 CDP 会话与主框架/上下文校验
│   ├── client-drawer.js       # 侧边栏图形化账号管理与添加抽屉
│   ├── client-widget.js       # 双弧圆环、悬浮详情卡与细粒度上下文条
│   ├── detached-switch.mjs    # 脱离 Job Object 重启与免关窗热切工人脚本
│   ├── live-sync.mjs          # 双通道路由原子切号与桌面凭据同步
│   ├── shortcut-guard.mjs     # 快捷方式 CDP 参数无损补齐与还原
│   ├── tier-resolver.mjs      # 套餐档位识别与本地缓存
│   └── token-vault.mjs        # Windows 凭据管理器保险库与批量读写
├── test/
│   └── run-tests.mjs          # 零依赖自动化测试套件
├── LICENSE
├── package.json
└── plugin.json
```

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源 © 2026 [Ammannw](https://github.com/Ammannw)。
