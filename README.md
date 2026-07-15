# OcrPlane

一个基于 [MineRU](https://github.com/opendatalab/MinerU) 的 OCR 文档解析服务，提供 Web 界面和 REST API，支持 PDF、图片等多种格式的文档识别与结构化提取。

## 功能特性

- 📄 **多格式支持**：PDF、PNG、JPG、JPEG、JP2、WebP、TIFF、BMP、GIF、DOCX、PPTX、XLSX
- 🚀 **异步 & 同步接口**：支持提交任务后轮询结果，也支持直接同步等待
- 👤 **用户工作台**：普通用户可通过 Web 上传识别、查看自己的识别记录，并按 API Key 查看调用量与历史
- 🛡️ **管理员控制台**：统一管理用户角色与封禁状态、全站 API Key、识别任务、MineRU 配置、注册与 Key 配额
- 🔁 **文件去重缓存**：相同文件（SHA-256 哈希）自动复用已有结果，无需重复解析
- 📐 **公式 & 表格识别**：可开关的公式、表格结构化提取
- 📝 **Markdown 输出**：结果以 Markdown 格式返回，提取图片落盘并通过鉴权 URL 提供
- 📚 **OpenAPI 文档**：内置 Scalar API Reference 与 OpenAPI JSON
- 🗄️ **SQLite 持久化**：基于 Bun SQLite，任务记录持久存储

## 技术栈

| 层次 | 技术 |
|------|------|
| 运行时 | [Bun](https://bun.sh) |
| 后端框架 | [Hono](https://hono.dev) + Zod OpenAPI |
| 数据库 | Bun SQLite (WAL 模式) |
| PDF 渲染 | [pdf-lib](https://pdf-lib.js.org) |
| 图像处理 | [Sharp](https://sharp.pixelplumbing.com) |
| 前端 | React 19 + Vite + Tailwind CSS v4 |
| 容器化 | Docker + Docker Compose |

## 开发

### 测试

```bash
# 运行全部测试（server + web）
bun run test

# 仅运行后端测试
bun test --cwd packages/server

# 仅运行前端测试
bun run --cwd packages/web test
```

后端测试使用 **Bun 内置测试运行器**，测试文件位于 `packages/server/src/*.test.ts`。每次运行前 `test-preload.ts` 会自动隔离测试数据库（`data/test-all.db`）和上传目录（`uploads-test/`），无需手动清理。

| 测试文件 | 覆盖范围 |
|----------|----------|
| `auth.test.ts` | 注册、登录、会话隔离、多用户数据隔离 |
| `apikeys.test.ts` | API Key 创建、撤销、鉴权、归属统计与 Key 级隔离 |
| `admin-management.test.ts` | 管理员用户、全站 Key、角色、封禁与会话失效 |
| `tasks.test.ts` | 上传、任务查询、去重缓存、下载、删除 |

前端测试使用 **Vitest**，测试文件位于 `packages/web/src/**/*.test.tsx`。

### Pre-commit 钩子

项目使用 [Lefthook](https://github.com/evilmartians/lefthook) 管理 Git 钩子，每次 `git commit` 前自动并行执行：

| 检查 | 命令 | 说明 |
|------|------|------|
| lint | `biome check --write` | 仅对暂存的 `.ts`/`.tsx` 文件格式化 |
| typecheck | `bun run typecheck` | 全量 TypeScript 类型检查 |
| test | `bun run test` | 全部测试必须通过 |

首次克隆后执行一次即可激活钩子：

```bash
bunx lefthook install
```

## 快速开始

### 前置条件

- [Bun](https://bun.sh) >= 1.0
- 一个已部署的 [MineRU](https://github.com/opendatalab/MinerU) 服务（当前已验证 MineRU `3.2.1`、`protocol_version=2`，默认地址 `http://10.0.10.2:8001`）

### 本地开发

```bash
# 克隆项目
git clone <repo-url>
cd OcrPlane

# 安装依赖
bun install

# 配置认证密钥（生产环境必须使用随机值）
cp packages/server/.env.example packages/server/.env
# 编辑 packages/server/.env，至少设置 BETTER_AUTH_SECRET

# 同时启动前端开发服务器与后端服务
bun run dev

# 另开终端创建首个管理员（不会覆盖已存在的普通用户）
bun run admin:create -- admin@example.com 'replace-with-a-strong-password' 'Administrator'

# 将已经注册的普通用户提升为管理员
bun run admin:promote -- user@example.com
```

- 前端开发服务器：`http://localhost:5173`
- 后端 API 服务：`http://localhost:3001`

> 前端在开发模式下通过 Vite 反向代理将 API 请求转发到后端；生产构建后由后端直接托管前端静态文件。

### 仅启动后端

```bash
bun run dev:server
```

### 仅启动前端

```bash
bun run dev:web
```

## 环境变量

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `MINERU_URL` | `http://10.0.10.2:8001` | MineRU 服务地址 |
| `DB_PATH` | `./data/ocr.db` | SQLite 数据库文件路径 |
| `PORT` | `3001` | 后端监听端口 |
| `UPLOAD_DIR` | `./uploads` | 上传文件存储目录 |
| `BETTER_AUTH_SECRET` | 开发环境测试值 | 会话签名密钥；生产环境必须显式设置 |
| `BETTER_AUTH_URL` | `http://localhost:5173` | Better Auth 对外基础地址 |
| `CORS_ORIGIN` | `http://localhost:5173` | 允许携带会话的浏览器来源，多个值用逗号分隔 |

MineRU 地址、识别后端、模型服务地址、默认语言、解析方式、公式/表格/图片分析、上传大小、注册开关和每用户 Key 上限均在管理员控制台中维护。环境变量 `MINERU_URL` 只作为尚未保存系统配置时的初始回退值。

OcrPlane 通过 MineRU `/health` 校验 `protocol_version=2`。识别任务不设置客户端总超时，持续跟随 MineRU 的 `pending → processing → completed / failed` 状态。单次网络请求仍有超时保护，并会对网络错误和服务端 5xx 响应重试。

> MineRU 监听 `0.0.0.0` 或 `::` 时，默认禁用 `*-http-client` 后端及 `server_url`。确需使用远程 OpenAI-compatible 模型服务时，须在可信网络中评估 SSRF 风险后，以 `--allow-public-http-client` 启动 MineRU。

> JP2 文件可上传、识别和下载；源文件预览与旋转依赖浏览器和图像运行库支持，OcrPlane 当前不提供跨平台 JP2 预览。

## API 接口概览

服务启动后可通过以下地址访问 API 文档：

- **Scalar API Reference**：`http://localhost:3001/docs`
- **OpenAPI JSON**：`http://localhost:3001/api/openapi`

### 主要接口

#### 上传并异步解析（Web 界面使用）

```http
POST /upload
Content-Type: multipart/form-data

file=<文件>
```

识别参数由管理员统一配置。返回任务 ID 后，可通过 `GET /tasks/{id}` 轮询结果。

#### 提交解析任务（API 使用）

```http
POST /api/parse
Content-Type: multipart/form-data
Authorization: Bearer mk_xxxxxxxxxxxxxxxx

file=<文件>
start_page_id=0           # 起始页（0-indexed）
end_page_id=5             # 结束页（0-indexed）
```

OCR 引擎参数由管理员统一配置，调用方不能逐请求覆盖 MineRU 地址或识别策略。

#### 同步解析（阻塞等待结果）

```http
POST /api/parse/sync
Content-Type: multipart/form-data
Authorization: Bearer mk_xxxxxxxxxxxxxxxx

file=<文件>
# 其余参数同 /api/parse
```

直接返回解析结果，适合小文件或对延迟不敏感的场景。大文件可能耗时数分钟。

#### 查询任务

```http
GET /tasks/{id}           # 获取任务详情（含 Markdown 结果与内容块）
GET /tasks?page=1&limit=20&source=api   # 分页列表
GET /tasks?status=failed&api_key_id=<key-id>   # 按状态与 Key 筛选
DELETE /tasks/{id}        # 删除任务及上传文件
```

网页登录 Session 可查看当前账号下 Web 与所有 API Key 创建的任务；Bearer API Key 只能查看和操作由该 Key 创建的任务。管理员可在控制台按用户、Key、来源、状态和关键词组合筛选全站任务。已撤销 Key 不能继续鉴权，但其历史归属和用量统计会保留。

#### 获取原始上传文件

```http
GET /files/{filename}
```

### 响应示例

**任务状态枚举**：`pending` → `processing` → `completed` / `failed`

**已完成任务**（`GET /tasks/{id}`）：

```json
{
  "id": "uuid",
  "status": "completed",
  "original_name": "document.pdf",
  "source": "api",
  "api_key": {
    "id": "key-uuid",
    "name": "production-imports",
    "key_prefix": "mk_abcd123...",
    "revoked_at": null
  },
  "result_md": "# 标题\n\n正文内容...",
  "content_list": [
    {
      "type": "text",
      "bbox": [x1, y1, x2, y2],
      "text": "段落内容",
      "page_idx": 0
    }
  ],
  "pages": [
    { "width": 595, "height": 842 }
  ]
}
```

## 项目结构

```
OcrPlane/
├── Dockerfile
├── docker-compose.yml
├── package.json            # Monorepo 根，Bun Workspaces
├── packages/
│   ├── server/             # 后端服务
│   │   ├── index.ts        # 入口：Hono 服务器 + 静态文件服务
│   │   └── src/
│   │       ├── routes/     # 上传、任务、Key、管理员与 OpenAPI 路由
│   │       ├── mineru.ts   # MineRU 调用与手动旋转
│   │       └── db.ts       # SQLite 数据库与预编译语句
│   └── web/                # 前端（React + Vite）
│       └── src/
│           ├── App.tsx
│           ├── pages/      # 各页面组件
│           └── api.ts      # 前端 API 调用封装
└── DOCKER.md               # Docker 部署文档
```

## 文件去重

每次上传文件时都会计算 SHA-256 哈希。若数据库中已存在相同哈希的 `completed` 任务，直接返回缓存结果，不再重复解析。

## 许可证

MIT
