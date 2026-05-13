import { FormEvent, useEffect, useMemo, useState } from "react";
import {
  Batch,
  BatchDetail,
  CookieSource,
  CommentApiStrategy,
  CommentItem,
  CrawlTask,
  Settings,
  SortMode,
  batchExportUrl,
  clearBiliCookie,
  createBatch,
  createTask,
  exportUrl,
  getBatch,
  getSettings,
  listBatches,
  listComments,
  listTasks,
  setBiliCookie,
  stopBatch,
  testBiliCookie
} from "./api";

const statusText: Record<CrawlTask["status"], string> = {
  pending: "等待中",
  running: "采集中",
  success: "成功",
  failed: "失败",
  stopped: "已停止"
};

const cookieSourceText: Record<CookieSource, string> = {
  none: "未配置",
  runtime: "已配置",
  env: "来自环境变量"
};

const COMMENT_PAGE_SIZE = 20;
const BV_PATTERN = /(BV[0-9A-Za-z]{10})/;
const errorSourceText: Record<string, string> = {
  video_info: "视频信息接口",
  wbi_main: "当前懒加载接口",
  legacy: "旧翻页接口",
  comment_area: "评论区",
  batch: "批次控制",
  task: "任务执行",
  video_record: "视频记录"
};

interface ParsedBatchInput {
  bvids: string[];
  duplicates: string[];
  errors: Array<{ line: number; value: string }>;
}

function formatTime(value: string | null): string {
  if (!value) return "-";
  return new Date(value).toLocaleString();
}

function formatUnixTime(value: number | null): string {
  if (!value) return "-";
  return new Date(value * 1000).toLocaleString();
}

function formatTaskProgress(task: CrawlTask): string {
  return task.max_comments === 0 ? `${task.fetched_count}/全部` : `${task.fetched_count}/${task.max_comments}`;
}

function parseBatchInputText(value: string): ParsedBatchInput {
  const seen = new Set<string>();
  const bvids: string[] = [];
  const duplicates: string[] = [];
  const errors: Array<{ line: number; value: string }> = [];

  value.split(/\r?\n/).forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const match = trimmed.match(BV_PATTERN);
    if (!match) {
      errors.push({ line: index + 1, value: trimmed });
      return;
    }
    const bvid = match[1];
    if (seen.has(bvid)) {
      duplicates.push(bvid);
      return;
    }
    seen.add(bvid);
    bvids.push(bvid);
  });

  return { bvids, duplicates, errors };
}

