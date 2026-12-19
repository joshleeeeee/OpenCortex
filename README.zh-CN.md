# OpenCortex

[English](./README.md) | [简体中文](./README.zh-CN.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Go](https://img.shields.io/badge/Go-1.22+-00ADD8?logo=go&logoColor=white)](./server/go.mod)
[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)](./web/package.json)
[![Capacitor](https://img.shields.io/badge/Capacitor-6-119EFF?logo=capacitor&logoColor=white)](./web/capacitor.config.ts)

**OpenCortex** 是一款面向个人的本地优先（Local-First）效率工作台，追求简洁、流畅与完全的数据自主权。它在一个轻量应用壳内集成三个完全独立的模块：

1. **Markdown 笔记**：类 Obsidian 实时预览编辑、多级目录树、基于 SQLite FTS5 的全文搜索，以及本地无损图片/视频内嵌播放。
2. **思维导图**：自研快速 JSON 主格式，兼容 `.xmind` 导入/导出；支持无损图片分级加载（画布显示高清缩略图防卡顿，点击弹窗查看 100% 原始无损大图）。
3. **日程表与 TODOLIST**：类滴答清单的清单分类、优先级、子任务、重复规则（RRULE）、月/周/日时间轴视图；安卓端支持离线缓存、系统级精准闹钟提醒与原生桌面小组件。

> 所有笔记、导图、无损原图和视频都保存在你自己的 PC 本地目录（`vault/`）中；安卓手机通过局域网或 Tailscale 按需连接使用。

## 整体架构

```text
PC 本地主机（单个 Go 可执行文件 + go:embed）
  ├── 本地明文 vault/（notes/*.md、mindmaps/*.json、assets/originals/、assets/thumbs/、data/vault.db）
  ├── HTTP/REST API + 视频 HTTP Range 流服务 + FTS5 全文检索
  └── 内嵌 React/TS 前端界面（PC 浏览器直接访问）

安卓 App（Capacitor 6 APK）
  ├── 复用同一套 React/TS 响应式前端（95% 代码共用）
  ├── 本地离线 TODO / 日程缓存（Last-Write-Wins 增量同步）
  ├── 离线精准闹钟提醒（@capacitor/local-notifications）
  └── 原生桌面小组件（Kotlin / Jetpack Glance）
```

完整文档请查看 [docs/PRD.md](./docs/PRD.md) 与 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)。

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
│       ├── components/       # 响应式外壳（PC 侧栏 / 移动端底部 Tab）
│       ├── features/         # 三个独立模块：notes、mindmap、todo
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
- [ ] **Phase 1**：Go 后端 Vault API + Markdown 实时预览、FTS5 搜索、无损图片与 Range 视频播放
- [ ] **Phase 2**：思维导图编辑器（`simple-mind-map`）、缩略图/原图灯箱流水线、`.xmind` 导入/导出
- [ ] **Phase 3**：日程表与 TODOLIST、RRULE 重复规则、时间轴拖拽、增量 `/sync` API
- [ ] **Phase 4**：安卓 Capacitor 打包、离线缓存、精准闹钟提醒与 Kotlin Glance 桌面小组件
- [ ] **Future（`module/ai`）**：预留可选本地/BYOK AI 扩展（总结、语义检索、笔记转导图等）

## 参与贡献

欢迎提交 Issue 与 PR！请先阅读 [CONTRIBUTING.md](./CONTRIBUTING.md) 与 [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)。

## 安全说明

OpenCortex 主要面向本地、局域网或 Tailscale 环境使用，网络暴露前请阅读 [SECURITY.md](./SECURITY.md)。

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
