# 哔评录（Bili Comment Archive）

一个用于个人研究与合法数据分析的 B 站公开视频一级评论采集与导出工具。项目只采集公开可访问视频的一级评论，不采集二级回复，不提供验证码绕过、代理池、自动登录、风控破解或异常请求隐藏能力。

如果 B 站接口返回风控、鉴权失败、403、-403、`v_voucher`、验证码、账号异常等信号，任务会立即停止，并在界面显示：`需要合法授权或接口不可用`。

## 技术栈

- 后端：Python 3.11 + FastAPI + SQLAlchemy + SQLite
- 前端：React + Vite + TypeScript
- 导出：CSV / JSON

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

## 可选 Cookie 配置

Cookie 只会从环境变量 `BILI_COOKIE` 读取，不会从浏览器读取，也不会写入日志。

```bash
export BILI_COOKIE='SESSDATA=...; bili_jct=...'
```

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

## 功能

- 单视频任务：输入视频 URL 或 BV 号，创建一个一级评论采集任务。
- 批量任务：粘贴多行视频 URL 或 BV 号，自动去重后创建批次队列。
- 评论接口策略：支持 `auto` 和 `legacy_first`。`auto` 保持保守默认策略；`legacy_first` 只请求旧公开接口 `/x/v2/reply`。
- 失败诊断：任务详情会记录失败来源，例如 `video_info`、`wbi_main`、`legacy`、`comment_area`。
- 批次执行：默认串行执行，可配置最大并发为 1 或 2；每个视频任务之间默认间隔 3 秒，最小 2 秒。
- 批次管理：支持按批次筛选任务、查看批次统计、停止未完成任务。
- 导出：单任务支持 CSV/JSON；批次支持 CSV/JSON，CSV 会包含 `batch_id`、`task_id`、`bvid`、`title` 字段，JSON 按 task 分组。

## API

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
cd backend
pip install -r requirements.txt
pytest
```

测试覆盖：

- BV 号解析
- 一级评论过滤，只保留 `root == 0` 且 `parent == 0`
- 批量输入解析和去重
- 批次创建 API
- 串行批次队列状态更新
- CSV/JSON 导出

## 合规说明

- 本平台只用于个人研究与合法数据分析。
- 只处理 `data.replies` 中的一级评论，并忽略每条评论对象里的 `replies` 字段。
- 不调用二级回复接口，例如 `/x/v2/reply/reply`。
- 不实现验证码绕过、代理池、自动登录、风控破解或异常请求伪装。
- `legacy_first` 不是风控绕过；如果旧接口返回鉴权失败、风控、验证码或不可用信号，任务仍会立即停止。
- 不保证 B 站非官方接口长期可用；接口变更、风控策略、鉴权要求可能导致任务停止。
