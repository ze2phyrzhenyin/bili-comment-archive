import { createContext, ReactNode, useContext, useEffect, useMemo, useState } from "react";

export type Locale = "en" | "zh-CN";

const entries = {
  "app.title": { en: "BComment Archive", "zh-CN": "哔评录" },
  "app.summary": { en: "A compliance-conscious workspace for collecting first-level comments from public Bilibili videos, reviewing tasks and exporting research data.", "zh-CN": "面向 B 站公开视频的一级评论采集工作台。配置 Cookie、排队采集、检索评论并导出结果。" },
  "app.overview": { en: "Runtime overview", "zh-CN": "运行概览" },
  "app.tasks": { en: "Tasks", "zh-CN": "任务" },
  "app.batches": { en: "Batches", "zh-CN": "批次" },
  "app.credentials": { en: "Credentials", "zh-CN": "凭据" },
  "app.loading": { en: "Loading", "zh-CN": "加载中" },
  "locale.label": { en: "Language", "zh-CN": "语言" },
  "credential.title": { en: "Access credentials", "zh-CN": "访问凭据" },
  "credential.status": { en: "Status", "zh-CN": "状态" },
  "credential.test": { en: "Test again", "zh-CN": "重新测试" },
  "credential.testing": { en: "Testing", "zh-CN": "测试中" },
  "credential.clear": { en: "Clear", "zh-CN": "清除" },
  "credential.ready": { en: "Credentials are valid. Collection can begin.", "zh-CN": "凭据可用，可以开始采集" },
  "credential.currentSource": { en: "Current source", "zh-CN": "当前来源" },
  "credential.private": { en: "The page never displays the Cookie value. Clear the current credentials before entering replacements.", "zh-CN": "页面不会回显 Cookie 明文；需要更换时先清除后重新填写。" },
  "credential.sessdataPlaceholder": { en: "Copy the value after SESSDATA= in the Cookie header", "zh-CN": "从 Cookie 里的 SESSDATA= 后面复制" },
  "credential.csrfPlaceholder": { en: "Copy the value after bili_jct= in the Cookie header", "zh-CN": "从 Cookie 里的 bili_jct= 后面复制" },
  "credential.userPlaceholder": { en: "Copy the value after DedeUserID= in the Cookie header", "zh-CN": "从 Cookie 里的 DedeUserID= 后面复制" },
  "credential.other": { en: "Other Cookie fields", "zh-CN": "其他 Cookie 字段" },
  "credential.otherPlaceholder": { en: "Optional, for example b_nut=...; buvid3=.... Do not repeat the three fields above.", "zh-CN": "可选，例如 b_nut=...; buvid3=...。不要重复填写上面的三个字段。" },
  "credential.saveHelp": { en: "The candidate credentials are tested first and saved only after a successful check. Failed tests leave the fields intact for correction.", "zh-CN": "点击后会先测试候选凭据；只有通过测试才会保存。测试失败时字段不会被清空。" },
  "credential.testSave": { en: "Test and save", "zh-CN": "测试并保存" },
  "credential.none": { en: "Not configured", "zh-CN": "未配置" },
  "credential.runtime": { en: "Configured on this server", "zh-CN": "已配置" },
  "credential.env": { en: "Environment variable", "zh-CN": "来自环境变量" },
  "task.createTitle": { en: "Create a collection task", "zh-CN": "创建采集任务" },
  "task.createDescription": { en: "Choose either one video or a conservative batch queue.", "zh-CN": "每次选择一种模式：单个视频或批量队列。" },
  "task.modeLabel": { en: "Collection mode", "zh-CN": "采集模式" },
  "task.single": { en: "Single video", "zh-CN": "单个视频" },
  "task.batch": { en: "Batch queue", "zh-CN": "批量队列" },
  "task.videoInput": { en: "Video URL or BV identifier", "zh-CN": "视频 URL 或 BV 号" },
  "task.videoPlaceholder": { en: "https://www.bilibili.com/video/BV... or BV...", "zh-CN": "https://www.bilibili.com/video/BV... 或 BV..." },
  "task.start": { en: "Start collection", "zh-CN": "开始采集" },
  "task.creating": { en: "Creating", "zh-CN": "创建中" },
  "batch.help": { en: "Enter one video link or BV identifier per line. Duplicates are removed and tasks run serially at a conservative rate.", "zh-CN": "每行一个视频链接或 BV 号。系统会自动去重，并使用保守节奏串行采集。" },
  "batch.create": { en: "Create batch", "zh-CN": "创建批次" },
  "batch.name": { en: "Batch name", "zh-CN": "批次名称" },
  "batch.optional": { en: "Optional", "zh-CN": "可选" },
  "batch.input": { en: "Batch input", "zh-CN": "批量输入" },
  "batch.parsed": { en: "Parsed input", "zh-CN": "解析结果" },
  "batch.duplicates": { en: "Duplicates removed", "zh-CN": "已去重" },
  "batch.all": { en: "All batches", "zh-CN": "全部批次" },
  "batch.stop": { en: "Stop batch", "zh-CN": "停止批次" },
  "batch.total": { en: "Total", "zh-CN": "总数" },
  "batch.success": { en: "Succeeded", "zh-CN": "成功" },
  "batch.failed": { en: "Failed", "zh-CN": "失败" },
  "batch.stopped": { en: "Stopped", "zh-CN": "停止" },
  "results.title": { en: "Tasks and exports", "zh-CN": "任务列表 / 导出" },
  "results.description": { en: "Select a task to review comments, then export CSV or JSON when complete.", "zh-CN": "选择任务查看评论，完成后导出 CSV 或 JSON。" },
  "results.taskList": { en: "Task list", "zh-CN": "任务列表" },
  "results.allTasks": { en: "All tasks", "zh-CN": "全部任务" },
  "results.refresh": { en: "Refresh", "zh-CN": "刷新" },
  "results.noTasks": { en: "No tasks yet", "zh-CN": "暂无任务" },
  "results.comments": { en: "Comments", "zh-CN": "评论列表" },
  "results.chooseTask": { en: "Select a task", "zh-CN": "请选择任务" },
  "results.chooseTaskHelp": { en: "Select a task on the left to review its comments", "zh-CN": "请选择左侧任务查看评论" },
  "results.noComments": { en: "No comments", "zh-CN": "暂无评论" },
  "results.search": { en: "Search comment text", "zh-CN": "搜索评论关键词" },
  "results.anonymous": { en: "Anonymous author", "zh-CN": "匿名作者" },
  "results.likes": { en: "Likes", "zh-CN": "赞" },
  "results.replies": { en: "Replies", "zh-CN": "回复" },
  "results.previous": { en: "Previous", "zh-CN": "上一页" },
  "results.next": { en: "Next", "zh-CN": "下一页" },
  "results.interface": { en: "API strategy", "zh-CN": "接口" },
  "results.legacy": { en: "Legacy endpoint first", "zh-CN": "旧接口优先" },
  "results.auto": { en: "Automatic", "zh-CN": "自动" },
  "results.source": { en: "Source", "zh-CN": "来源" },
  "results.failureSource": { en: "Failure source", "zh-CN": "失败来源" },
  "settings.label": { en: "Collection settings", "zh-CN": "采集参数" },
  "settings.maximum": { en: "Maximum comments", "zh-CN": "最大评论数" },
  "settings.zeroAll": { en: "0 requests all available first-level comments", "zh-CN": "0 表示全部" },
  "settings.sort": { en: "Sort", "zh-CN": "排序" },
  "settings.time": { en: "By time", "zh-CN": "按时间" },
  "settings.hot": { en: "By popularity", "zh-CN": "按热度" },
  "settings.anonymize": { en: "Anonymize authors", "zh-CN": "匿名化作者" },
  "guide.label": { en: "Guide", "zh-CN": "指南" },
  "guide.title": { en: "Collection guide", "zh-CN": "采集教程" },
  "guide.caution": { en: "Important", "zh-CN": "注意" },
  "guide.cautionTitle": { en: "Responsible-use notes", "zh-CN": "注意事项" },
  "guide.note1": { en: "Collect first-level comments only; nested replies are excluded.", "zh-CN": "只采集一级评论，不抓楼中楼。" },
  "guide.note2": { en: "Author anonymization is enabled by default; confirm the lawful purpose before exporting.", "zh-CN": "默认匿名化作者，导出前先确认用途。" },
  "guide.note3": { en: "Tasks stop when authentication, risk-control or an unavailable comment area is detected.", "zh-CN": "出现鉴权、风控或空评论区时任务会停止。" },
  "guide.note4": { en: "Batch jobs use a conservative serial rate and never attempt to bypass platform controls.", "zh-CN": "批量采集会使用保守串行节奏，不尝试绕过平台控制。" },
  "guide.step1Title": { en: "Prepare a lawful Cookie", "zh-CN": "准备 Cookie" },
  "guide.step1Body": { en: "Sign in to Bilibili in your browser and open a video. In Developer Tools, inspect a bilibili.com request and copy SESSDATA, bili_jct and DedeUserID from the Cookie request header into the credential fields.", "zh-CN": "在浏览器登录 B 站并打开视频页。在开发者工具的 Network 面板中检查 bilibili.com 请求，从 Cookie 请求头复制 SESSDATA、bili_jct 和 DedeUserID。" },
  "guide.step2Title": { en: "Test credentials", "zh-CN": "测试凭据" },
  "guide.step2Body": { en: "Test and save uses a low-risk account-status endpoint. Credentials are saved only when the test succeeds; failed tests keep the fields available for correction.", "zh-CN": "点击“测试并保存”会先访问低风险账号状态接口。只有测试通过才会保存，失败时字段会保留以便修正。" },
  "guide.step3Title": { en: "Enter videos", "zh-CN": "填写视频" },
  "guide.step3Body": { en: "Use a complete video URL or BV identifier for one task, or enter one item per line for a deduplicated batch.", "zh-CN": "单个任务填写完整视频链接或 BV 号；批量队列每行一项，系统会自动提取并去重。" },
  "guide.step4Title": { en: "Set the boundary", "zh-CN": "设置采集边界" },
  "guide.step4Body": { en: "Start with a modest maximum such as 200. A value of 0 requests all available first-level comments; request pacing remains conservative.", "zh-CN": "建议先用 200 验证。0 表示请求全部可用一级评论，请求节奏仍由系统保守控制。" },
  "guide.step5Title": { en: "Run and export", "zh-CN": "启动并导出" },
  "guide.step5Body": { en: "Monitor task status, open a task to review comments, then export CSV or JSON. Authentication or risk-control signals stop the task and remain visible.", "zh-CN": "创建任务后观察状态，点选任务查看评论并导出 CSV 或 JSON；鉴权或风控信号会停止任务并显示来源。" },
  "status.pending": { en: "Queued", "zh-CN": "等待中" },
  "status.running": { en: "Collecting", "zh-CN": "采集中" },
  "status.success": { en: "Succeeded", "zh-CN": "成功" },
  "status.failed": { en: "Failed", "zh-CN": "失败" },
  "status.stopped": { en: "Stopped", "zh-CN": "已停止" },
  "source.video_info": { en: "Video information endpoint", "zh-CN": "视频信息接口" },
  "source.wbi_main": { en: "Current lazy-load endpoint", "zh-CN": "当前懒加载接口" },
  "source.legacy": { en: "Legacy pagination endpoint", "zh-CN": "旧翻页接口" },
  "source.comment_area": { en: "Comment area", "zh-CN": "评论区" },
  "source.batch": { en: "Batch control", "zh-CN": "批次控制" },
  "source.task": { en: "Task execution", "zh-CN": "任务执行" },
  "source.video_record": { en: "Video record", "zh-CN": "视频记录" },
  "message.loadSettingsFailed": { en: "Unable to load credential settings", "zh-CN": "加载设置失败" },
  "message.loadBatchesFailed": { en: "Unable to load batches", "zh-CN": "加载批次失败" },
  "message.loadTasksFailed": { en: "Unable to load tasks", "zh-CN": "加载任务失败" },
  "message.loadCommentsFailed": { en: "Unable to load comments", "zh-CN": "加载评论失败" },
  "message.createTaskFailed": { en: "Unable to create the task", "zh-CN": "创建任务失败" },
  "message.invalidBatch": { en: "Enter at least one valid BV identifier or video URL", "zh-CN": "请至少输入一个有效的 BV 号或视频 URL" },
  "message.createBatchFailed": { en: "Unable to create the batch", "zh-CN": "创建批次失败" },
  "message.stopBatchFailed": { en: "Unable to stop the batch", "zh-CN": "停止批次失败" },
  "message.cookieSaveFailed": { en: "Unable to test or save the Cookie", "zh-CN": "测试或保存 Cookie 失败" },
  "message.cookieClearedEnv": { en: "Page credentials cleared; the environment variable remains active", "zh-CN": "已清除页面 Cookie，当前使用环境变量" },
  "message.cookieCleared": { en: "Cookie cleared", "zh-CN": "Cookie 已清除" },
  "message.cookieClearFailed": { en: "Unable to clear the Cookie", "zh-CN": "清除 Cookie 失败" },
  "message.cookieTestFailed": { en: "Unable to test the Cookie", "zh-CN": "测试 Cookie 失败" },
  "footer.developer": { en: "Developer contact", "zh-CN": "开发者联系方式" },
  "footer.wechat": { en: "WeChat cebasmonde", "zh-CN": "微信 cebasmonde" },
  "footer.email": { en: "Email zephyr2515 at gmail dot com", "zh-CN": "邮箱 zephyr2515 at gmail dot com" },
} as const;

