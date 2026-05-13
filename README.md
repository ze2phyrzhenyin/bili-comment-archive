# 哔评录（Bili Comment Archive）

一个用于个人研究与合法数据分析的 B 站公开视频一级评论采集与导出工具。项目只采集公开可访问视频的一级评论，不采集二级回复，不提供验证码绕过、代理池、自动登录、风控破解或异常请求隐藏能力。

如果 B 站接口返回风控、鉴权失败、403、-403、`v_voucher`、验证码、账号异常等信号，任务会立即停止，并在界面显示：`需要合法授权或接口不可用`。

## 技术栈

- 后端：Python 3.11 + FastAPI + SQLAlchemy + SQLite
- 前端：React + Vite + TypeScript
- 导出：CSV / JSON

## 快速启动

```bash
git clone https://github.com/ze2phyrzhenyin/bili-comment-archive.git
cd bili-comment-archive
make setup
make dev
```

脚本会启动：

- 后端：`http://127.0.0.1:8000`
- 前端：`http://127.0.0.1:5173`

如果端口已被占用，`make dev` 会自动选择后续可用端口，并在终端输出实际地址。

## 项目结构

```text
backend/
  app/
    main.py
    models.py
    schemas.py
    database.py
    bili_client.py
    batching.py
    crawler.py
    exporter.py
    repository.py
  tests/
  requirements.txt
frontend/
  src/
    App.tsx
    api.ts
  package.json
```

## 本地运行命令

```bash
make setup   # 安装后端和前端依赖
make dev     # 启动 FastAPI + Vite
make test    # 运行后端 pytest，并构建前端
make build   # 构建 frontend/dist
```

也可以手动启动。

## 后端启动

```bash
cd backend
python3.11 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

SQLite 数据库默认创建在 `backend/bcomment.db`。也可以通过 `DATABASE_URL` 指定，例如：

```bash
DATABASE_URL=sqlite:////absolute/path/bcomment.db uvicorn app.main:app --reload
```

## Cookie 配置

推荐在本地网页的“访问凭据”区域粘贴自己的合法 B 站 Cookie，例如：

```text
SESSDATA=...; bili_jct=...; DedeUserID=...
```

页面提交后，Cookie 只保存在后端运行时内存中：

- 不写入 SQLite 数据库
- 不写入日志
- 不回显给前端
- 后端重启后需要重新粘贴

仍然保留环境变量 `BILI_COOKIE` 作为兼容方式：

```bash
export BILI_COOKIE='SESSDATA=...; bili_jct=...'
```

如果页面 Cookie 和环境变量同时存在，页面配置的运行时 Cookie 优先。清除页面 Cookie 后，如果环境变量存在，会继续显示“来自环境变量”。

Cookie 仅用于用户主动配置的合法访问场景。如果接口要求额外签名、验证码、登录验证或触发风控，本项目不会尝试绕过。

## 前端启动

```bash
cd frontend
npm install
npm run dev
```

Vite 默认会把 `/api` 代理到 `http://127.0.0.1:8000`。打开终端显示的本地地址即可使用。

如需指定后端地址：

```bash
VITE_API_BASE_URL=http://127.0.0.1:8000 npm run dev
```

## 单端口本地模式

构建前端后，FastAPI 会自动托管 `frontend/dist`：

```bash
make build
cd backend
source .venv/bin/activate
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

然后打开：

```text
http://127.0.0.1:8000
```

## 功能

- 单视频任务：输入视频 URL 或 BV 号，创建一个一级评论采集任务。
- 批量任务：粘贴多行视频 URL 或 BV 号，自动去重后创建批次队列。
- 页面配置 Cookie：本地粘贴合法 Cookie 后直接用于后续采集任务。
- 评论接口策略：支持 `auto` 和 `legacy_first`。`auto` 保持保守默认策略；`legacy_first` 只请求旧公开接口 `/x/v2/reply`。
- 失败诊断：任务详情会记录失败来源，例如 `video_info`、`wbi_main`、`legacy`、`comment_area`。
- 批次执行：默认串行执行，可配置最大并发为 1 或 2；每个视频任务之间默认间隔 3 秒，最小 2 秒。
- 批次管理：支持按批次筛选任务、查看批次统计、停止未完成任务。
- 导出：单任务支持 CSV/JSON；批次支持 CSV/JSON，CSV 会包含 `batch_id`、`task_id`、`bvid`、`title` 字段，JSON 按 task 分组。

## API

- `GET /api/settings` 查看 Cookie 配置状态，不返回 Cookie 明文
- `POST /api/settings/bili-cookie` 保存运行时 Cookie
- `DELETE /api/settings/bili-cookie` 清除运行时 Cookie
- `POST /api/settings/bili-cookie/test` 测试当前 Cookie 是否可访问低风险账号状态接口
- `POST /api/tasks` 创建单视频任务
- `GET /api/tasks` 获取任务列表，可用 `batch_id` 过滤
- `GET /api/tasks/{task_id}` 获取任务详情
- `GET /api/tasks/{task_id}/comments` 获取评论分页
- `GET /api/tasks/{task_id}/export?format=csv|json` 导出单任务评论
- `POST /api/batches` 创建批量任务
- `GET /api/batches` 获取批次列表
- `GET /api/batches/{batch_id}` 获取批次详情
- `POST /api/batches/{batch_id}/stop` 停止未完成任务
- `GET /api/batches/{batch_id}/export?format=csv|json` 导出批次评论

## 测试

```bash
make test
```

或只跑后端测试：

```bash
cd backend
pip install -r requirements.txt
pytest
```

测试覆盖：

- BV 号解析
- Cookie 运行时配置状态、清除和不回显明文
- `BiliClient(cookie=...)` 请求头配置
- 创建任务时使用当前 Cookie 快照
- 一级评论过滤，只保留 `root == 0` 且 `parent == 0`
- 批量输入解析和去重
- 批次创建 API
- 串行批次队列状态更新
- CSV/JSON 导出

## 合规说明

- 本平台只用于个人研究与合法数据分析。
- 只使用用户主动粘贴或通过环境变量配置的合法 Cookie，不读取浏览器 Cookie。
- 只处理 `data.replies` 中的一级评论，并忽略每条评论对象里的 `replies` 字段。
- 不调用二级回复接口，例如 `/x/v2/reply/reply`。
- 不实现验证码绕过、代理池、自动登录、风控破解或异常请求伪装。
- `legacy_first` 不是风控绕过；如果旧接口返回鉴权失败、风控、验证码或不可用信号，任务仍会立即停止。
- 不保证 B 站非官方接口长期可用；接口变更、风控策略、鉴权要求可能导致任务停止。
