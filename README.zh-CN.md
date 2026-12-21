# OpenCortex

[English](./README.md) | [简体中文](./README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Go](https://img.shields.io/badge/Go-1.22+-00ADD8?logo=go&logoColor=white)](./server/go.mod)
[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)](./web/package.json)
[![Capacitor](https://img.shields.io/badge/Capacitor-6-119EFF?logo=capacitor&logoColor=white)](./web/capacitor.config.ts)

**OpenCortex** 是一款面向个人的本地优先（Local-First）效率工作台，追求简洁、流畅与完全的数据自主权。它在一个轻量应用壳内集成三个完全独立的模块：

1. **Markdown 笔记**：类 Obsidian 实时预览编辑（CodeMirror 6）、Mermaid 图表渲染、多级目录树、基于 SQLite FTS5 的全文搜索，以及本地无损图片/视频内嵌播放。
2. **思维导图**：自研画布引擎与 `.mm.json` 主格式，兼容 `.xmind` 导入/导出；支持画布主题、分组框与 XMind 标记、KaTeX 公式编辑、节点内代码块（Lezer 高亮 + 5 套配色主题），以及无损图片分级加载（画布 800px 缩略图防卡顿，灯箱查看 100% 原图）。
3. **日程表与 TODOLIST**：清单与收集箱、优先级、子任务、重复规则（RRULE）、macOS 风格日/周/月视图（24 小时时间轴、15 分钟吸附拖拽/缩放、双击就地编辑、快捷键删除）、`/api/todos/sync` 增量同步；后续安卓端支持离线缓存、系统级精准闹钟提醒与原生桌面小组件。

> **全局体验**：支持中英双语界面、浅色 / 深色 / 纯黑 OLED 主题、全局自定义右键菜单、统一下拉框组件以及刷新后状态记忆。所有笔记、导图、无损原图和视频都保存在你自己的 PC 本地目录（`vault/`）中；安卓手机通过局域网或 Tailscale 按需连接使用。

## 整体架构

```text
PC 本地主机（单个 Go 可执行文件 + go:embed）
  ├── 本地明文 vault/（notes/*.md、mindmaps/*.mm.json、assets/originals/、assets/thumbs/、data/vault.db）
  ├── HTTP/REST API + 视频 HTTP Range 流服务 + FTS5 全文检索
  └── 内嵌 React/TS 前端界面（PC 浏览器直接访问）

安卓 App（Capacitor 6 APK）
  ├── 复用同一套 React/TS 响应式前端（95% 代码共用）
  ├── 本地离线 TODO / 日程缓存（Last-Write-Wins 增量同步）
  ├── 离线精准闹钟提醒（@capacitor/local-notifications）
  └── 原生桌面小组件（Kotlin / Jetpack Glance）
```

完整文档请查看 [docs/PRD.md](./docs/PRD.md) 与 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)。

## 文档与资源存储设计

所有用户数据统一保存在本地明文目录 `vault/` 中：

```text
vault/
├── notes/                              # 明文 .md 笔记（保留原始文件夹层级）
├── mindmaps/                           # 明文 .mm.json 导图（保留原始文件夹层级）
├── assets/
│   ├── originals/<hash[:2]>/<sha256><ext>  # 无损原图 / 原视频（SHA-256 内容寻址去重）
│   └── thumbs/                         # 光栅图缩略图（最大边 800px，画布流畅渲染用）
└── data/
    └── vault.db                        # SQLite（WAL）：FTS5 索引、资源元数据、TODO/日程
```

- **Markdown 笔记（`vault/notes/*.md`）**：按真实文件夹层级保存为明文 `.md`，任何外部编辑器（如 Obsidian、VS Code）都可直接打开或备份；全文搜索由 SQLite FTS5 `notes_index` 虚表（`unicode61`）提供。
- **思维导图（`vault/mindmaps/*.mm.json`）**：明文 JSON 存储，图片仅通过 `assetHash` 引用（避免 Base64 膨胀）；导入 `.xmind` 时自动解压提取图片写入资源库，导出 `.xmind` 时按 `assetHash` 读回无损原图重新打包。
- **图片与视频资源（`vault/assets/`）**：上传时流式计算 SHA-256 实现内容寻址去重，原文件无损存于 `assets/originals/<hash[:2]>/<sha256><ext>`；光栅图自动生成最大边 800px 缩略图存于 `assets/thumbs/`（画布加载缩略图，灯箱查看 100% 原图）；视频通过 HTTP Range 流式输出；元数据记在 `assets_meta` 表，并可通过 `POST /api/assets/gc` 扫描 `.md` 与 `.mm.json` 引用清理孤儿文件。
- **日程与 TODO（`vault/data/vault.db`）**：在 SQLite（启用 WAL 与外键约束）中通过 `todo_lists`、`todos`、`todo_subtasks` 三张表存储，带 `updated_at` 与 `deleted_at` 软删除墓碑，支持 `/api/todos/sync` Last-Write-Wins 增量同步。

## 目录结构

```text
opencortex/
├── .github/                  # CI 工作流、Issue 与 PR 模板
├── docs/                     # PRD 与技术架构文档
├── scripts/                  # 构建脚本（含 Windows PowerShell）
├── server/                   # Go 后端（Gin + 纯 Go SQLite + go:embed）
│   ├── cmd/opencortex/       # 程序入口
│   └── internal/
│       ├── api/              # 路由与中间件（CORS、Bearer Token 鉴权）
│       ├── config/           # 命令行参数 / 环境变量配置
│       ├── module/           # 独立业务模块：notes、mindmap、todo、assets、ai（预留）
│       ├── storage/          # SQLite WAL + FTS5 表结构初始化
│       └── webui/            # 前端构建产物 go:embed 嵌入目录
├── web/                      # React + TypeScript + Vite + Tailwind + Capacitor
│   └── src/
│       ├── components/       # 共享外壳、全局自定义右键菜单、统一 Select 下拉框
│       ├── features/         # 三个独立模块：notes、mindmap、todo
│       ├── i18n/             # 中英双语文案字典
│       ├── services/         # API 客户端（支持 LAN/Tailscale 地址与 Token）
│       └── stores/           # Zustand 全局状态
├── Dockerfile                # 多阶段镜像构建
├── docker-compose.yml        # 可选 NAS / 家庭服务器部署
└── Makefile                  # 开发、构建、测试与清理命令
```

## 快速开始

### 环境依赖
- **Go 1.22+**（采用纯 Go 驱动 `modernc.org/sqlite`，无需 CGO）
- **Node.js 20+** 与 `npm`
- 可选：**Android Studio**（用于构建安卓 Capacitor APK）

### 开发模式

开启两个终端分别启动后端与前端热重载：

```bash
# 终端 1：Go 后端（默认监听 :8090）
cd server
go mod tidy
go run ./cmd/opencortex

# 终端 2：React 前端（自动代理 /api -> http://localhost:8090）
cd web
npm install
npm run dev
```

浏览器访问 `http://localhost:5173`。

### 单文件打包发布

构建前端、同步到 `server/internal/webui/dist` 并编译为单个可执行文件：

```bash
# Linux / macOS
make build

# Windows (PowerShell)
./scripts/build.ps1
```

运行生成的可执行文件：

```bash
./opencortex --port 8090 --vault ./vault --token your-secret-token
```

### Docker 部署（可选）

```bash
docker compose up -d --build
```

数据持久化在 `./vault`（挂载到容器 `/data/vault`）。

## 路线图

- [x] **Phase 0**：开源 Monorepo 工程骨架、PRD、架构文档、CI 与 Docker 配置
- [x] **Phase 1**：Go 后端 Vault API + Markdown 实时预览（CodeMirror 6 + Mermaid）、FTS5 搜索、无损图片与 Range 视频播放、中英双语、浅色/深色/纯黑 OLED 主题
- [x] **Phase 2**：自研思维导图画布引擎（`.mm.json`）、`.xmind` 导入/导出、画布主题、分组框与标记、KaTeX 公式、节点内代码块（Lezer）与缩略图/原图灯箱流水线
- [x] **Phase 3**：日程表与 TODOLIST、RRULE 重复规则、macOS 风格日/周/月时间轴拖拽/缩放/就地编辑/快捷键、全局右键菜单、统一 Select 组件与增量 `/api/todos/sync` API
- [ ] **Phase 4**：安卓 Capacitor 打包、离线缓存、精准闹钟提醒与 Kotlin Glance 桌面小组件
- [ ] **Future（`module/ai`）**：预留可选本地/BYOK AI 扩展（总结、语义检索、笔记转导图等）

## 参与贡献

欢迎提交 Issue 与 PR！请先阅读 [CONTRIBUTING.md](./CONTRIBUTING.md) 与 [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)。

## 安全说明

OpenCortex 主要面向本地、局域网或 Tailscale 环境使用，网络暴露前请阅读 [SECURITY.md](./SECURITY.md)。

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
