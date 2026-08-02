import { ButtonHTMLAttributes, FormEvent, ReactNode, useEffect, useMemo, useState } from "react";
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
import { MessageKey, translateSystemMessage, useI18n } from "./i18n";

const COMMENT_PAGE_SIZE = 20;
const BV_PATTERN = /(BV[0-9A-Za-z]{10})/;

const FIXED_COMMENT_API_STRATEGY: CommentApiStrategy = "legacy_first";
const FIXED_REQUEST_INTERVAL_SECONDS = 2;
const FIXED_BATCH_INTERVAL_SECONDS = 3;
const FIXED_MAX_CONCURRENCY = 1;


interface CookieFields {
  sessdata: string;
  biliJct: string;
  dedeUserId: string;
  extra: string;
}

const EMPTY_COOKIE_FIELDS: CookieFields = {
  sessdata: "",
  biliJct: "",
  dedeUserId: "",
  extra: ""
};

const EXTRA_COOKIE_FIELD_NAMES = new Set(["SESSDATA", "bili_jct", "DedeUserID"]);

interface ParsedBatchInput {
  bvids: string[];
  duplicates: string[];
  errors: Array<{ line: number; value: string }>;
}

function formatTime(value: string | null, locale: string): string {
  if (!value) return "-";
  return new Date(value).toLocaleString(locale);
}

function formatUnixTime(value: number | null, locale: string): string {
  if (!value) return "-";
  return new Date(value * 1000).toLocaleString(locale);
}

function formatTaskProgress(task: CrawlTask, locale: string): string {
  return task.max_comments === 0
    ? locale === "en" ? `${task.fetched_count}/all` : `${task.fetched_count}/全部`
    : `${task.fetched_count}/${task.max_comments}`;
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

function updateCookieField(fields: CookieFields, key: keyof CookieFields, value: string): CookieFields {
  return { ...fields, [key]: value };
}

function buildBiliCookie(fields: CookieFields): string {
  const parts = [
    ["SESSDATA", fields.sessdata],
    ["bili_jct", fields.biliJct],
    ["DedeUserID", fields.dedeUserId]
  ]
    .map(([name, value]) => `${name}=${value.trim()}`)
    .filter((part) => !part.endsWith("="));

  const extraParts = fields.extra
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => {
      const name = part.split("=", 1)[0]?.trim();
      return name ? !EXTRA_COOKIE_FIELD_NAMES.has(name) : false;
    });

  return [...parts, ...extraParts].join("; ");
}

function getMissingCookieFields(fields: CookieFields): string[] {
  const missing: string[] = [];
  if (!fields.sessdata.trim()) missing.push("SESSDATA");
  if (!fields.biliJct.trim()) missing.push("bili_jct");
  if (!fields.dedeUserId.trim()) missing.push("DedeUserID");
  return missing;
}

