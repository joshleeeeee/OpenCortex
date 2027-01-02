# OpenCortex 技术架构文档

## 1. 系统整体架构

```mermaid
flowchart TB
    subgraph PC["PC 本地主机（常驻单文件 Go 服务）"]
        API["Go HTTP/REST 服务 (Gin)"]
        WEBUI["go:embed 前端静态资源"]
        FS["本地明文存储\nnotes/*.md | mindmaps/*.json\nassets/originals/ | assets/thumbs/"]
        DB["SQLite (WAL + FTS5)\nTODO/日程 | 全文索引 | 资源元数据"]
        IMG["缩略图生成 & 视频 Range 流"]
        API --> FS
        API --> DB
        API --> IMG
        API --> WEBUI
    end

    subgraph WEB["PC 浏览器"]
        ReactPC["React + TypeScript + Vite\n(桌面端布局)"]
    end

    subgraph ANDROID["安卓手机 (Capacitor 6 APK)"]
        ReactMob["同一套 React + TS 前端\n(移动端响应式布局)"]
        LocalDB["本地离线缓存\n(Capacitor SQLite / IndexedDB)"]
        Alarm["原生精准提醒\n(@capacitor/local-notifications)"]
        Widget["原生 Kotlin 桌面小组件\n(Jetpack Glance)"]
        ReactMob <--> LocalDB
        ReactMob --> Alarm
        LocalDB <--> Widget
    end

    ReactPC <-->|"localhost HTTP"| API
    ReactMob <-->|"LAN / Tailscale + Token"| API
```

---

### 1.1 业务模块和依赖方向

服务端采用模块化单体。Todo、Notes 和 Mindmap 的模型与用例在各自的 `application` 包中。HTTP Handler 解析请求、调用用例并映射响应。应用层定义自己需要的接口，外层适配器负责实现。

| 用例 | 应用层依赖 | 实现和约束 |
| --- | --- | --- |
| 任务管理与同步 | `todo/application.Repository` | `todo/sqlite` 将清单软删除与任务迁移放在同一事务中。同步按更新时间合并，过期更新不能覆盖子任务。 |
| Markdown 笔记 | `document.Files` 和 `notes/application.Index` | `storage.Files` 保存原文，`notes.NewIndex` 提供 SQLite FTS5 索引。文件和索引分开写入，索引失败后可重新索引。 |
| 导图编辑与 XMind 导入导出 | `document.Files` 和 `mindmap/application.AssetStore` | `api.mapAssets` 将资源元数据映射为导图所需的引用。桌面端和 HTTP 入口共用导入用例。 |
| 媒体资源 | `assets/local.Store` | 本地存储实现负责去重、缩略图、统计与回收。HTTP 入口负责 multipart 和 Range 响应。 |

`server/internal/api/vault.go` 负责组装模块。每个已打开的 Vault 拥有独立的数据库连接池、路由和服务。切换时新请求使用新 Vault，已开始的请求和桌面操作保留原 Vault，最后一个引用释放后关闭旧连接池。

Web 的 Todo 页面负责渲染、菜单和键盘交互。`useTodoWorkspace` 负责加载数据、筛选、任务编辑和清单操作，网络请求由 `services/todoApi.ts` 发送。

在 `server` 下运行 `go test ./...` 可执行应用层依赖检查、内存用例测试和集成测试。新增用例时，先在应用层定义输入、结果和存储需求，再在外层接入具体实现。

## 2. 技术选型

| 层级 | 选型方案 | 说明 |
| :--- | :--- | :--- |
| **PC 后端** | Go 1.22+ / Gin | 编译为单文件二进制（`go:embed` 内嵌前端），低内存常驻，零环境依赖。 |
| **数据库** | SQLite（`modernc.org/sqlite`） | 纯 Go 免 CGO，开启 WAL 模式与外键约束，使用 FTS5 实现全文搜索。 |
| **前端框架** | React 18 + TypeScript + Vite + Tailwind CSS + Zustand | 一套代码适配 PC 网页与安卓端，构建产物可直接嵌入 Go 二进制。 |
| **Markdown 编辑器（规划）** | Vditor（IR 模式）或 CodeMirror 6 | 支持行内即时渲染，不锁定源码。 |
| **思维导图引擎（规划）** | `simple-mind-map` + 灯箱组件 | 支持多布局、快捷键、拖拽以及 `.xmind` 导入导出。 |
| **日历与时间轴（规划）** | FullCalendar / `react-big-calendar` | 支持月/周/日时间轴视图与拖拽排程。 |
| **安卓壳** | Capacitor 6 | 复用 95% Web UI，补齐原生通知与桌面小组件能力。 |
| **安卓原生增强（规划）** | `@capacitor/local-notifications` + Kotlin Jetpack Glance | 系统级精准离线闹钟（`SCHEDULE_EXACT_ALARM`）与今日待办桌面小组件。 |

