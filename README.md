# TaskFlow

> 一个围绕个人当下规划和下一步行动设计的个人任务工作台。

<p align="center">
  <a href="https://taskflow-duplicate.onrender.com/dashboard"><img src="https://img.shields.io/badge/在线演示-Render-1677ff?style=flat-square" alt="打开 TaskFlow 在线演示"></a>
  <a href="https://github.com/Uonlra/TaskFlow"><img src="https://img.shields.io/badge/GitHub-TaskFlow-181717?logo=github&style=flat-square" alt="GitHub 仓库"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-16a34a?style=flat-square" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white&style=flat-square" alt="Next.js 16">
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white&style=flat-square" alt="React 19">
  <img src="https://img.shields.io/badge/TypeScript-6-3178C6?logo=typescript&logoColor=white&style=flat-square" alt="TypeScript 6">
</p>

TaskFlow 将任务记录、截止风险、进度统计和可恢复筛选汇集到一个轻量工作台中。它面向需要持续处理学习、工作和个人事务的用户：打开页面即可知道今天该做什么、哪些事项即将到期，以及整体推进情况。

**项目主页：** [github.com/Uonlra/TaskFlow](https://github.com/Uonlra/TaskFlow)

- [正式域名](https://www.uta4k.top/)

- [备用域名](https://taskflow-duplicate.onrender.com/dashboard)

## 项目亮点

- TaskFlow 不把任务仅仅当作静态条目。系统会结合截止日期、完成状态和优先级，为今天到期、未来三天到期和逾期任务提供清晰提示；总览、日历和统计页从不同视角帮助用户判断下一步工作重点。

- 任务页与总览页会将关键筛选条件和时间范围同步到 URL。刷新页面、复制链接或在不同页面间往返时，当前工作视图不会丢失，适合将任务列表作为持续使用的工作界面。

- 桌面端提供适合扫描、筛选和批量查看的工作台布局；移动端则收紧信息层级，统一日期切换和快捷筛选操作，让查看今日事项与临近任务保持直接。

- 配置 Appwrite 后，项目提供邮箱认证和真实任务数据同步；没有后端公共配置时，任务状态自动回退至 `localStorage`，便于本地体验和快速演示。

- 浏览器只与 Next.js API Routes 通信，Appwrite API Key 保留在服务端。会话通过 `httpOnly` Cookie 保存，任务表的行级权限限制为当前用户自身数据，从架构上缩小客户端暴露面。

## 功能一览

- 邮箱注册、登录、退出和会话保持
- 创建、编辑、删除、完成及查看任务详情
- 通过关键词、标签、状态、优先级和排序规则定位任务
- 任务快捷筛选：今天、临近截止、未完成、已完成
- 总览统计、完成趋势、状态与标签分布、近期活动
- 逾期、当天到期及未来三天截止提醒
- 日历视图与个人资料设置
- Appwrite 云端数据与 `localStorage` 本地回退

## 架构概览

```mermaid
flowchart LR
  UI["Next.js / React 界面"] --> Store["Zustand 任务状态"]
  UI --> Runtime["浏览器 / Electron 内置页面"]
  Runtime --> API["Next.js API Routes"]
  Runtime -. "桌面端离线" .-> SQLite["SQLCipher SQLite"]
  API --> Session["httpOnly 会话 Cookie"]
  API --> Appwrite["Appwrite 认证与任务数据"]
  Appwrite --> Permissions["当前用户行级权限"]
  Store -. "未配置云端时" .-> Local["localStorage 本地回退"]
```

## 技术栈

| 范畴       | 选型                                                  |
| ---------- | ----------------------------------------------------- |
| 应用框架   | Next.js 16（App Router）、React 19、TypeScript 6      |
| 表单与状态 | React Hook Form、Zod、Zustand                         |
| 数据与认证 | Appwrite、Next.js API Routes、`httpOnly` Cookie       |
| 可视化     | ECharts、anime.js                                     |
| 质量保障   | Vitest、Testing Library、Playwright、ESLint、Prettier |
| 包管理     | pnpm 10.7.0                                           |

## 快速开始

### Windows 桌面端一键配置

将仓库克隆或解压到可写目录，然后在 Windows 10 或 11 x64 的项目根目录运行以下命令。

```powershell
.\setup-windows.cmd
```

脚本会下载项目内的 Node.js 和 Electron，按 `package.json` 安装指定版本的 pnpm，根据锁文件安装依赖，并用 Node.js 验证预编译的 SQLite 模块。首次运行需要联网，可重复运行以复用已有下载。整个过程使用当前用户权限，工具放在 `.taskflow-tools`，无需提前安装 Node.js、pnpm 或 Visual Studio。

在 PowerShell 中使用项目内的 `pnpm.cmd` 检查版本。运行本文后续命令时，也可将开头的 `pnpm` 换成这个入口。

```powershell
.\.taskflow-tools\pnpm.cmd --version
```

配置完成后脚本会退出。需要打开桌面预览时，在项目根目录手动运行以下命令。首次预览会构建内置页面，可以直接在本地工作区创建任务。

```powershell
.\.taskflow-tools\pnpm.cmd desktop:preview
```

如果预览提示 Windows 无法启动 Electron，可在 Windows 事件查看器的 `CodeIntegrity/Operational` 日志中查找提示中运行时路径对应的事件 `3077`。如果策略名为 `VerifiedAndReputableDesktop`，说明被 Windows 智能应用控制拦截，可以使用通过该策略的签名版应用。对于组织管理的其他应用控制策略，请联系设备管理员确认运行要求。

`desktop:pack` 和 `desktop:dist` 会使用项目依赖自带的 Windows x64 SQLite 模块，打包时无需 Visual Studio。以下命令使用一键配置下载的 Electron，分别生成可运行目录和 NSIS 安装包。首次打包时 electron-builder 会下载额外的打包工具。

```powershell
.\.taskflow-tools\pnpm.cmd desktop:pack --config.electronDist=dist/electron-cache
.\.taskflow-tools\pnpm.cmd desktop:dist --config.electronDist=dist/electron-cache
```

### 环境要求

- Node.js 22 或更高版本
- pnpm 10.7.0（建议通过 Corepack 启用）

### 安装与启动

```bash
corepack enable
pnpm install
Copy-Item .env.example .env.local
pnpm dev
```

启动后访问 [http://localhost:3000](http://localhost:3000)。在 PowerShell 中使用上述复制命令；macOS 或 Linux 可改为：

```bash
cp .env.example .env.local
```

### 配置 Appwrite（可选）

将以下值填入 `.env.local`，即可启用真实账户和任务数据：

```dotenv
NEXT_PUBLIC_APPWRITE_ENDPOINT=https://sgp.cloud.appwrite.io/v1
NEXT_PUBLIC_APPWRITE_PROJECT_ID=xxx
APPWRITE_API_KEY=xxx
APPWRITE_DATABASE_ID=xxx
APPWRITE_TASKS_TABLE_ID=xxx
APPWRITE_SESSION_COOKIE_NAME=taskflow-session
NEXT_PUBLIC_SITE_URL=http://localhost:3000
```

`APPWRITE_API_KEY` 仅供服务端使用，绝不能添加 `NEXT_PUBLIC_` 前缀，也不应提交到版本库。未配置 Appwrite 的公开变量时，应用将以本地存储模式运行。

密码找回邮件由 Appwrite 发送。部署时将 `NEXT_PUBLIC_SITE_URL` 设为用户可访问的 HTTPS 站点地址，并在 Appwrite 项目中将该主机名添加为 Web 平台。邮件链接会打开该站点的 `/reset-password`。桌面安装包使用 `NEXT_PUBLIC_API_BASE_URL` 指向的网页找回密码。

使用测试 Appwrite 项目和专用测试账号验收。申请邮件后打开链接、设置新密码，再确认旧密码无法登录、新密码可以登录，且原链接再次使用时提示重新申请。

在 Appwrite 中创建 `tasks` 表后，请启用 Row Security，并确保每条任务仅授予创建者读、更新和删除权限。

### 启用用户自带 DeepSeek API Key

1. 使用已配置的 Appwrite 项目运行 `pnpm appwrite:ensure-deepseek-keys`，把输出的表 ID 配为 `APPWRITE_DEEPSEEK_KEYS_TABLE_ID`。建表使用拥有表和列写入权限的服务端 Key，应用运行时需要该私有表的行读写权限。
2. 用 `node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"` 生成一个独立的服务端密钥，并配置为 `ASSISTANT_KEY_ENCRYPTION_KEY`。同一环境的实例使用同一个值。更换该值后，用户需要重新保存自己的 DeepSeek API Key。
3. 登录网页，在「设置 → AI 助手」填入个人 DeepSeek API Key 并测试连接、保存。之后可从 `/assistant` 使用 DeepSeek，费用计入用户自己的 DeepSeek 账户。

### 使用 AI 助手

- 在「选待办」按标题、今天、已逾期或高优先级筛选，最多勾选 30 项未完成任务。「今天」包含当天计划执行或到期的任务。发送时，助手会重新核对选中任务，只附带标题、状态、优先级和日期。若其中一项已完成或不可访问，请重新选择后手动重试。
- 在「关联任务」可以单独选择任务概况或演进摘要。概况包含描述摘要，演进摘要包含所选范围的进展、分支与成果。任务有两条以上分支时，可直接选择基准分支和对比分支，确认后立即生成对比。日期按显示的时区计算，包含起止当天。
- 常规对话会发送近期对话内容，关联的任务摘要随每次提问附带。「取消关联」停止附带新的任务数据，之前的消息仍属于对话历史。分支对比只发送本次比较问题和所选范围的摘要。
- 「生成任务草稿」会生成可编辑的建议。计划日期表示安排执行的日期，截止日期表示最晚完成日期。逐条点击「保存任务」后才会创建任务。
- 在助手内打开设置并保存 Key，页面会返回原对话。当前标签页使用一次性返回标记，有效期 30 分钟。未发送的输入按账号和对话暂存在当前标签页，任务共享范围需要重新确认。
- 其他标签页修改或删除 Key 后，支持跨标签页通知的浏览器会重新读取配置状态，并取消旧的删除确认。删除 Key 会停用新消息发送，已有对话、草稿和任务保留。
- 发送失败后可以编辑原问题再发送，或手动重试。如果回复因长度限制中断，可以点击「继续生成」。这些操作都会重新请求 DeepSeek，未发出的输入会保留。

### 在 Render 部署网页演示

1. 在 Render 创建 **Web Service**，连接本仓库的 `main` 分支。选择 Node 运行时和 Free 实例，Root Directory 留空。
2. 设置 `NODE_VERSION=22`，使用仓库指定的 pnpm 10.7.0。Build Command 填 `pnpm install --frozen-lockfile --ignore-scripts && pnpm run build`，Start Command 填 `pnpm exec next start -H 0.0.0.0 -p "$PORT"`。这里跳过桌面端安装脚本，仅构建网页。
3. 访客演示可将 Appwrite 变量和 `NEXT_PUBLIC_API_BASE_URL` 留空。需要展示登录和跨设备任务时，按上节配置独立的 Appwrite 测试项目，将 `NEXT_PUBLIC_SITE_URL` 设为演示站的 HTTPS 地址，添加对应的 Web 平台主机名后重新构建部署。
4. 将 Health Check Path 设为 `/api/health`。部署后打开 `/dashboard`，在访客模式创建一条任务，刷新后确认仍可打开任务详情。启用云端后，再用测试账号验证登录和任务读写。

## 常用命令

| 命令                     | 用途                                      |
| ------------------------ | ----------------------------------------- |
| `pnpm dev`               | 启动开发服务器                            |
| `pnpm build`             | 生成生产构建                              |
| `pnpm start`             | 启动生产服务器                            |
| `pnpm lint`              | 执行代码检查                              |
| `pnpm format:check`      | 检查格式                                  |
| `pnpm typecheck`         | 执行 TypeScript 类型检查                  |
| `pnpm test`              | 运行单元与组件测试                        |
| `pnpm test:coverage`     | 生成测试覆盖率                            |
| `pnpm test:e2e:mock`     | 运行 Mock 端到端测试                      |
| `pnpm electron:dev`      | 启动 Next.js 并在 Electron 桌面窗口中打开 |
| `pnpm desktop:web-build` | 构建 Electron 内置的静态页面资源          |
| `pnpm desktop:pack`      | 生成 Windows x64 未安装目录               |
| `pnpm desktop:dist`      | 生成 Windows x64 NSIS 安装包              |

### Electron 桌面端

开发时运行 `pnpm electron:dev`，它会同时启动 Next.js 开发服务器和 Electron 窗口。发布包先运行 `pnpm desktop:web-build`，再运行打包命令；发布包内置静态页面资源，可以在无网络时启动总览、任务、详情、日历、统计和设置页面。

打包版本默认使用 `app://taskflow/` 加载本地页面资源，任务和认证接口仍通过 `https://www.uta4k.top/` 的 Next.js API Routes 访问。设置 `TASKFLOW_WEB_URL` 或 `ELECTRON_START_URL` 可以临时覆盖启动地址。桌面包不会把包含服务端密钥的 Next.js 服务端代码打进客户端。

远程 API 默认允许安装版的 `app://taskflow` 来源携带会话 Cookie。`DESKTOP_ALLOWED_ORIGINS` 可追加其他受信任的开发来源；它不能替代服务端的会话和账户权限校验。

Windows x64 安装包由 electron-builder 生成。安装版启动后会向 GitHub Releases 检查新版本，也可以在设置页手动检查、下载和安装。[桌面更新说明](docs/desktop-auto-update.md)

桌面端默认使用本地工作区，无需注册、登录或联网。任务通过 SQLCipher SQLite 加密保存在 Electron 的 `userData` 目录，随机数据库密钥由 Windows DPAPI 和 Electron `safeStorage` 保护。创建、编辑、完成、删除以及总览、日历和统计均使用本地数据，关闭应用后会恢复。任务页支持导出 JSON 备份，使用「还原备份」保留任务 ID、创建时间和完成时间，使用「导入副本」创建新任务。缺少原始信息的旧版备份支持导入副本。

桌面版自 `2.2.0-beta.3` 起采用手动云同步。在设置中连接账户后，本地编辑会保存到该工作区的待同步队列。联网时点击设置页或标题栏的「立即同步」，即可上传更改并增量拉取云端任务。不同字段的修改会自动合并，同一字段的分歧可在「同步待处理」中核对。设置中可以恢复已处理冲突的历史副本。切换账户后进入对应的独立工作区。[手动云同步说明](docs/manual-cloud-sync.md) · [同步冲突恢复](docs/task-sync-conflicts.md)

部署同步 API 前，运行 `pnpm appwrite:ensure-task-sync-column`（需要具有数据库结构写入权限的 `APPWRITE_API_KEY`）。脚本检查并创建可选 `datetime` 字段 `syncClientUpdatedAt`、`deletedAt` 和 `plannedDate`。字段变为 `available` 后先部署 API，再分发桌面端。执行日以日历日期读写，已有任务的执行日为空。桌面 SQLite 在首次打开时自动升级。旧版同步服务会拒绝含计划日期的新版写入，桌面保留这些待同步修改。

## 质量保障

项目的 GitHub Actions 会在推送和拉取请求中自动执行 lint、格式检查、单元与组件测试、类型检查、生产构建及 Mock E2E 测试。

桌面端补充验证包括：桌面静态页面导出、Electron 主进程脚本语法检查、SQLCipher 本地导入与离线创建 smoke test，以及 `pnpm typecheck`。

## 项目结构

```txt
src/
  app/                  # App Router 页面与 API Routes
  features/             # auth、tasks、dashboard、calendar、settings、stats 等业务域
  shared/               # 跨业务组件、hooks、providers 与工具函数
  styles/               # 全局及页面样式

test/                   # 单元、组件与端到端测试
docs/screenshots/       # README 界面截图
```

## 路由

| 路径                    | 页面                 |
| ----------------------- | -------------------- |
| `/`                     | 应用入口             |
| `/login`、`/register`   | 登录与注册           |
| `/dashboard`            | 任务总览             |
| `/tasks`、`/tasks/[id]` | 任务工作台与任务详情 |
| `/calendar`             | 日历视图             |
| `/stats`                | 统计分析             |
| `/settings`             | 个人设置             |

## 参与贡献

欢迎通过 Issue 报告问题或提出改进建议。提交 Pull Request 前，请确保以下命令均能通过：

```bash
pnpm lint
pnpm format:check
pnpm test
pnpm typecheck
pnpm build
```

请保持提交内容一次一类，并为行为变更补充相应测试。

## 贡献提交

相关提交风格遵循：[约定式提交](https://www.conventionalcommits.org/zh-hans/v1.0.0/)

## 许可证

本项目基于 [MIT License](LICENSE) 开源。