export default function App() {
  const { locale, setLocale, t } = useI18n();
  const [videoInput, setVideoInput] = useState("");
  const [collectMode, setCollectMode] = useState<"single" | "batch">("single");
  const [batchName, setBatchName] = useState("");
  const [batchInput, setBatchInput] = useState("");
  const [maxComments, setMaxComments] = useState(200);
  const [sortMode, setSortMode] = useState<SortMode>("time");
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
  const [cookieFields, setCookieFields] = useState<CookieFields>(EMPTY_COOKIE_FIELDS);
  const [cookieLoading, setCookieLoading] = useState(false);
  const [cookieTesting, setCookieTesting] = useState(false);

  const statusText: Record<CrawlTask["status"], string> = {
    pending: t("status.pending"),
    running: t("status.running"),
    success: t("status.success"),
    failed: t("status.failed"),
    stopped: t("status.stopped")
  };
  const cookieSourceText: Record<CookieSource, string> = {
    none: t("credential.none"),
    runtime: t("credential.runtime"),
    env: t("credential.env")
  };
  const sourceKey: Record<string, MessageKey> = {
    video_info: "source.video_info",
    wbi_main: "source.wbi_main",
    legacy: "source.legacy",
    comment_area: "source.comment_area",
    batch: "source.batch",
    task: "source.task",
    video_record: "source.video_record"
  };
  const errorSourceText = (source: string) => sourceKey[source] ? t(sourceKey[source]) : source;
  const presentError = (error: unknown, fallback: MessageKey) =>
    error instanceof Error ? translateSystemMessage(error.message, locale) : t(fallback);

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
    refreshSettings().catch((error: unknown) => setMessage(presentError(error, "message.loadSettingsFailed")));
    refreshBatches().catch((error: unknown) => setMessage(presentError(error, "message.loadBatchesFailed")));
    refreshTasks().catch((error: unknown) => setMessage(presentError(error, "message.loadTasksFailed")));
    const timer = window.setInterval(() => {
      refreshBatches().catch(() => undefined);
      refreshTasks().catch(() => undefined);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [batchFilterId, locale]);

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
      .catch((error: unknown) => setMessage(presentError(error, "message.loadCommentsFailed")));
  }, [selectedTaskId, search, commentPage, tasks, locale]);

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
        comment_api_strategy: FIXED_COMMENT_API_STRATEGY,
        request_interval_seconds: FIXED_REQUEST_INTERVAL_SECONDS,
        anonymize_author: anonymizeAuthor
      });
      setVideoInput("");
      setSelectedTaskId(task.id);
      await refreshTasks();
      setMessage(locale === "en" ? `Task #${task.id} created` : `任务 #${task.id} 已创建`);
    } catch (error) {
      setMessage(presentError(error, "message.createTaskFailed"));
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
        throw new Error(locale === "en" ? `${parsedBatchInput.errors.length} batch lines could not be recognized` : `批量输入中有 ${parsedBatchInput.errors.length} 行无法识别`);
      }
      if (parsedBatchInput.bvids.length === 0) {
        throw new Error(t("message.invalidBatch"));
      }
      const batch = await createBatch({
        name: batchName.trim() || undefined,
        video_url_or_bvids: parsedBatchInput.bvids,
        max_comments: maxComments,
        sort_mode: sortMode,
        comment_api_strategy: FIXED_COMMENT_API_STRATEGY,
        request_interval_seconds: FIXED_REQUEST_INTERVAL_SECONDS,
        anonymize_author: anonymizeAuthor,
        batch_interval_seconds: FIXED_BATCH_INTERVAL_SECONDS,
        max_concurrency: FIXED_MAX_CONCURRENCY
      });
      setBatchInput("");
      setBatchName("");
      setBatchFilterId(batch.id);
      await refreshBatches(batch.id);
      await refreshTasks(batch.id);
      setMessage(locale === "en" ? `Batch #${batch.id} created with ${batch.total_count} tasks` : `批次 #${batch.id} 已创建，共 ${batch.total_count} 个任务`);
    } catch (error) {
      setMessage(presentError(error, "message.createBatchFailed"));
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
      setMessage(locale === "en" ? `Batch #${batch.id} stopped` : `批次 #${batch.id} 已停止`);
    } catch (error) {
      setMessage(presentError(error, "message.stopBatchFailed"));
    }
  }

  async function handleSaveCookie(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const missingFields = getMissingCookieFields(cookieFields);
    if (missingFields.length > 0) {
      setMessage(locale === "en" ? `Complete ${missingFields.join(", ")} first` : `请先填写 ${missingFields.join("、")}`);
      return;
    }

    const cookie = buildBiliCookie(cookieFields);
    setCookieLoading(true);
    setMessage(null);
    try {
      const testResult = await testBiliCookie({ cookie });
      const nextSettings = await setBiliCookie({ cookie });
      setSettings(nextSettings);
      setCookieFields(EMPTY_COOKIE_FIELDS);
      setMessage(locale === "en" ? "Credentials tested and saved. Collection can begin." : `${testResult.message}，已保存，可以开始采集`);
    } catch (error) {
      setMessage(presentError(error, "message.cookieSaveFailed"));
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
      setCookieFields(EMPTY_COOKIE_FIELDS);
      setMessage(nextSettings.bili_cookie_source === "env" ? t("message.cookieClearedEnv") : t("message.cookieCleared"));
    } catch (error) {
      setMessage(presentError(error, "message.cookieClearFailed"));
    } finally {
      setCookieLoading(false);
    }
  }

  async function handleTestCookie() {
    setCookieTesting(true);
    setMessage(null);
    try {
      const result = await testBiliCookie();
      setMessage(translateSystemMessage(result.message, locale));
    } catch (error) {
      setMessage(presentError(error, "message.cookieTestFailed"));
    } finally {
      setCookieTesting(false);
    }
  }

  return (
    <main className="app">
      <section className="workspace">
        <DashboardHeader
          tasks={tasks.length}
          batches={batches.length}
          credentialStatus={settings ? cookieSourceText[settings.bili_cookie_source] : t("app.loading")}
          credentialTone={settings?.bili_cookie_configured ? "success" : "warning"}
        />

        <div className="dashboard-grid">
          <section className="primary-stack">
            <SectionCard
              step="Step 01"
              title={t("credential.title")}
              description={`${t("credential.status")}: ${settings ? cookieSourceText[settings.bili_cookie_source] : t("app.loading")}`}
              actions={
                settings?.bili_cookie_configured ? (
                  <>
                    <ActionButton
                      type="button"
                      variant="secondary"
                      onClick={handleTestCookie}
                      disabled={cookieTesting}
                    >
                      {cookieTesting ? t("credential.testing") : t("credential.test")}
                    </ActionButton>
                    <ActionButton
                      type="button"
                      variant="ghost"
                      onClick={handleClearCookie}
                      disabled={cookieLoading || settings.bili_cookie_source === "env"}
                    >
                      {t("credential.clear")}
                    </ActionButton>
                  </>
                ) : null
              }
            >
              {settings?.bili_cookie_configured ? (
                <div className="credential-ready" role="status">
                  <span className="credential-ready-icon" aria-hidden="true">
                    ✓
                  </span>
                  <div>
                    <strong>{t("credential.ready")}</strong>
                    <p>
                      {t("credential.currentSource")}: {cookieSourceText[settings.bili_cookie_source]}. {t("credential.private")}
                    </p>
                  </div>
                </div>
              ) : (
                <form className="credential-form credential-fields-form section-form" onSubmit={handleSaveCookie}>
                  <div className="credential-fields-grid">
                    <label className="field">
                      <span>SESSDATA</span>
                      <input
                        value={cookieFields.sessdata}
                        onChange={(event) =>
                          setCookieFields((fields) => updateCookieField(fields, "sessdata", event.target.value))
                        }
                        placeholder={t("credential.sessdataPlaceholder")}
                        autoComplete="off"
                      />
                    </label>
                    <label className="field">
                      <span>bili_jct</span>
                      <input
                        value={cookieFields.biliJct}
                        onChange={(event) =>
                          setCookieFields((fields) => updateCookieField(fields, "biliJct", event.target.value))
                        }
                        placeholder={t("credential.csrfPlaceholder")}
                        autoComplete="off"
                      />
                    </label>
                    <label className="field">
                      <span>DedeUserID</span>
                      <input
                        value={cookieFields.dedeUserId}
                        onChange={(event) =>
                          setCookieFields((fields) => updateCookieField(fields, "dedeUserId", event.target.value))
                        }
                        placeholder={t("credential.userPlaceholder")}
                        autoComplete="off"
                      />
                    </label>
                  </div>
                  <label className="field cookie-extra-field">
                    <span>{t("credential.other")}</span>
                    <textarea
                      value={cookieFields.extra}
                      onChange={(event) => setCookieFields((fields) => updateCookieField(fields, "extra", event.target.value))}
                      placeholder={t("credential.otherPlaceholder")}
                      rows={2}
                    />
                  </label>
                  <div className="credential-submit-row">
                    <p>{t("credential.saveHelp")}</p>
                    <ActionButton
                      variant="primary"
                      type="submit"
                      disabled={cookieLoading || getMissingCookieFields(cookieFields).length > 0}
                    >
                      {cookieLoading ? t("credential.testing") : t("credential.testSave")}
                    </ActionButton>
                  </div>
                </form>
              )}
            </SectionCard>

            <SectionCard step="Step 02" title={t("task.createTitle")} description={t("task.createDescription")}>
              <div className="mode-switch" role="tablist" aria-label={t("task.modeLabel")}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={collectMode === "single"}
                  onClick={() => setCollectMode("single")}
                >
                  {t("task.single")}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={collectMode === "batch"}
                  onClick={() => setCollectMode("batch")}
                >
                  {t("task.batch")}
                </button>
              </div>

              {collectMode === "single" ? (
                <form className="single-form section-form" onSubmit={handleSubmit}>
                  <div className="single-input-row">
                    <label className="field wide">
                      <span>{t("task.videoInput")}</span>
                      <input
                        value={videoInput}
                        onChange={(event) => setVideoInput(event.target.value)}
                        placeholder={t("task.videoPlaceholder")}
                        required
                      />
                    </label>
                    <ActionButton variant="primary" type="submit" disabled={loading}>
                      {loading ? t("task.creating") : t("task.start")}
                    </ActionButton>
                  </div>
                  <CaptureSettings
                    maxComments={maxComments}
                    setMaxComments={setMaxComments}
                    sortMode={sortMode}
                    setSortMode={setSortMode}
                    anonymizeAuthor={anonymizeAuthor}
                    setAnonymizeAuthor={setAnonymizeAuthor}
                  />
                </form>
              ) : (
                <form className="batch-form section-form" onSubmit={handleBatchSubmit}>
                  <div className="batch-action-row">
                    <p>{t("batch.help")}</p>
                    <ActionButton
                      variant="primary"
                      type="submit"
                      disabled={batchLoading || parsedBatchInput.errors.length > 0}
                    >
                      {batchLoading ? t("task.creating") : t("batch.create")}
                    </ActionButton>
                  </div>
                  <label className="field">
                    <span>{t("batch.name")}</span>
                    <input value={batchName} onChange={(event) => setBatchName(event.target.value)} placeholder={t("batch.optional")} />
                  </label>
                  <CaptureSettings
                    maxComments={maxComments}
                    setMaxComments={setMaxComments}
                    sortMode={sortMode}
                    setSortMode={setSortMode}
                    anonymizeAuthor={anonymizeAuthor}
                    setAnonymizeAuthor={setAnonymizeAuthor}
                  />
                  <div className="batch-input-grid">
                    <label className="field textarea-field">
                      <span>{t("batch.input")}</span>
                      <textarea
                        value={batchInput}
                        onChange={(event) => setBatchInput(event.target.value)}
                        placeholder={"BV...\nhttps://www.bilibili.com/video/BV..."}
                        rows={7}
                      />
                    </label>
                    <div className="batch-preview">
                      <span className="preview-label">{t("batch.parsed")}</span>
                      <strong>{locale === "en" ? `${parsedBatchInput.bvids.length} tasks ready` : `待创建 ${parsedBatchInput.bvids.length} 个任务`}</strong>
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
                        <p>{t("batch.duplicates")}: {Array.from(new Set(parsedBatchInput.duplicates)).join(locale === "en" ? ", " : "、")}</p>
                      )}
                      {parsedBatchInput.errors.length > 0 && (
                        <div className="error-list">
                          {parsedBatchInput.errors.map((error) => (
                            <span key={`${error.line}-${error.value}`}>
                              {locale === "en" ? `Line ${error.line} is not recognized: ${error.value}` : `第 ${error.line} 行无法识别：${error.value}`}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </form>
              )}
            </SectionCard>

            {message && <div className="notice">{message}</div>}

            <SectionCard
              step="Step 03"
              title={t("results.title")}
              description={t("results.description")}
            >
              <section className="results-layout">
                <div className="results-panel tasks">
                  <div className="panel-title">
                    <div>
                      <h3>{t("results.taskList")}</h3>
                      <p>{batchFilterId ? (locale === "en" ? `Filtered by batch #${batchFilterId}` : `按批次 #${batchFilterId} 筛选`) : t("results.allTasks")}</p>
                    </div>
                    <div className="task-toolbar">
                      <select
                        value={batchFilterId ?? ""}
                        onChange={(event) => setBatchFilterId(event.target.value ? Number(event.target.value) : null)}
                      >
                        <option value="">{t("batch.all")}</option>
                        {batches.map((batch) => (
                          <option value={batch.id} key={batch.id}>
                            #{batch.id} {batch.name}
                          </option>
                        ))}
                      </select>
                      <ActionButton type="button" variant="secondary" onClick={() => refreshTasks()}>
                        {t("results.refresh")}
                      </ActionButton>
                    </div>
                  </div>
                  {batchDetail && (
                    <div className="batch-detail">
                      <div className="batch-stats">
                        <span>{t("batch.total")} {batchDetail.total_count}</span>
                        <span>{t("batch.success")} {batchDetail.success_count}</span>
                        <span>{t("batch.failed")} {batchDetail.failed_count}</span>
                        <span>{t("batch.stopped")} {batchDetail.stopped_count}</span>
                      </div>
                      <div className="batch-actions">
                        <ActionButton
                          type="button"
                          variant="ghost"
                          onClick={handleStopBatch}
                          disabled={!["pending", "running"].includes(batchDetail.status)}
                        >
                          {t("batch.stop")}
                        </ActionButton>
                        <a href={batchExportUrl(batchDetail.id, "csv")}>{locale === "en" ? "Batch CSV" : "批次 CSV"}</a>
                        <a href={batchExportUrl(batchDetail.id, "json")}>{locale === "en" ? "Batch JSON" : "批次 JSON"}</a>
                      </div>
                    </div>
                  )}
                  <div className="task-list">
                    {tasks.length === 0 && <EmptyState>{t("results.noTasks")}</EmptyState>}
                    {tasks.map((task) => (
                      <button
                        className={`task ${task.id === selectedTaskId ? "active" : ""}`}
                        key={task.id}
                        type="button"
                        onClick={() => setSelectedTaskId(task.id)}
                      >
                        <span className={`status ${task.status}`}>{statusText[task.status]}</span>
                        <strong>{task.video?.title ?? (locale === "en" ? `Video #${task.video_id}` : `视频 #${task.video_id}`)}</strong>
                        <small>
                          #{task.id} · {formatTaskProgress(task, locale)} · {formatTime(task.created_at, locale)}
                        </small>
                        <small>
                          {t("results.interface")} {task.comment_api_strategy === "legacy_first" ? t("results.legacy") : t("results.auto")}
                          {task.error_source ? ` · ${t("results.source")} ${errorSourceText(task.error_source)}` : ""}
                        </small>
                        {task.batch_id && <small>{t("app.batches")} #{task.batch_id}</small>}
                        {task.error_message && <em>{translateSystemMessage(task.error_message, locale)}</em>}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="results-panel comments">
                  <div className="panel-title">
                    <div>
                      <h3>{t("results.comments")}</h3>
                      <p>{selectedTask ? (locale === "en" ? `Task #${selectedTask.id} · ${commentTotal} comments` : `任务 #${selectedTask.id}，共 ${commentTotal} 条`) : t("results.chooseTask")}</p>
                      {selectedTask?.error_source && (
                        <p>{t("results.failureSource")}: {errorSourceText(selectedTask.error_source)}</p>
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
                    placeholder={t("results.search")}
                    disabled={!selectedTask}
                  />
                  <div className="comment-list">
                    {selectedTask && comments.length === 0 && <EmptyState>{t("results.noComments")}</EmptyState>}
                    {!selectedTask && <EmptyState>{t("results.chooseTaskHelp")}</EmptyState>}
                    {comments.map((comment) => (
                      <article className="comment" key={comment.id}>
                        <p>{comment.message}</p>
                        <footer>
                          <span>{comment.author_name ?? t("results.anonymous")}</span>
                          <span>{t("results.likes")} {comment.like_count}</span>
                          <span>{t("results.replies")} {comment.reply_count}</span>
                          <span>{formatUnixTime(comment.ctime, locale)}</span>
                          <span>rpid {comment.rpid}</span>
                        </footer>
                      </article>
                    ))}
                  </div>
                  {selectedTask && commentTotal > COMMENT_PAGE_SIZE && (
                    <div className="pagination">
                      <ActionButton
                        type="button"
                        variant="secondary"
                        disabled={commentPage <= 1}
                        onClick={() => setCommentPage((page) => page - 1)}
                      >
                        {t("results.previous")}
                      </ActionButton>
                      <span>
                        {commentPage} / {totalCommentPages}
                      </span>
                      <ActionButton
                        type="button"
                        variant="secondary"
                        disabled={commentPage >= totalCommentPages}
                        onClick={() => setCommentPage((page) => page + 1)}
                      >
                        {t("results.next")}
                      </ActionButton>
                    </div>
                  )}
                </div>
              </section>
            </SectionCard>
          </section>

          <aside className="guide-sidebar">
            <QuickGuide />
          </aside>
        </div>
      </section>
      <footer className="developer-footer">
        <span>{t("footer.developer")}</span>
        <span>{t("footer.wechat")}</span>
        <span>{t("footer.email")}</span>
      </footer>
    </main>
  );
}

function DashboardHeader({
  tasks,
  batches,
  credentialStatus,
  credentialTone
}: {
  tasks: number;
  batches: number;
  credentialStatus: string;
  credentialTone: "success" | "warning";
}) {
  const { locale, setLocale, t } = useI18n();
  return (
    <header className="dashboard-header">
      <div>
        <h1>{t("app.title")}</h1>
        <p>{t("app.summary")}</p>
      </div>
      <div className="header-side">
        <div className="locale-switch" role="group" aria-label={t("locale.label")}>
          <button type="button" aria-pressed={locale === "en"} onClick={() => setLocale("en")}>EN</button>
          <button type="button" aria-pressed={locale === "zh-CN"} onClick={() => setLocale("zh-CN")}>中文</button>
        </div>
        <div className="status-row" aria-label={t("app.overview")}>
          <StatusBadge label={t("app.tasks")} value={tasks} />
          <StatusBadge label={t("app.batches")} value={batches} />
          <StatusBadge label={t("app.credentials")} value={credentialStatus} tone={credentialTone} />
        </div>
      </div>
    </header>
  );
}

function StatusBadge({
  label,
  value,
  tone = "neutral"
}: {
  label: string;
  value: number | string;
  tone?: "neutral" | "success" | "warning";
}) {
  return (
    <span className="status-badge" data-tone={tone}>
      <span>{label}</span>
      <strong>{value}</strong>
    </span>
  );
}

function SectionCard({
  step,
  title,
  description,
  actions,
  children
}: {
  step: string;
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="section-card">
      <div className="section-card-header">
        <div>
          <StepLabel>{step}</StepLabel>
          <h2>{title}</h2>
          {description && <p>{description}</p>}
        </div>
        {actions && <div className="section-actions">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

function StepLabel({ children }: { children: ReactNode }) {
  return <span className="step-label">{children}</span>;
}

function ActionButton({
  variant = "secondary",
  className = "",
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost";
}) {
  return (
    <button className={`action-button ${variant} ${className}`.trim()} {...props}>
      {children}
    </button>
  );
}

function QuickGuide() {
  const { t } = useI18n();
  const tutorialSteps = [
    { title: t("guide.step1Title"), body: t("guide.step1Body") },
    { title: t("guide.step2Title"), body: t("guide.step2Body") },
    { title: t("guide.step3Title"), body: t("guide.step3Body") },
    { title: t("guide.step4Title"), body: t("guide.step4Body") },
    { title: t("guide.step5Title"), body: t("guide.step5Body") },
  ];
  return (
    <div className="guide-stack">
      <section className="guide-card">
        <StepLabel>{t("guide.label")}</StepLabel>
        <h2>{t("guide.title")}</h2>
        <ol>
          {tutorialSteps.map((step, index) => (
            <li key={step.title}>
              <span>{String(index + 1).padStart(2, "0")}</span>
              <div>
                <strong>{step.title}</strong>
                <p>{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>
      <section className="guide-card subtle">
        <StepLabel>{t("guide.caution")}</StepLabel>
        <h2>{t("guide.cautionTitle")}</h2>
        <ul>
          <li>{t("guide.note1")}</li>
          <li>{t("guide.note2")}</li>
          <li>{t("guide.note3")}</li>
          <li>{t("guide.note4")}</li>
        </ul>
      </section>
    </div>
  );
}

function EmptyState({ children }: { children: ReactNode }) {
  return <p className="empty-state">{children}</p>;
}

function CaptureSettings({
  maxComments,
  setMaxComments,
  sortMode,
  setSortMode,
  anonymizeAuthor,
  setAnonymizeAuthor
}: {
  maxComments: number;
  setMaxComments(value: number): void;
  sortMode: SortMode;
  setSortMode(value: SortMode): void;
  anonymizeAuthor: boolean;
  setAnonymizeAuthor(value: boolean): void;
}) {
  const { t } = useI18n();
  return (
    <div className="settings-strip" aria-label={t("settings.label")}>
      <label className="field metric-field">
        <span>{t("settings.maximum")}</span>
        <input
          type="number"
          min={0}
          value={maxComments}
          onChange={(event) => setMaxComments(Number(event.target.value))}
        />
        <small>{t("settings.zeroAll")}</small>
      </label>
      <label className="field">
        <span>{t("settings.sort")}</span>
        <select value={sortMode} onChange={(event) => setSortMode(event.target.value as SortMode)}>
          <option value="time">{t("settings.time")}</option>
          <option value="hot">{t("settings.hot")}</option>
        </select>
      </label>
      <label className="toggle-field">
        <input
          type="checkbox"
          checked={anonymizeAuthor}
          onChange={(event) => setAnonymizeAuthor(event.target.checked)}
        />
        <span>{t("settings.anonymize")}</span>
      </label>
    </div>
  );
}