---

## 3. 本地数据目录（`vault/`）

```text
vault/
├── notes/                     # Markdown 笔记根目录（与左侧文件夹树一一对应）
├── mindmaps/                  # 思维导图主文件目录（*.mm.json）
├── assets/                    # 全局无损媒体资源库（按 SHA-256 去重）
│   ├── originals/             # 100% 无损原图 & 原视频（如 ab/ab12cd34...png）
│   └── thumbs/                # 自动生成的高清缩略图（WebP，如 ab/ab12cd34...webp）
└── data/
    └── vault.db               # SQLite 数据库（TODO/日程、同步游标、FTS5 全文索引）
```

---

## 4. SQLite 核心表结构

- `notes_index`（FTS5 虚表）：`path`, `title`, `content`, `mtime`
- `todo_lists`：`id`, `name`, `color`, `sort_order`, `updated_at`, `deleted_at`
- `todos`：`id`, `list_id`, `title`, `notes`, `priority`, `status`, `due_at`, `start_at`, `end_at`, `rrule`, `remind_at`, `updated_at`, `deleted_at`
- `todo_subtasks`：`id`, `todo_id`, `title`, `completed`, `sort_order`
- `assets_meta`：`hash` (PK), `orig_name`, `mime_type`, `size`, `width`, `height`, `created_at`

初始化脚本见 `server/internal/storage/sqlite.go`。

---

## 5. 关键技术链路

### 5.1 思维导图无损图片分级加载
1. 图片上传至 `POST /api/assets/upload` 后，后端计算 SHA-256 去重，**原图无损写入** `assets/originals/`。
2. 同步或异步生成最长边 800px 的 WebP 缩略图写入 `assets/thumbs/`。
3. 导图画布节点默认加载 `/api/assets/{hash}?type=thumb`，点击图片弹出灯箱时加载 `/api/assets/{hash}?type=original`。

### 5.2 本地大视频流式播放
- `GET /api/assets/{hash}?type=original` 使用 Go 标准库 `http.ServeContent`，原生支持 **HTTP Range Requests（206 Partial Content）**，支持任意拖动进度条。

### 5.3 `.xmind` 导入与导出
- 导入时解压 `.xmind`（ZIP），兼容 `content.json`（XMind 2020+/Zen）和 `content.xml`（旧版），提取 `resources/` 内图片写入 `assets/originals/` 并替换为 `assetHash`。
- 导出时逆向组装 JSON 与原图资源并打包为标准 `.xmind`。

### 5.4 安卓离线提醒与桌面小组件同步
- 前端每次同步 TODO 后将快照写入原生可读存储，刷新未来 7 天内有 `remind_at` 的系统精准闹钟，并广播刷新 Glance Widget。
- 桌面小组件内勾选完成任务时写入本地待同步队列，App 启动或联网后推送至 PC。

---

## 6. REST API 规划

- **系统与鉴权**
  - `GET /api/health`（免鉴权健康检查）
  - `POST /api/auth/verify`（校验配对 Token）
- **Markdown（`/api/notes`）**
  - `GET /api/notes/tree`
  - `GET / PUT / POST / DELETE /api/notes/file?path=...`
  - `GET /api/notes/search?q=...`
- **思维导图（`/api/mindmaps`）**
  - `GET /api/mindmaps`
  - `GET / PUT / DELETE /api/mindmaps/:id`
  - `POST /api/mindmaps/import-xmind`
  - `GET /api/mindmaps/:id/export-xmind`
- **日程与 TODO（`/api/todos`）**
  - `GET /api/todos/sync?since=<timestamp>`
  - `POST /api/todos/sync`
- **媒体资源（`/api/assets`）**
  - `POST /api/assets/upload`
  - `GET /api/assets/:hash?type=thumb|original`

---

## 7. 未来 AI 扩展点（`server/internal/module/ai`）

为未来接入本地模型（如 Ollama）或 BYOK API 预留独立模块，保持核心功能零 AI 依赖：
- Markdown 总结、润色与问答
- 基于向量索引的语义检索
- 笔记内容一键草拟思维导图 JSON
- 自然语言快速创建 TODO / 日程

详见 `server/internal/module/ai/README.md`。