export type MessageKey = keyof typeof entries;

interface I18nValue {
  locale: Locale;
  setLocale(locale: Locale): void;
  t(key: MessageKey): string;
}

const I18nContext = createContext<I18nValue | null>(null);
const STORAGE_KEY = "bcomment-ui-locale";

function initialLocale(): Locale {
  const stored = window.localStorage.getItem(STORAGE_KEY);
  if (stored === "en" || stored === "zh-CN") return stored;
  return window.navigator.language.toLowerCase().startsWith("zh") ? "zh-CN" : "en";
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState<Locale>(initialLocale);

  useEffect(() => {
    window.localStorage.setItem(STORAGE_KEY, locale);
    document.documentElement.lang = locale;
    document.title = entries["app.title"][locale];
  }, [locale]);

  const value = useMemo<I18nValue>(() => ({
    locale,
    setLocale,
    t: (key) => entries[key][locale],
  }), [locale]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const value = useContext(I18nContext);
  if (!value) throw new Error("useI18n must be used within I18nProvider");
  return value;
}

const englishLegacyMessages: Record<string, string> = {
  "需要合法授权或接口不可用": "Lawful authorization is required or the upstream endpoint is unavailable",
  "请输入有效的 B 站视频 URL 或 BV 号": "Enter a valid Bilibili video URL or BV identifier",
  "尚未配置 Cookie": "No Cookie is configured",
  "Cookie 可访问接口，当前处于登录状态": "The Cookie can access the endpoint and the account is signed in",
  "Cookie 可访问接口，但未确认登录状态": "The Cookie can access the endpoint, but sign-in status is unconfirmed",
  "Cookie 可访问接口": "The Cookie can access the endpoint",
  "请至少输入一个有效的 BV 号或视频 URL": "Enter at least one valid BV identifier or video URL",
  "批次不存在": "The batch does not exist",
  "任务不存在": "The task does not exist",
  "用户停止批次": "The batch was stopped by the user",
  "视频记录不存在": "The video record does not exist",
  "评论区为空或已关闭": "The comment area is empty or closed",
  "Cookie 不能为空": "Cookie cannot be empty",
  "Cookie 不能包含换行": "Cookie cannot contain line breaks",
  "Cookie 过长": "Cookie is too long",
  "Cookie 格式无效": "Cookie format is invalid",
  "Cookie 格式无效，请使用 name=value; name2=value2": "Cookie format is invalid; use name=value; name2=value2",
  "Cookie 名称格式无效": "A Cookie field name is invalid",
  "视频不存在或无法访问": "The video does not exist or cannot be accessed",
  "B站接口返回了非 JSON 数据": "The Bilibili endpoint returned non-JSON data",
  "B站接口返回格式异常": "The Bilibili response format is invalid",
  "账号状态接口返回格式异常": "The account-status response format is invalid",
  "评论接口返回格式异常": "The comment response format is invalid",
  "评论列表返回格式异常": "The comment list response format is invalid",
  "旧评论接口返回格式异常": "The legacy comment response format is invalid",
  "旧评论列表返回格式异常": "The legacy comment list response format is invalid",
};

export function translateSystemMessage(message: string, locale: Locale): string {
  if (locale !== "en") return message;
  if (englishLegacyMessages[message]) return englishLegacyMessages[message];
  return message
    .replace(/^请求失败：HTTP (\d+)$/, "Request failed: HTTP $1")
    .replace(/^B站接口暂时不可用：HTTP (\d+)$/, "The Bilibili endpoint is temporarily unavailable: HTTP $1")
    .replace(/^B站接口返回 HTTP (\d+)$/, "The Bilibili endpoint returned HTTP $1")
    .replace(/^网络请求失败，已重试 (\d+) 次$/, "The network request failed after $1 attempts")
    .replace(/^第 (\d+) 行输入无效：/, "Invalid input on line $1: ")
    .replace(/^任务执行失败：/, "Task execution failed: ");
}
