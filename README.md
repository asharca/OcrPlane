# OcrPlane

一个支持多 OCR Provider 的文档解析服务，提供中英文 Web 界面和 REST API，可通过 [MineRU](https://github.com/opendatalab/MinerU) 或本地 [Unlimited-OCR](https://github.com/baidu/Unlimited-OCR) vLLM 服务完成文档识别与结构化提取。管理员维护各服务连接和默认值，用户可以在每次 Web 上传、全量 Re-OCR 或 API 调用时自由选择 Provider 与模型；旧客户端不传选择参数时继续使用管理员默认值。

## 功能特性

- 🧠 **逐任务多模型选择**：内置 MineRU 与本地 Unlimited-OCR vLLM Provider，Web 与 API 均可逐次选择，默认保持 MineRU 兼容行为
- 📄 **多格式支持**：MineRU 支持 PDF、PNG、JPG、JPEG、JP2、WebP、TIFF、BMP、GIF、DOCX、PPTX、XLSX；Unlimited-OCR 支持 PDF 和常见静态图片
- 🚀 **异步 & 同步接口**：支持提交任务后轮询结果，也支持直接同步等待
- 👤 **中英文用户工作台**：普通用户可选择识别模型、上传文件、查看自己的识别记录，并按 API Key 查看调用量与历史
- 🛡️ **管理员控制台**：统一管理用户角色与封禁状态、全站 API Key、OCR 服务连接、默认模型、注册与 Key 配额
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
| PDF 处理 | [pdf-lib](https://pdf-lib.js.org) + Poppler (`pdftoppm`) |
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
- 一个已部署的 [MineRU](https://github.com/opendatalab/MinerU) 服务（默认 Provider；当前已验证 MineRU `3.2.1`、`protocol_version=2`，默认地址 `http://10.0.10.2:8001`）；或按官方 recipe 部署的本地 [Unlimited-OCR vLLM](https://recipes.vllm.ai/baidu/Unlimited-OCR) 服务
- 使用 Unlimited-OCR 处理 PDF 时需要 Poppler；Docker 镜像已包含 `poppler-utils`，裸机开发环境需自行安装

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
| `UNLIMITED_OCR_URL` | `http://127.0.0.1:8000/v1` | 本地 Unlimited-OCR OpenAI-compatible vLLM 服务地址 |
| `UNLIMITED_OCR_MODEL` | `baidu/Unlimited-OCR` | vLLM 暴露的 Unlimited-OCR 模型名 |
| `UNLIMITED_OCR_API_KEY` | 空 | 可选的 vLLM Bearer Token 兼容回退；管理员控制台保存的密钥优先 |
| `UNLIMITED_OCR_MAX_*` | 见 `.env.example` | PDF、图片、响应大小与并发资源保护；提高上限会增加资源压力 |
| `DB_PATH` | `./data/ocr.db` | SQLite 数据库文件路径 |
| `PORT` | `3001` | 后端监听端口 |
| `UPLOAD_DIR` | `./uploads` | 上传文件存储目录 |
| `BETTER_AUTH_SECRET` | 开发环境测试值 | 会话签名密钥；生产环境必须显式设置 |
| `BETTER_AUTH_URL` | `http://localhost:5173` | Better Auth 对外基础地址 |
| `CORS_ORIGIN` | `http://localhost:5173` | 允许携带会话的浏览器来源，多个值用逗号分隔 |

OCR 服务地址、可用模型默认值、通用识别选项和 Unlimited-OCR Bearer Token 均可由管理员在控制台维护。密钥是 write-only 设置：前端只显示是否已配置，管理 API、普通用户接口、任务和日志均不会回显原文；`UNLIMITED_OCR_API_KEY` 仅作为未保存控制台密钥时的兼容回退。用户只会看到非敏感的 Provider/模型目录，并可逐任务覆盖默认 Provider/模型；endpoint 和服务密钥不能由上传请求覆盖。`MINERU_URL`、`UNLIMITED_OCR_URL` 和 `UNLIMITED_OCR_MODEL` 只用于初始化尚未保存的系统配置；管理员已保存的设置优先，修改环境变量不会覆盖数据库中的设置。

控制台保存的服务密钥使用由 `BETTER_AUTH_SECRET` 派生的 AES-256-GCM 密钥加密，并位于 SQLite 的独立凭据记录中。必须在备份恢复和日常升级中保留同一个 `BETTER_AUTH_SECRET`；更换后需在控制台重新录入 Unlimited-OCR 密钥。删除控制台密钥后，如环境中仍设置了 `UNLIMITED_OCR_API_KEY`，环境回退会继续生效。

OcrPlane 通过 MineRU `/health` 校验 `protocol_version=2`。识别任务不设置客户端总超时，持续跟随 MineRU 的 `pending → processing → completed / failed` 状态。单次网络请求仍有超时保护，并会对网络错误和服务端 5xx 响应重试。

> MineRU 监听 `0.0.0.0` 或 `::` 时，默认禁用 `*-http-client` 后端及 `server_url`。确需使用远程 OpenAI-compatible 模型服务时，须在可信网络中评估 SSRF 风险后，以 `--allow-public-http-client` 启动 MineRU。

> JP2 文件可上传、识别和下载；源文件预览与旋转依赖浏览器和图像运行库支持，OcrPlane 当前不提供跨平台 JP2 预览。

### OCR Provider 能力差异

| 能力 | MineRU | 本地 Unlimited-OCR vLLM |
|------|--------|-------------------------|
| 输入 | PDF、常见图片、XLS/XLSX、DOCX、PPTX | PDF、单页/静态图片；动画 GIF 和多页 TIFF 会明确拒绝 |
| 输出 | Markdown、内容块和坐标信息 | Markdown、由 grounding token 归一化的内容块和坐标信息 |
| 用户逐任务选择 | MineRU backend/model | vLLM 暴露的模型名 |
| 管理设置 | endpoint、默认 backend、语言、解析方式、公式/表格开关 | endpoint、默认模型名 |

vLLM >= 0.25.0 已原生支持 Unlimited-OCR。官方专用镜像是推荐且已验证的部署方式，但不是唯一选择；使用其他包含该原生实现的 vLLM >= 0.25.0 构建时，仍须完整保留[官方 recipe](https://recipes.vllm.ai/baidu/Unlimited-OCR) 的服务端 logits processor、缓存开关和请求端解码参数，不能按普通聊天模型简化。建议使用至少 8 GB 显存的 NVIDIA GPU。专用镜像默认基于 CUDA 13.0，宿主机 NVIDIA 驱动必须兼容；Hopper + CUDA 12.9 可选用官方 `unlimited-ocr-cu129` 镜像。详细部署见 [DOCKER.md](./DOCKER.md#可选部署本地-unlimited-ocr-vllm)。

Apple Silicon Mac 不能运行上述 CUDA 容器。仓库另提供实验性的
`packages/server/src/scripts/unlimited-ocr-mlx-server.py`，可用 MLX-VLM 加载由百度官方
权重在本机转换出的 4-bit 副本，并暴露相同的 OpenAI-compatible API。该路径不是百度
官方部署方案；默认使用单张 1024 视图、关闭动态裁剪来控制 16 GB Mac 的内存峰值，
因此输出质量和 grounding 坐标不保证与官方 BF16/vLLM 一致。安装、转换和启动命令见
[DOCKER.md 的 Apple Silicon 章节](./DOCKER.md#实验性apple-silicon-本机部署非-docker)。

> **当前 PDF 行为**：OcrPlane 会先用 Poppler 将 PDF 转成页面图片，再把每一页作为独立的单图请求发送，使用 `<image>document parsing.` 和 `window_size=128`。这不是 Unlimited-OCR 原生的 one-shot 多页解析，页间上下文不会保留。只有未来将多页合并为同一个多图请求时，才应按官方 recipe 改用 `window_size=1024`。

本地适配器默认一次只处理 1 份 Unlimited-OCR 文档，并限制 PDF 最多 50 页、转图总量 512 MiB，以及单次模型响应 4 MiB；超限任务会明确失败并清理临时文件。可通过 `UNLIMITED_OCR_MAX_*` 环境变量调整，完整列表见 `packages/server/.env.example`。

### Re-OCR 与结果来源

- **全量 Re-OCR** 可重新选择 Provider 与模型；未指定时使用管理员默认值，并覆盖该任务当前保存的结果。
- **局部页 Re-OCR/旋转** 沿用任务记录的 Provider 与模型，且只有识别配置指纹仍一致时才允许执行；管理员修改 endpoint 或其他识别设置后应先做一次全量 Re-OCR。该限制用于避免同一任务混入不同模型来源的页面结果，并防止结果来源与缓存指纹不一致。

### 升级提示

本次多 Provider 更新包含兼容性影响，升级前请先备份 SQLite 数据库：

- 数据库迁移是 additive migration，只新增任务 Provider、模型、缓存指纹和 API 页范围来源字段，不删除旧列或旧任务。
- 新版本可读取旧设置并继续默认使用 MineRU；但新版本保存设置后，旧版本会因无法识别新增的严格 settings 字段而不能直接读取。需要回滚应用时，请同时恢复升级前的数据库备份。
- OCR 缓存现在包含 Provider 与识别配置指纹。升级后，相同文件在对应新指纹下首次提交会 cache miss 并重新识别；旧缓存和任务记录不会被删除。
- API Key 控制台配置会新增独立的 `system_secrets` 表，不修改旧 settings JSON。旧版应用会忽略该表；如回滚旧镜像又要访问受保护的 Unlimited-OCR，请临时恢复 `UNLIMITED_OCR_API_KEY` 环境变量。
- 全量 Re-OCR 会覆盖任务现有识别结果；执行前如需保留旧结果，请先另行导出或备份。
- 手动旋转会直接修改 OcrPlane 保存的源文件，这是已有行为，并非本次多 Provider 更新新增的行为。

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
ocr_provider=unlimited-ocr-vllm   # 可选；不传则使用系统默认
ocr_model=baidu/Unlimited-OCR     # 可选；必须与所选 Provider 兼容
```

服务地址和可选的 Unlimited-OCR 服务密钥由管理员统一配置，环境变量可作为密钥兼容回退；Provider/模型可由当前用户逐任务选择。返回任务 ID 后，可通过 `GET /tasks/{id}` 轮询结果。

#### 查询可选 OCR Provider 与默认模型

```http
GET /api/ocr-options
Authorization: Bearer mk_xxxxxxxxxxxxxxxx
```

该接口仅返回 Provider ID、显示名、默认模型和可选模型，不返回 endpoint 或 API Key。网页登录 Session 也可调用。

#### 提交解析任务（API 使用）

```http
POST /api/parse
Content-Type: multipart/form-data
Authorization: Bearer mk_xxxxxxxxxxxxxxxx

file=<文件>
ocr_provider=mineru       # 可选：mineru / unlimited-ocr-vllm
ocr_model=pipeline        # MineRU backend，或 Unlimited-OCR 模型名
start_page_id=0           # 起始页（0-indexed）
end_page_id=5             # 结束页（0-indexed）
```

调用方可逐请求选择 Provider 与模型；省略时使用管理员默认值。调用方不能覆盖服务地址、密钥、语言或其他管理员识别策略。

#### 同步解析（阻塞等待结果）

```http
POST /api/parse/sync
Content-Type: multipart/form-data
Authorization: Bearer mk_xxxxxxxxxxxxxxxx

file=<文件>
# 其余参数（包括 ocr_provider、ocr_model）同 /api/parse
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
  "ocr_provider": "unlimited-ocr-vllm",
  "ocr_model": "baidu/Unlimited-OCR",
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
│   │       ├── ocr/        # OCR Provider、Unlimited-OCR 适配与 PDF 转图
│   │       └── db.ts       # SQLite 数据库与预编译语句
│   └── web/                # 前端（React + Vite）
│       └── src/
│           ├── App.tsx
│           ├── pages/      # 各页面组件
│           └── api.ts      # 前端 API 调用封装
└── DOCKER.md               # Docker 部署文档
```

## 文件去重

每次上传文件时都会计算 SHA-256 哈希，并结合 Provider、模型、识别设置及页范围生成配置指纹。只有文件哈希和配置指纹均匹配已有 `completed` 任务时才复用结果，避免 MineRU 与 Unlimited-OCR 或不同模型配置之间错误共享缓存。

## 许可证

MIT
