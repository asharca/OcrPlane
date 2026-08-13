# Docker 部署指南

本文档介绍如何使用 Docker 和 Docker Compose 部署 OcrPlane 服务。

## 前置条件

- [Docker](https://docs.docker.com/get-docker/) >= 24.0
- [Docker Compose](https://docs.docker.com/compose/install/) >= 2.20（通常随 Docker Desktop 一并安装）
- 一个已运行的 [MineRU](https://github.com/opendatalab/MinerU) 服务实例（默认 Provider，已验证 MineRU 3.2.1、`protocol_version=2`）；或满足下述要求的本地 [Unlimited-OCR](https://github.com/baidu/Unlimited-OCR) vLLM 服务

## 目录

- [快速部署](#快速部署)
- [环境变量配置](#环境变量配置)
- [可选：部署本地 Unlimited-OCR vLLM](#可选部署本地-unlimited-ocr-vllm)
- [升级与回滚](#升级与回滚)
- [数据持久化](#数据持久化)
- [反向代理配置](#反向代理配置)
- [镜像构建说明](#镜像构建说明)
- [常用运维命令](#常用运维命令)
- [故障排查](#故障排查)

---

## 快速部署

### 1. 克隆代码

```bash
git clone <repo-url>
cd OcrPlane
```

### 2. 配置部署密钥

在根目录创建 `.env`，至少设置一个随机的会话签名密钥：

```bash
BETTER_AUTH_SECRET=<运行 openssl rand -hex 32 生成的值>
BETTER_AUTH_URL=http://localhost:3001
CORS_ORIGIN=http://localhost:3001
```

### 3. 启动服务

```bash
docker compose up -d
```

首次启动后创建管理员账号：

```bash
docker compose exec ocrplane \
  bun run admin:create -- admin@example.com 'replace-with-a-strong-password' 'Administrator'
```

将已经注册的普通用户提升为管理员：

```bash
docker compose exec ocrplane \
  bun run admin:promote -- user@example.com
```

服务启动后访问 `http://localhost:3001`。默认继续使用 MineRU；管理员在控制台维护 OCR 服务地址、默认 Provider/模型和识别策略，普通用户可在每次上传或全量 Re-OCR 时选择 Provider/模型，API 调用也可传入同样的选择。启用 Unlimited-OCR 前，请先按[可选部署说明](#可选部署本地-unlimited-ocr-vllm)启动本地 vLLM 服务。

管理员控制台的连接测试会访问 MineRU `/health` 并校验 `protocol_version=2`。如需使用 `vlm-http-client` 或 `hybrid-http-client`，还需配置模型服务地址。MineRU 绑定 `0.0.0.0` 或 `::` 时默认拒绝这两种后端；仅在可信网络中评估 SSRF 风险后，使用 `mineru-api --allow-public-http-client ...` 显式启用。

### 4. 查看日志

```bash
docker compose logs -f ocrplane
```

---

## 环境变量配置

在 `docker-compose.yml` 的 `environment` 部分配置以下变量：

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `MINERU_URL` | `http://10.0.10.2:8001` | MineRU 地址的初始默认值 |
| `UNLIMITED_OCR_URL` | `http://127.0.0.1:8000/v1` | Unlimited-OCR OpenAI-compatible vLLM 地址的初始默认值 |
| `UNLIMITED_OCR_MODEL` | `baidu/Unlimited-OCR` | Unlimited-OCR 模型名的初始默认值 |
| `UNLIMITED_OCR_API_KEY` | 空 | 可选的 vLLM Bearer Token 兼容回退；管理员控制台保存的密钥优先 |
| `UNLIMITED_OCR_MAX_*` | 见 `packages/server/.env.example` | PDF、图片、响应大小与并发资源保护；提高上限会增加资源压力 |
| `DB_PATH` | `/app/data/ocr.db` | SQLite 数据库路径（保持默认以利用 Volume 持久化） |
| `PORT` | `3001` | 服务监听端口 |
| `UPLOAD_DIR` | `./uploads` | 上传文件目录（容器内路径） |
| `BETTER_AUTH_SECRET` | 无 | 会话签名密钥，生产环境必填 |
| `BETTER_AUTH_URL` | `http://localhost:3001` | 服务对外地址 |
| `CORS_ORIGIN` | `http://localhost:3001` | 允许携带会话的浏览器来源，多个值用逗号分隔 |

`MINERU_URL`、`UNLIMITED_OCR_URL` 和 `UNLIMITED_OCR_MODEL` 仅作为对应设置尚未由管理员保存时的初始值。管理员控制台保存的设置优先；修改环境变量不会覆盖数据库中已保存的配置。Unlimited-OCR API Key 也可在管理员控制台填写，管理 API 只返回是否已配置，不回显原文；`UNLIMITED_OCR_API_KEY` 仅在没有控制台密钥时回退使用。

控制台密钥使用由 `BETTER_AUTH_SECRET` 派生的 AES-256-GCM 密钥加密，并保存在 SQLite 的独立凭据记录中。备份恢复和日常升级必须保留同一个 `BETTER_AUTH_SECRET`；更换后需在控制台重新录入 Unlimited-OCR 密钥。清除控制台密钥不会移除环境变量中的兼容回退值。

### 完整配置示例

```yaml
services:
  ocrplane:
    build: .
    ports:
      - "3001:3001"          # 宿主机端口:容器端口
    environment:
      - MINERU_URL=http://192.168.1.100:8001  # ← 修改为实际 MineRU 地址
      - UNLIMITED_OCR_URL=http://192.168.1.100:8000/v1
      - UNLIMITED_OCR_MODEL=baidu/Unlimited-OCR
      - DB_PATH=/app/data/ocr.db
      - PORT=3001
    volumes:
      - ocr-data:/app/data        # 数据库持久化
      - ocr-uploads:/app/uploads  # 上传文件持久化
    restart: unless-stopped

volumes:
  ocr-data:
  ocr-uploads:
```

---

## 可选：部署本地 Unlimited-OCR vLLM

Unlimited-OCR 是可选 Provider，默认 `docker compose up -d` **不会**启动 GPU 服务，也不会改变 MineRU 行为。启用前需满足：

- NVIDIA GPU，BF16 推理至少需要约 8 GB 显存；
- 主机已安装 NVIDIA 驱动、Docker 和 NVIDIA Container Toolkit；
- 使用已原生支持 Unlimited-OCR 的 vLLM >= 0.25.0；官方专用镜像是推荐且已验证的部署路径，但不是唯一选择；
- 默认专用镜像 `vllm/vllm-openai:unlimited-ocr` 基于 CUDA 13.0，宿主机 NVIDIA 驱动必须兼容 CUDA 13.0；Hopper GPU 使用 CUDA 12.9 时可选官方 `vllm/vllm-openai:unlimited-ocr-cu129`；
- 能从 Hugging Face 下载 `baidu/Unlimited-OCR` 模型，或已提供相应本地缓存。

上述容器命令有明确的平台边界：

- **Linux + NVIDIA**：可直接运行，前提是驱动和 NVIDIA Container Toolkit 配置正确；
- **Windows**：需使用 WSL2 后端、受支持的 NVIDIA GPU/Windows 驱动以及可用的容器 GPU 运行时；
- **macOS / Docker Desktop**：不能直接运行 NVIDIA CUDA 官方服务（Apple Silicon 也不提供 NVIDIA GPU passthrough）。正式部署请在 Linux/NVIDIA 主机上运行 vLLM；仅本机试用可选择下方实验性 MLX 路径。

如果不用专用镜像，自建或通用 vLLM >= 0.25.0 构建也必须确认包含 Unlimited-OCR 原生实现，并完整保留下节的官方 recipe 参数；仅升级版本而省略这些参数仍会导致空结果或重复输出。

### 实验性：Apple Silicon 本机部署（非 Docker）

此路径使用社区维护的 MLX-VLM 运行时，但模型来源仍是百度官方
`baidu/Unlimited-OCR` 权重。它不是百度官方支持的 macOS 部署，也不等同于官方
BF16/vLLM recipe。建议至少 16 GB 统一内存和 12 GB 可用磁盘；模型转换和首次加载期间
会明显占用内存、磁盘与 swap。

以下命令创建独立 Python 3.12 环境、下载百度官方权重并在本机生成 4-bit MLX 副本：

```bash
MLX_OCR_ROOT="$HOME/.local/share/ocrplane/unlimited-ocr"
MODEL_REVISION="07dea832e22aefee32ad281d4b80551282e1c168"

uv venv --python 3.12 "$MLX_OCR_ROOT/.venv"
uv pip install --python "$MLX_OCR_ROOT/.venv/bin/python" 'mlx-vlm==0.6.12'

"$MLX_OCR_ROOT/.venv/bin/hf" download \
  --revision "$MODEL_REVISION" \
  baidu/Unlimited-OCR

"$MLX_OCR_ROOT/.venv/bin/mlx_vlm.convert" \
  --hf-path baidu/Unlimited-OCR \
  --revision "$MODEL_REVISION" \
  --mlx-path "$MLX_OCR_ROOT/models/baidu-Unlimited-OCR-4bit" \
  --quantize \
  --q-bits 4 \
  --q-group-size 64
```

从仓库根目录启动单请求 MLX 服务：

```bash
MLX_OCR_ROOT="$HOME/.local/share/ocrplane/unlimited-ocr"

HF_HUB_OFFLINE=1 TOKENIZERS_PARALLELISM=false \
  "$MLX_OCR_ROOT/.venv/bin/python" \
  packages/server/src/scripts/unlimited-ocr-mlx-server.py
```

适配服务默认只绑定 `127.0.0.1:8000`，并做了以下兼容处理：

- 把 vLLM 请求里的字面量 `<image>` 转成 MLX-VLM 所需的单个图像标记；
- 强制保留 `<|ref|>` / `<|det|>` 等 grounding 特殊 token；
- 移植百度官方 35/128 sliding-window n-gram processor；
- 所有模型加载、图片预处理和 Metal 推理固定在同一 worker 线程；
- 默认关闭动态裁剪，只使用单张 1024 视图和 4-bit 权重，避免 16 GB Mac 因多裁片视觉编码进入重度 swap。

确认服务后，在管理员设置中填写：

```text
URL:   http://127.0.0.1:8000/v1
模型:  baidu/Unlimited-OCR-mlx-4bit-1024
```

如果 OcrPlane 本身运行在 Docker 容器内，URL 改为
`http://host.docker.internal:8000/v1`。模型别名刻意包含 `mlx-4bit-1024`，用于把本机量化
结果与官方 `baidu/Unlimited-OCR` 的缓存和任务来源分开。Web 和 API 仍可逐任务选择
MineRU 或此模型，不需要把全局默认 Provider 改成 Unlimited-OCR。

可调环境变量：`UNLIMITED_OCR_MLX_MODEL_PATH`、`UNLIMITED_OCR_MLX_SERVED_MODEL`、
`UNLIMITED_OCR_MLX_HOST`、`UNLIMITED_OCR_MLX_PORT`、
`UNLIMITED_OCR_MLX_IMAGE_SIZE`、`UNLIMITED_OCR_MLX_MAX_TOKENS`、
`UNLIMITED_OCR_MLX_PREFILL_STEP_SIZE`、`UNLIMITED_OCR_MLX_NGRAM_SIZE` 和
`UNLIMITED_OCR_MLX_NGRAM_WINDOW`，以及默认 300 秒的
`UNLIMITED_OCR_MLX_MAX_RUNTIME_SECONDS` 和默认 24 MiB 的
`UNLIMITED_OCR_MLX_MAX_IMAGE_BYTES`。提高图片尺寸或重新启用多裁片并不在此适配器的默认
范围内，会显著提高内存峰值。低内存路径可能只返回 Markdown 而没有 bbox，也可能与
官方 BF16 结果存在精度差异，不建议直接作为生产部署。

### 官方 recipe 的必要约束

Unlimited-OCR 没有普通聊天模板，服务和请求必须严格遵守[官方 vLLM recipe](https://recipes.vllm.ai/baidu/Unlimited-OCR)。专用镜像会提供已验证的实现组合，但以下参数仍须完整传入：

- 服务端以 `--trust-remote-code` 加载模型，并通过 `--logits_processors vllm.model_executor.models.unlimited_ocr:NGramPerReqLogitsProcessor` 注册 n-gram logits processor；
- 服务端传入 `--no-enable-prefix-caching` 和 `--mm-processor-cache-gb 0`，关闭 prefix caching 与 multimodal processor cache；单 GPU recipe 使用 `--tensor-parallel-size 1`；
- 单图请求使用字面量 prompt `<image>document parsing.`、`max_tokens=8192`、`temperature=0.0`、`skip_special_tokens=false`，并在 `vllm_xargs` 中传入 `ngram_size=35`、`window_size=128`。

OcrPlane 已实现上述单图请求端约束，并将 PDF 用 Poppler 转图后**逐页、逐个单图请求**发送；每页都使用 `window_size=128`。因此当前实现支持 PDF 输入，但不是 Unlimited-OCR 原生的 one-shot 多页/多图解析，页间上下文不会保留。只有未来把多页合并进同一个多图请求时，才应按官方 recipe 改用 `window_size=1024`。OcrPlane 运行镜像已经安装 `poppler-utils`。如果 vLLM 服务端省略专用 logits processor，可能出现空结果或 grounding token 重复循环。

### 方式一：单独启动 vLLM（不修改 Compose）

以下命令不会加入 OcrPlane 默认 Compose；停止并删除该可选容器可执行 `docker rm -f unlimited-ocr-vllm`，模型缓存仍保留在 Named Volume 中：

```bash
docker volume create unlimited-ocr-models

docker run -d \
  --name unlimited-ocr-vllm \
  --gpus all \
  --ipc host \
  -p 8000:8000 \
  -v unlimited-ocr-models:/root/.cache/huggingface \
  --restart unless-stopped \
  vllm/vllm-openai:unlimited-ocr \
  baidu/Unlimited-OCR \
  --trust-remote-code \
  --logits_processors vllm.model_executor.models.unlimited_ocr:NGramPerReqLogitsProcessor \
  --no-enable-prefix-caching \
  --mm-processor-cache-gb 0 \
  --tensor-parallel-size 1
```

模型首次下载和加载需要一些时间。确认服务已就绪：

```bash
curl http://localhost:8000/v1/models
```

随后在管理员控制台选择 `Unlimited-OCR (local vLLM)`，填写 OcrPlane 容器可访问的 URL 和模型名：

- Linux：同机部署时使用宿主机在 Docker bridge 上可达的 IP，或采用下面的可选 override；远端部署时填写 Linux/NVIDIA 主机的可达地址；
- Windows：vLLM 在同一台机器的 WSL2/Docker Desktop 环境运行时，通常使用 `http://host.docker.internal:8000/v1`；
- macOS：必须连接 Linux/NVIDIA 主机的可达地址，例如 `http://192.168.1.100:8000/v1`；只有显式做了本地端口转发时才使用 `host.docker.internal`；
- 模型名：`baidu/Unlimited-OCR`。

不要在 OcrPlane 容器中填写 `http://localhost:8000/v1` 来访问宿主机；容器内的 `localhost` 指向 OcrPlane 容器自身。

### 方式二：显式 Compose override

如需让两个服务共享 Compose 网络，可自行创建 `docker-compose.unlimited.yml`。只有显式带上该文件时才会启动 GPU 服务，因此现有 `docker-compose.yml` 的默认行为不变：

```yaml
services:
  ocrplane:
    environment:
      UNLIMITED_OCR_URL: http://unlimited-ocr:8000/v1
      UNLIMITED_OCR_MODEL: baidu/Unlimited-OCR
    depends_on:
      - unlimited-ocr

  unlimited-ocr:
    image: vllm/vllm-openai:unlimited-ocr
    ipc: host
    command:
      - baidu/Unlimited-OCR
      - --trust-remote-code
      - --logits_processors
      - vllm.model_executor.models.unlimited_ocr:NGramPerReqLogitsProcessor
      - --no-enable-prefix-caching
      - --mm-processor-cache-gb
      - "0"
      - --tensor-parallel-size
      - "1"
    volumes:
      - unlimited-ocr-models:/root/.cache/huggingface
    deploy:
      resources:
        reservations:
          devices:
            - driver: nvidia
              count: 1
              capabilities: [gpu]
    restart: unless-stopped

volumes:
  unlimited-ocr-models:
```

```bash
docker compose -f docker-compose.yml -f docker-compose.unlimited.yml up -d
```

环境变量仍然只是初始值。如果数据库中已经保存过系统设置，请在管理员控制台将 Unlimited-OCR endpoint 更新为 `http://unlimited-ocr:8000/v1`，并按需设为用户未显式选择时的默认 Provider。

### Provider 能力边界

| 能力 | MineRU | Unlimited-OCR vLLM |
|------|--------|--------------------|
| PDF、常见图片 | 支持 | 支持 PDF 与单页/静态图片；动画 GIF、多页 TIFF 会明确拒绝 |
| XLS/XLSX、DOCX、PPTX | 支持 | 不支持；请切回 MineRU 或先转换为 PDF |
| Markdown | 支持 | 支持 |
| 内容块/坐标 | 支持 | 支持；从模型 grounding token 归一化 |
| 用户逐任务模型选择 | MineRU backend/model | vLLM 模型名 |
| 管理员连接/默认值 | endpoint、默认 backend、语言、解析方式、公式/表格开关 | endpoint、默认模型；MineRU 专属选项不应用到 Unlimited-OCR |

OcrPlane 默认将 Unlimited-OCR 文档并发限制为 1，PDF 最多 50 页、总转图上限为 512 MiB，vLLM 单次响应上限为 4 MiB。超限会让当前任务失败并清理临时转图，不会继续无界占用资源。可通过 `UNLIMITED_OCR_MAX_*` 环境变量调整，变量全集及默认值见 `packages/server/.env.example`；提高限制会直接增加 CPU、内存、磁盘和 GPU 压力。

### Re-OCR 与结果来源

- **全量 Re-OCR** 可由用户重新选择 Provider 与模型；未指定时使用管理员默认值，并覆盖该任务当前保存的结果。
- **局部页 Re-OCR/旋转** 沿用任务记录的 Provider 与模型，且只有识别配置指纹仍一致时才允许执行；管理员修改 endpoint 或其他识别设置后应先做一次全量 Re-OCR。该限制用于避免同一任务混入不同模型来源的页面结果，并防止结果来源与缓存指纹不一致。

---

## 升级与回滚

### 升级前必须备份

多 Provider 版本会在首次启动时执行 SQLite additive migration。迁移不会删除旧列或任务，但升级前仍应备份数据库。由于 SQLite 使用 WAL 模式，建议先停止应用再备份整个数据 Volume：

```bash
docker compose stop ocrplane

docker run --rm \
  -v ocrplane_ocr-data:/data:ro \
  -v "$(pwd)":/backup \
  busybox tar czf /backup/ocr-data-before-provider-upgrade.tar.gz -C /data .

docker compose up -d --build
```

如果 Compose 项目名不是 `ocrplane`，先用 `docker volume ls` 确认实际 Volume 名，并替换示例中的 `ocrplane_ocr-data`。

### 兼容性与破坏性影响

- **默认 Provider 不变**：旧安装和新安装均继续以 MineRU 作为未显式选择时的默认值；Web/API 用户现在可以逐任务覆盖 Provider/模型。
- **数据库迁移为追加式**：任务表新增 Provider、模型、识别配置指纹和 API 页范围来源字段，旧任务保留。
- **密钥表同样为追加式**：控制台首次使用服务密钥时写入独立的 `system_secrets` 表，不改变旧 settings JSON。旧镜像会忽略该表；回滚旧镜像后如需继续访问受保护的 Unlimited-OCR，须临时恢复 `UNLIMITED_OCR_API_KEY` 环境变量。
- **旧版本不能安全直接回滚**：新版本在管理员控制台保存设置后，settings JSON 会包含新增字段；旧版本采用严格 schema，可能因此拒绝启动或读取设置。回滚应用镜像时必须同时恢复升级前数据库备份。
- **旧 OCR 缓存首次会 miss**：新版本用“文件哈希 + Provider/模型/识别配置/页范围指纹”匹配缓存。旧任务不会删除，但同一文件在新指纹下第一次提交会重新识别。
- **镜像体积会增加**：OcrPlane runtime 新增 `poppler-utils`，用于 Unlimited-OCR PDF 转图；不会启动 GPU 服务。
- **切换 Provider 会改变结果**：Markdown、分块和坐标可能与 MineRU 不同，依赖具体输出格式的下游流程应先在测试环境验证。
- **全量 Re-OCR 会覆盖现有结果**：重跑使用用户选择的 Provider/模型（未指定时使用管理员默认值）及当前管理员识别设置；如需保留旧结果，请在执行前另行导出或备份。
- **旋转会修改源文件**：手动旋转直接修改 OcrPlane 保存的上传源文件。这是已有行为，并非本次多 Provider 更新新增的行为。

---

## 数据持久化

服务使用两个 Docker Named Volume 保存持久化数据：

| Volume | 容器内路径 | 内容 |
|--------|-----------|------|
| `ocr-data` | `/app/data` | SQLite 数据库（任务记录） |
| `ocr-uploads` | `/app/uploads` | 用户上传的原始文件 |

### 使用宿主机目录挂载（可选）

如果希望将数据保存在宿主机特定目录（便于直接访问或备份），可将 Volume 改为 Bind Mount：

```yaml
volumes:
  - ./data:/app/data
  - ./uploads:/app/uploads
```

> **注意**：使用 Bind Mount 时，请确保宿主机目录已创建，并具有适当的读写权限。

### 备份与恢复

```bash
# 先停止写入，确保 WAL 数据一并进入备份
docker compose stop ocrplane

docker run --rm \
  -v ocrplane_ocr-data:/data:ro \
  -v "$(pwd)":/backup \
  busybox tar czf /backup/ocr-data-backup.tar.gz -C /data .

docker compose start ocrplane
```

恢复备份会覆盖现有数据库，属于破坏性操作。恢复前应停止 `ocrplane`，并额外备份当前 Volume；升级回滚注意事项见[升级与回滚](#升级与回滚)。

---

## 反向代理配置

生产环境建议在 OcrPlane 前面放置 Nginx 或 Caddy 作为反向代理，以启用 HTTPS 和域名访问。

### Nginx 示例

```nginx
server {
    listen 80;
    server_name ocr.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl;
    server_name ocr.example.com;

    ssl_certificate     /etc/ssl/certs/ocr.example.com.pem;
    ssl_certificate_key /etc/ssl/private/ocr.example.com.key;

    # 大文件上传（PDF 可能较大）
    client_max_body_size 200M;

    # 同步接口可能耗时较长
    proxy_read_timeout 600s;
    proxy_send_timeout 600s;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

### Caddy 示例（自动 HTTPS）

```
ocr.example.com {
    reverse_proxy localhost:3001 {
        transport http {
            read_buffer_size  200MB
        }
    }
    request_body {
        max_size 200MB
    }
}
```

### 修改监听端口

若需更改对外暴露的端口，修改 `docker-compose.yml` 中的端口映射即可（只需改宿主机端口，容器内端口保持 `3001`）：

```yaml
ports:
  - "8080:3001"   # 将服务暴露在宿主机 8080 端口
```

---

## 镜像构建说明

项目 `Dockerfile` 使用多阶段构建，最终镜像基于 `oven/bun:1-slim`，体积较小。

### 构建流程

```
阶段 1 (base): oven/bun:1
├── 安装所有依赖（bun install）
├── 构建前端（vite build）
└── 复制服务器源码

阶段 2 (production): oven/bun:1-slim
├── 安装 poppler-utils（Unlimited-OCR 的 PDF 转图）
├── 复制前端产物（dist/）
├── 复制服务器源码
├── 复制 node_modules
└── 启动: bun run packages/server/index.ts
```

### 手动构建镜像

```bash
# 构建并标记
docker build -t ocrplane:latest .

# 指定平台（如在 M1/M2 Mac 上构建 linux/amd64 镜像）
docker buildx build --platform linux/amd64 -t ocrplane:latest .
```

### 不使用 Compose 直接运行

```bash
docker run -d \
  --name ocrplane \
  -p 3001:3001 \
  -e MINERU_URL=http://192.168.1.100:8001 \
  -e UNLIMITED_OCR_URL=http://192.168.1.100:8000/v1 \
  -e UNLIMITED_OCR_MODEL=baidu/Unlimited-OCR \
  -e DB_PATH=/app/data/ocr.db \
  -v ocr-data:/app/data \
  -v ocr-uploads:/app/uploads \
  --restart unless-stopped \
  ocrplane:latest
```

---

## 常用运维命令

```bash
# 启动服务（后台运行）
docker compose up -d

# 停止服务
docker compose down

# 停止并清除所有 Volume（⚠️ 将删除所有数据）
docker compose down -v

# 查看实时日志
docker compose logs -f ocrplane

# 查看最近 100 行日志
docker compose logs --tail=100 ocrplane

# 重启服务
docker compose restart ocrplane

# 进入容器内部排查
docker compose exec ocrplane sh

# 重新构建镜像（代码更新后）
docker compose build --no-cache
docker compose up -d

# 查看容器资源占用
docker compose stats
```

---

## 故障排查

### 服务启动后无法访问 Web 界面

1. 确认容器正在运行：
   ```bash
   docker compose ps
   ```
2. 检查日志是否有错误：
   ```bash
   docker compose logs ocrplane
   ```
3. 确认端口未被占用：
   ```bash
   lsof -i :3001
   ```

### 解析任务一直停留在 `processing` 状态

- 先在管理员控制台确认任务使用的 Provider，并查看 OcrPlane 日志：
  ```bash
  docker compose logs --tail=100 ocrplane
  ```
- 检查 MineRU 服务是否可访问（从容器网络角度）：
  ```bash
  docker compose exec ocrplane wget -qO- http://<mineru-host>:8001/
  ```
- 确认 `MINERU_URL` 配置正确，使用容器可路由的地址（通常不是 `localhost`）。
- 如果 MineRU 和本服务在同一台主机，使用宿主机 IP 或 `host.docker.internal`（Mac/Windows）：
  ```yaml
  MINERU_URL=http://host.docker.internal:8001
  ```

使用 Unlimited-OCR 时，从 OcrPlane 容器检查 vLLM 的 OpenAI-compatible endpoint：

```bash
docker compose exec ocrplane \
  bun -e "fetch('http://<unlimited-ocr-host>:8000/v1/models').then(async r => { console.log(r.status, await r.text()); process.exit(r.ok ? 0 : 1) })"
```

- 如果 PDF 任务提示无法运行 `pdftoppm`，请确认使用最新 OcrPlane 镜像并重新构建；镜像内可用 `docker compose exec ocrplane pdftoppm -v` 验证。
- 如果返回空结果或 grounding token 大量重复，请优先使用官方专用镜像排查；若使用其他 vLLM >= 0.25.0 构建，请确认其包含 Unlimited-OCR 原生实现，并完整保留[必要 recipe 参数](#官方-recipe-的必要约束)。
- Unlimited-OCR 不接收 XLS/XLSX、DOCX、PPTX；这些文件应使用 MineRU 或先转成 PDF。

### 上传大文件失败

- 检查是否有反向代理限制了请求体大小（参见 [反向代理配置](#反向代理配置)）。
- 同步接口 `/api/parse/sync` 对于大文件会长时间阻塞，建议使用异步接口 `/api/parse`。

### SQLite 数据库被锁

服务以 WAL（Write-Ahead Logging）模式运行，并发读写性能良好。若遇到锁问题，通常是由于多个容器实例同时写入同一数据库文件。请确保只运行**一个**服务容器实例。

### 容器内磁盘空间不足

上传文件和数据库存储在 Volume 中，若空间不足：

```bash
# 查看 Volume 大小
docker system df -v

# 清理已删除任务的残留文件（需进入容器）
docker compose exec ocrplane sh
# 在容器内手动清理 /app/uploads 中不再关联到任何任务的文件
```