export default function App() {
  const [videoInput, setVideoInput] = useState("");
  const [batchName, setBatchName] = useState("");
  const [batchInput, setBatchInput] = useState("");
  const [batchIntervalSeconds, setBatchIntervalSeconds] = useState(3);
  const [maxConcurrency, setMaxConcurrency] = useState(1);
  const [maxComments, setMaxComments] = useState(200);
  const [sortMode, setSortMode] = useState<SortMode>("time");
  const [commentApiStrategy, setCommentApiStrategy] = useState<CommentApiStrategy>("auto");
  const [intervalSeconds, setIntervalSeconds] = useState(2);
  const [anonymizeAuthor, setAnonymizeAuthor] = useState(true);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [batchFilterId, setBatchFilterId] = useState<number | null>(null);
  const [batchDetail, setBatchDetail] = useState<BatchDetail | null>(null);
  const [tasks, setTasks] = useState<CrawlTask[]>([]);
  const [selectedTaskId, setSelectedTaskId] = useState<number | null>(null);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [commentTotal, setCommentTotal] = useState(0);
  const [commentPage, setCommentPage] = useState(1);
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [batchLoading, setBatchLoading] = useState(false);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [cookieInput, setCookieInput] = useState("");
  const [cookieLoading, setCookieLoading] = useState(false);
  const [cookieTesting, setCookieTesting] = useState(false);

  const selectedTask = useMemo(
    () => tasks.find((task) => task.id === selectedTaskId) ?? null,
    [selectedTaskId, tasks]
  );
  const totalCommentPages = Math.max(1, Math.ceil(commentTotal / COMMENT_PAGE_SIZE));
  const parsedBatchInput = useMemo(() => parseBatchInputText(batchInput), [batchInput]);

  async function refreshTasks(nextBatchFilterId = batchFilterId) {
    const data = await listTasks(nextBatchFilterId);
    setTasks(data);
    setSelectedTaskId((currentTaskId) => {
      if (data.length === 0) return null;
      if (currentTaskId !== null && data.some((task) => task.id === currentTaskId)) return currentTaskId;
      return data[0].id;
    });
  }

  async function refreshBatches(nextBatchFilterId = batchFilterId) {
    const data = await listBatches();
    setBatches(data);
    if (nextBatchFilterId) {
      setBatchDetail(await getBatch(nextBatchFilterId));
    } else {
      setBatchDetail(null);
    }
  }

  async function refreshSettings() {
    setSettings(await getSettings());
  }

  useEffect(() => {
    refreshSettings().catch((error: unknown) => setMessage(error instanceof Error ? error.message : "加载设置失败"));
    refreshBatches().catch((error: unknown) => setMessage(error instanceof Error ? error.message : "加载批次失败"));
    refreshTasks().catch((error: unknown) => setMessage(error instanceof Error ? error.message : "加载任务失败"));
    const timer = window.setInterval(() => {
      refreshBatches().catch(() => undefined);
      refreshTasks().catch(() => undefined);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [batchFilterId]);

  useEffect(() => {
    if (selectedTaskId === null) {
      setComments([]);
      setCommentTotal(0);
      return;
    }
    listComments(selectedTaskId, search, commentPage, COMMENT_PAGE_SIZE)
      .then((page) => {
        setComments(page.items);
        setCommentTotal(page.total);
      })
      .catch((error: unknown) => setMessage(error instanceof Error ? error.message : "加载评论失败"));
  }, [selectedTaskId, search, commentPage, tasks]);

  useEffect(() => {
    setCommentPage(1);
  }, [selectedTaskId, search]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setMessage(null);
    try {
      const task = await createTask({
        video_url_or_bvid: videoInput.trim(),
        max_comments: maxComments,
        sort_mode: sortMode,
        comment_api_strategy: commentApiStrategy,
        request_interval_seconds: intervalSeconds,
        anonymize_author: anonymizeAuthor
      });
      setVideoInput("");
      setSelectedTaskId(task.id);
      await refreshTasks();
      setMessage(`任务 #${task.id} 已创建`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "创建任务失败");
    } finally {
      setLoading(false);
    }
  }

  async function handleBatchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBatchLoading(true);
    setMessage(null);
    try {
      if (parsedBatchInput.errors.length > 0) {
        throw new Error(`批量输入中有 ${parsedBatchInput.errors.length} 行无法识别`);
      }
      if (parsedBatchInput.bvids.length === 0) {
        throw new Error("请至少输入一个有效的 BV 号或视频 URL");
      }
      const batch = await createBatch({
        name: batchName.trim() || undefined,
        video_url_or_bvids: parsedBatchInput.bvids,
        max_comments: maxComments,
        sort_mode: sortMode,
        comment_api_strategy: commentApiStrategy,
        request_interval_seconds: intervalSeconds,
        anonymize_author: anonymizeAuthor,
        batch_interval_seconds: batchIntervalSeconds,
        max_concurrency: maxConcurrency
      });
      setBatchInput("");
      setBatchName("");
      setBatchFilterId(batch.id);
      await refreshBatches(batch.id);
      await refreshTasks(batch.id);
      setMessage(`批次 #${batch.id} 已创建，共 ${batch.total_count} 个任务`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "创建批次失败");
    } finally {
      setBatchLoading(false);
    }
  }

  async function handleStopBatch() {
    if (!batchFilterId) return;
    setMessage(null);
    try {
      const batch = await stopBatch(batchFilterId);
      setBatchDetail(batch);
      await refreshBatches(batchFilterId);
      await refreshTasks(batchFilterId);
      setMessage(`批次 #${batch.id} 已停止`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "停止批次失败");
    }
  }

  async function handleSaveCookie(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCookieLoading(true);
    setMessage(null);
    try {
      const nextSettings = await setBiliCookie({ cookie: cookieInput });
      setSettings(nextSettings);
      setCookieInput("");
      setMessage("Cookie 已保存到本地运行时内存");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "保存 Cookie 失败");
    } finally {
      setCookieLoading(false);
    }
  }

  async function handleClearCookie() {
    setCookieLoading(true);
    setMessage(null);
    try {
      const nextSettings = await clearBiliCookie();
      setSettings(nextSettings);
      setCookieInput("");
      setMessage(nextSettings.bili_cookie_source === "env" ? "已清除页面 Cookie，当前使用环境变量" : "Cookie 已清除");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "清除 Cookie 失败");
    } finally {
      setCookieLoading(false);
    }
  }

  async function handleTestCookie() {
    setCookieTesting(true);
    setMessage(null);
    try {
      const result = await testBiliCookie();
      setMessage(result.message);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "测试 Cookie 失败");
    } finally {
      setCookieTesting(false);
    }
  }

  return (
    <main className="app">
      <section className="workspace">
        <header className="topbar">
          <div>
            <h1>哔评录</h1>
            <p>只采集公开可访问视频的一级评论，遇到鉴权或风控信号会停止任务。</p>
          </div>
        </header>

        <section className="panel credential-panel">
          <div className="credential-status">
            <div>
              <h2>访问凭据</h2>
              <p>状态：{settings ? cookieSourceText[settings.bili_cookie_source] : "加载中"}</p>
            </div>
            <div className="credential-actions">
              <button
                type="button"
                onClick={handleTestCookie}
                disabled={cookieTesting || !settings?.bili_cookie_configured}
              >
                {cookieTesting ? "测试中" : "测试"}
              </button>
              <button
                type="button"
                onClick={handleClearCookie}
                disabled={cookieLoading || !settings?.bili_cookie_configured || settings.bili_cookie_source === "env"}
              >
                清除
              </button>
            </div>
          </div>
          <form className="credential-form" onSubmit={handleSaveCookie}>
            <label className="field cookie-field">
              <span>B 站 Cookie</span>
              <textarea
                value={cookieInput}
                onChange={(event) => setCookieInput(event.target.value)}
                placeholder="SESSDATA=...; bili_jct=...; DedeUserID=..."
                rows={3}
              />
            </label>
            <button className="primary" type="submit" disabled={cookieLoading || !cookieInput.trim()}>
              {cookieLoading ? "保存中" : "保存"}
            </button>
          </form>
        </section>

        <form className="panel form" onSubmit={handleSubmit}>
          <label className="field wide">
            <span>视频 URL 或 BV 号</span>
            <input
              value={videoInput}
              onChange={(event) => setVideoInput(event.target.value)}
              placeholder="https://www.bilibili.com/video/BV... 或 BV..."
              required
            />
          </label>
          <label className="field">
            <span>最大评论数</span>
            <input
              type="number"
              min={0}
              value={maxComments}
              onChange={(event) => setMaxComments(Number(event.target.value))}
            />
            <small>0 表示全部</small>
          </label>
          <label className="field">
            <span>排序</span>
            <select value={sortMode} onChange={(event) => setSortMode(event.target.value as SortMode)}>
              <option value="time">按时间</option>
              <option value="hot">按热度</option>
            </select>
          </label>
          <label className="field">
            <span>接口策略</span>
            <select
              value={commentApiStrategy}
              onChange={(event) => setCommentApiStrategy(event.target.value as CommentApiStrategy)}
            >
              <option value="auto">自动</option>
              <option value="legacy_first">旧接口优先</option>
            </select>
          </label>
          <label className="field">
            <span>请求间隔秒</span>
            <input
              type="number"
              min={1}
              value={intervalSeconds}
              onChange={(event) => setIntervalSeconds(Number(event.target.value))}
            />
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={anonymizeAuthor}
              onChange={(event) => setAnonymizeAuthor(event.target.checked)}
            />
            <span>匿名化作者</span>
          </label>
          <button className="primary" type="submit" disabled={loading}>
            {loading ? "创建中" : "开始采集"}
          </button>
        </form>

        <form className="panel batch-form" onSubmit={handleBatchSubmit}>
          <div className="batch-head">
            <div>
              <h2>批量创建</h2>
              <p>每行一个视频 URL 或 BV 号，自动去重后进入队列。</p>
            </div>
            <button className="primary" type="submit" disabled={batchLoading || parsedBatchInput.errors.length > 0}>
              {batchLoading ? "创建中" : "创建批次"}
            </button>
          </div>
          <label className="field">
            <span>批次名称</span>
            <input value={batchName} onChange={(event) => setBatchName(event.target.value)} placeholder="可选" />
          </label>
          <label className="field">
            <span>批次间隔秒</span>
            <input
              type="number"
              min={2}
              value={batchIntervalSeconds}
              onChange={(event) => setBatchIntervalSeconds(Number(event.target.value))}
            />
          </label>
          <label className="field">
            <span>最大并发</span>
            <select value={maxConcurrency} onChange={(event) => setMaxConcurrency(Number(event.target.value))}>
              <option value={1}>1 串行</option>
              <option value={2}>2</option>
            </select>
          </label>
          <label className="field textarea-field">
            <span>批量输入</span>
            <textarea
              value={batchInput}
              onChange={(event) => setBatchInput(event.target.value)}
              placeholder={"BV...\nhttps://www.bilibili.com/video/BV..."}
              rows={6}
            />
          </label>
          <div className="batch-preview">
            <strong>待创建 {parsedBatchInput.bvids.length} 个任务</strong>
            {parsedBatchInput.bvids.length > 0 && (
              <div className="tag-list">
                {parsedBatchInput.bvids.map((bvid) => (
                  <span className="tag" key={bvid}>
                    {bvid}
                  </span>
                ))}
              </div>
            )}
            {parsedBatchInput.duplicates.length > 0 && (
              <p>已去重：{Array.from(new Set(parsedBatchInput.duplicates)).join("、")}</p>
            )}
            {parsedBatchInput.errors.length > 0 && (
              <div className="error-list">
                {parsedBatchInput.errors.map((error) => (
                  <span key={`${error.line}-${error.value}`}>
                    第 {error.line} 行无法识别：{error.value}
                  </span>
                ))}
              </div>
            )}
          </div>
        </form>

        {message && <div className="notice">{message}</div>}

        <section className="grid">
          <div className="panel tasks">
            <div className="panel-title">
              <div>
                <h2>任务列表</h2>
                <p>{batchFilterId ? `按批次 #${batchFilterId} 筛选` : "全部任务"}</p>
              </div>
              <div className="task-toolbar">
                <select
                  value={batchFilterId ?? ""}
                  onChange={(event) => setBatchFilterId(event.target.value ? Number(event.target.value) : null)}
                >
                  <option value="">全部批次</option>
                  {batches.map((batch) => (
                    <option value={batch.id} key={batch.id}>
                      #{batch.id} {batch.name}
                    </option>
                  ))}
                </select>
                <button type="button" onClick={() => refreshTasks()}>
                  刷新
                </button>
              </div>
            </div>
            {batchDetail && (
              <div className="batch-detail">
                <div className="batch-stats">
                  <span>总数 {batchDetail.total_count}</span>
                  <span>成功 {batchDetail.success_count}</span>
                  <span>失败 {batchDetail.failed_count}</span>
                  <span>停止 {batchDetail.stopped_count}</span>
                </div>
                <div className="batch-actions">
                  <button
                    type="button"
                    onClick={handleStopBatch}
                    disabled={!["pending", "running"].includes(batchDetail.status)}
                  >
                    停止批次
                  </button>
                  <a href={batchExportUrl(batchDetail.id, "csv")}>批次 CSV</a>
                  <a href={batchExportUrl(batchDetail.id, "json")}>批次 JSON</a>
                </div>
              </div>
            )}
            <div className="task-list">
              {tasks.length === 0 && <p className="empty">暂无任务</p>}
              {tasks.map((task) => (
                <button
                  className={`task ${task.id === selectedTaskId ? "active" : ""}`}
                  key={task.id}
                  type="button"
                  onClick={() => setSelectedTaskId(task.id)}
                >
                  <span className={`status ${task.status}`}>{statusText[task.status]}</span>
                  <strong>{task.video?.title ?? `视频 #${task.video_id}`}</strong>
                  <small>
                    #{task.id} · {formatTaskProgress(task)} · {formatTime(task.created_at)}
                  </small>
                  <small>
                    接口 {task.comment_api_strategy === "legacy_first" ? "旧接口优先" : "自动"}
                    {task.error_source ? ` · 来源 ${errorSourceText[task.error_source] ?? task.error_source}` : ""}
                  </small>
                  {task.batch_id && <small>批次 #{task.batch_id}</small>}
                  {task.error_message && <em>{task.error_message}</em>}
                </button>
              ))}
            </div>
          </div>

          <div className="panel comments">
            <div className="panel-title">
              <div>
                <h2>评论列表</h2>
                <p>{selectedTask ? `任务 #${selectedTask.id}，共 ${commentTotal} 条` : "请选择任务"}</p>
                {selectedTask?.error_source && (
                  <p>失败来源：{errorSourceText[selectedTask.error_source] ?? selectedTask.error_source}</p>
                )}
              </div>
              {selectedTask && (
                <div className="actions">
                  <a href={exportUrl(selectedTask.id, "csv")}>CSV</a>
                  <a href={exportUrl(selectedTask.id, "json")}>JSON</a>
                </div>
              )}
            </div>
            <input
              className="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="搜索评论关键词"
              disabled={!selectedTask}
            />
            <div className="comment-list">
              {selectedTask && comments.length === 0 && <p className="empty">暂无评论</p>}
              {comments.map((comment) => (
                <article className="comment" key={comment.id}>
                  <p>{comment.message}</p>
                  <footer>
                    <span>{comment.author_name ?? "匿名作者"}</span>
                    <span>赞 {comment.like_count}</span>
                    <span>回复 {comment.reply_count}</span>
                    <span>{formatUnixTime(comment.ctime)}</span>
                    <span>rpid {comment.rpid}</span>
                  </footer>
                </article>
              ))}
            </div>
            {selectedTask && commentTotal > COMMENT_PAGE_SIZE && (
              <div className="pagination">
                <button type="button" disabled={commentPage <= 1} onClick={() => setCommentPage((page) => page - 1)}>
                  上一页
                </button>
                <span>
                  {commentPage} / {totalCommentPages}
                </span>
                <button
                  type="button"
                  disabled={commentPage >= totalCommentPages}
                  onClick={() => setCommentPage((page) => page + 1)}
                >
                  下一页
                </button>
              </div>
            )}
          </div>
        </section>
      </section>
    </main>
  );
}
