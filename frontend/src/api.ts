export type SortMode = "time" | "hot";
export type CommentApiStrategy = "auto" | "legacy_first";
export type TaskStatus = "pending" | "running" | "success" | "failed" | "stopped";
export type CookieSource = "none" | "runtime" | "env";

export interface CreateTaskPayload {
  video_url_or_bvid: string;
  max_comments: number;
  sort_mode: SortMode;
  comment_api_strategy: CommentApiStrategy;
  request_interval_seconds: number;
  anonymize_author: boolean;
}

export interface CreateBatchPayload {
  name?: string;
  video_url_or_bvids: string[];
  max_comments: number;
  sort_mode: SortMode;
  comment_api_strategy: CommentApiStrategy;
  request_interval_seconds: number;
  anonymize_author: boolean;
  batch_interval_seconds: number;
  max_concurrency: number;
}

export interface Settings {
  bili_cookie_configured: boolean;
  bili_cookie_source: CookieSource;
}

export interface SetBiliCookiePayload {
  cookie: string;
}

export type TestBiliCookiePayload = Partial<SetBiliCookiePayload>;

export interface BiliCookieTestResult {
  ok: boolean;
  message: string;
  is_login: boolean | null;
}

export interface Video {
  id: number;
  bvid: string;
  aid: number;
  title: string;
  owner_name: string | null;
  created_at: string;
}

export interface CrawlTask {
  id: number;
  batch_id: number | null;
  video_id: number;
  status: TaskStatus;
  max_comments: number;
  fetched_count: number;
  error_message: string | null;
  error_source: string | null;
  sort_mode: SortMode;
  comment_api_strategy: CommentApiStrategy;
  request_interval_seconds: number;
  anonymize_author: boolean;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  video: Video | null;
}

export interface Batch {
  id: number;
  name: string;
  status: TaskStatus;
  total_count: number;
  success_count: number;
  failed_count: number;
  stopped_count: number;
  batch_interval_seconds: number;
  max_concurrency: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface BatchDetail extends Batch {
  tasks: CrawlTask[];
}

export interface CommentItem {
  id: number;
  task_id: number;
  video_id: number;
  rpid: number;
  oid: number;
  root: number;
  parent: number;
  message: string;
  like_count: number;
  reply_count: number;
  ctime: number | null;
  author_name: string | null;
  author_mid_hash: string | null;
  created_at: string;
}

export interface CommentPage {
  total: number;
  page: number;
  page_size: number;
  items: CommentItem[];
}

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init
  });
  if (!response.ok) {
    let detail = `Request failed: HTTP ${response.status}`;
    try {
      const body = (await response.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch {
      // Keep the HTTP fallback message.
    }
    throw new Error(detail);
  }
  return (await response.json()) as T;
}

export function createTask(payload: CreateTaskPayload): Promise<CrawlTask> {
  return request<CrawlTask>("/api/tasks", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export function getSettings(): Promise<Settings> {
  return request<Settings>("/api/settings");
}

export function setBiliCookie(payload: SetBiliCookiePayload): Promise<Settings> {
  return request<Settings>("/api/settings/bili-cookie", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export function clearBiliCookie(): Promise<Settings> {
  return request<Settings>("/api/settings/bili-cookie", { method: "DELETE" });
}

export function testBiliCookie(payload?: TestBiliCookiePayload): Promise<BiliCookieTestResult> {
  return request<BiliCookieTestResult>("/api/settings/bili-cookie/test", {
    method: "POST",
    body: payload ? JSON.stringify(payload) : undefined
  });
}

export function createBatch(payload: CreateBatchPayload): Promise<BatchDetail> {
  return request<BatchDetail>("/api/batches", {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export function listTasks(batchId?: number | null): Promise<CrawlTask[]> {
  const params = new URLSearchParams();
  if (batchId) params.set("batch_id", String(batchId));
  const query = params.toString();
  return request<CrawlTask[]>(`/api/tasks${query ? `?${query}` : ""}`);
}

export function getTask(taskId: number): Promise<CrawlTask> {
  return request<CrawlTask>(`/api/tasks/${taskId}`);
}

export function listBatches(): Promise<Batch[]> {
  return request<Batch[]>("/api/batches");
}

export function getBatch(batchId: number): Promise<BatchDetail> {
  return request<BatchDetail>(`/api/batches/${batchId}`);
}

export function stopBatch(batchId: number): Promise<BatchDetail> {
  return request<BatchDetail>(`/api/batches/${batchId}/stop`, { method: "POST" });
}

export function listComments(taskId: number, search: string, page = 1, pageSize = 20): Promise<CommentPage> {
  const params = new URLSearchParams({
    page: String(page),
    page_size: String(pageSize)
  });
  if (search.trim()) params.set("search", search.trim());
  return request<CommentPage>(`/api/tasks/${taskId}/comments?${params.toString()}`);
}

export function exportUrl(taskId: number, format: "csv" | "json"): string {
  return `${API_BASE}/api/tasks/${taskId}/export?format=${format}`;
}

export function batchExportUrl(batchId: number, format: "csv" | "json"): string {
  return `${API_BASE}/api/batches/${batchId}/export?format=${format}`;
}
