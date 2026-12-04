import { env } from "cloudflare:workers";

import type {
  AccountAdminRow,
  AccountImportResult,
  AccountQueryStatus,
  AccountStageBand,
  AccountStageLabel,
  AccountsPayload,
  DashboardAccountRow,
  DashboardPayload,
  RefreshPayload,
} from "@/lib/bi-types";

const REFRESH_WINDOW_MS = 24 * 60 * 60 * 1000;
const REFRESH_BATCH_SIZE = 10;
const TIKTOK_PROFILE_TIMEOUT_MS = 30_000;
const SNAPSHOT_TIME_ZONE = "Asia/Shanghai";
const TIKTOK_PUBLIC_PROFILE_DATA_SOURCE = "TikTok 公开主页";
const TIKTOK_NOT_FOUND_STATUS_CODES = new Set([10221]);
const TIKTOK_PROFILE_DATA_PATTERN =
  /<script[^>]+id=["']__UNIVERSAL_DATA_FOR_REHYDRATION__["'][^>]*>([\s\S]*?)<\/script>/i;
const TIKTOK_PROFILE_HEADERS = {
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

type JsonRecord = Record<string, unknown>;

type ProfileRow = {
  username: string;
  owner_name: string;
  login_phone: string;
  registered_at: string;
  storefront_status: string;
  cart_status: string;
  operation_notes: string;
  created_at: number;
  updated_at: number;
};

type SnapshotRow = {
  username: string;
  snapshot_date: string;
  creator_uid: string;
  display_name: string;
  follower_count: number | null;
  like_count: number | null;
  following_count: number | null;
  today_video_count: number | null;
  today_video_validation: string;
  query_status: string;
  data_source: string;
  profile_url: string;
  fastmoss_validation: string;
  captured_at: number;
  refresh_error: string;
  raw_response_json: string;
};

type SnapshotPersistenceInput = {
  username: string;
  snapshotDate: string;
  creatorUid: string;
  displayName: string;
  followerCount: number | null;
  likeCount: number | null;
  followingCount: number | null;
  // Undefined preserves a same-day value when this refresh did not run the video collector.
  todayVideoCount?: number | null;
  todayVideoValidation?: string;
  queryStatus: AccountQueryStatus;
  dataSource: string;
  profileUrl: string;
  fastMossValidation: string;
  capturedAt: number;
  refreshError: string;
  rawResponseJson: string;
};

type FetchedSnapshot =
  | {
      state: "success";
      record: SnapshotPersistenceInput;
    }
  | {
      state: "data_insufficient";
      record: SnapshotPersistenceInput;
    }
  | {
      state: "not_found";
      record: SnapshotPersistenceInput;
    };

type SaveAccountProfileInput = {
  originalUsername?: unknown;
  username?: unknown;
  ownerName?: unknown;
  loginPhone?: unknown;
  registeredAt?: unknown;
  storefrontStatus?: unknown;
  cartStatus?: unknown;
  operationNotes?: unknown;
};

type RefreshBatchOptions = {
  snapshotDate?: string;
  todayVideoMetrics?: Record<string, TodayVideoMetric>;
};

export type TodayVideoMetric = {
  count: number | null;
  validation: string;
};

function getDatabase() {
  if (!env.DB) {
    throw new Error("站点数据库尚未就绪。");
  }
  return env.DB;
}

function normalizeUsername(value: unknown) {
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!text) return "";
  return text.startsWith("@") ? text : `@${text}`;
}

function normalizeText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeDateOnly(value: unknown) {
  const excelSerial = typeof value === "number" ? value : Number.NaN;
  if (Number.isInteger(excelSerial) && excelSerial >= 20_000 && excelSerial <= 80_000) {
    return new Date(Date.UTC(1899, 11, 30) + excelSerial * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
  }
  const text = normalizeText(value);
  if (!text) return "";
  if (/^\d{5}$/.test(text)) {
    const serial = Number(text);
    if (serial >= 20_000 && serial <= 80_000) {
      return new Date(Date.UTC(1899, 11, 30) + serial * 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10);
    }
  }
  const dateMatch = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (!dateMatch) return text.slice(0, 10);
  const [, year, month, day] = dateMatch;
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

function normalizeSnapshotDate(value: unknown) {
  const normalized = normalizeDateOnly(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return "";
  const [year, month, day] = normalized.split("-").map(Number);
  const candidate = new Date(Date.UTC(year, month - 1, day));
  return candidate.getUTCFullYear() === year && candidate.getUTCMonth() === month - 1 && candidate.getUTCDate() === day
    ? normalized
    : "";
}

function timestampToIso(timestamp: number | null) {
  if (!timestamp || !Number.isFinite(timestamp)) return null;
  return new Date(timestamp).toISOString();
}

function snapshotDateFromTimestamp(timestamp: number) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: SNAPSHOT_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(timestamp));
  const values = Object.fromEntries(
    parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]),
  );
  return `${values.year}-${values.month}-${values.day}`;
}

function shiftDate(dateString: string, deltaDays: number) {
  const [year, month, day] = dateString.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return shifted.toISOString().slice(0, 10);
}

function numberValue(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : {};
}

function readString(value: unknown, fallback = "") {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

export function normalizeTodayVideoMetrics(value: unknown): Record<string, TodayVideoMetric> {
  const normalized: Record<string, TodayVideoMetric> = {};
  for (const [usernameInput, metricInput] of Object.entries(asRecord(value))) {
    const username = normalizeUsername(usernameInput);
    const metric = asRecord(metricInput);
    const countInput = metric.count;
    const count = countInput === null ? null : numberValue(countInput);
    if (!username || (countInput !== null && count === null)) continue;

    normalized[username] = {
      count: count === null ? null : Math.max(0, Math.floor(count)),
      validation: readString(
        metric.validation,
        count === null ? "TikTok 公开视频列表数据不足" : "TikTok 公开视频列表按发布时间核对",
      ),
    };
  }
  return normalized;
}

function queryStatusFromValue(value: unknown): AccountQueryStatus {
  const text = normalizeText(value);
  if (
    text === "成功" ||
    text === "数据不足" ||
    text === "账号未找到" ||
    text === "刷新失败" ||
    text === "未刷新"
  ) {
    return text;
  }
  return text ? "刷新失败" : "未刷新";
}

function snapshotHasTikTokNotFoundStatus(
  snapshot: Pick<SnapshotRow, "raw_response_json"> | null | undefined,
) {
  const rawResponse = normalizeText(snapshot?.raw_response_json);
  if (!rawResponse || rawResponse === "{}") return false;

  try {
    const payload = asRecord(JSON.parse(rawResponse));
    const publicProfile = asRecord(payload.publicProfile);
    const statusCode = numberValue(publicProfile.statusCode);
    return statusCode !== null && TIKTOK_NOT_FOUND_STATUS_CODES.has(statusCode);
  } catch {
    return false;
  }
}

function videoTotalFromSnapshot(snapshot: Pick<SnapshotRow, "raw_response_json"> | null | undefined) {
  const rawResponse = normalizeText(snapshot?.raw_response_json);
  if (!rawResponse || rawResponse === "{}") return null;

  try {
    const payload = asRecord(JSON.parse(rawResponse));
    const publicProfile = asRecord(payload.publicProfile);
    return numberValue(asRecord(publicProfile.stats).videoCount);
  } catch {
    return null;
  }
}

function queryStatusFromSnapshot(
  snapshot: Pick<SnapshotRow, "query_status" | "fastmoss_validation" | "raw_response_json"> | null | undefined,
) {
  const status = queryStatusFromValue(snapshot?.query_status);
  if (status === "数据不足" && snapshotHasTikTokNotFoundStatus(snapshot)) {
    return "账号未找到" as const;
  }
  // An empty creator_search response means FastMoss did not return data, not that the account is absent.
  if (status === "账号未找到" && normalizeText(snapshot?.fastmoss_validation) === "creator_search 空结果") {
    return "数据不足" as const;
  }
  return status;
}

function buildFallbackProfileUrl(username: string) {
  return `https://www.tiktok.com/${username}`;
}

function chunkStatements(statements: D1PreparedStatement[], size: number) {
  const result: D1PreparedStatement[][] = [];
  for (let index = 0; index < statements.length; index += size) {
    result.push(statements.slice(index, index + size));
  }
  return result;
}

function deriveStageLabel(
  followers: number | null,
  queryStatus: AccountQueryStatus,
  storefrontStatus: string,
  cartStatus: string,
): AccountStageLabel {
  if (queryStatus === "账号未找到" || followers === null) return "待核实";
  const storefrontReady = normalizeText(storefrontStatus) === "已开通";
  const cartReady = normalizeText(cartStatus) === "已开通";
  if (followers >= 1000 && storefrontReady && cartReady) return "成功";
  if (followers >= 1000) return "待确认挂车";
  if (followers >= 500) return "冲刺";
  return "正常养号";
}

function deriveStageBand(followers: number | null, queryStatus: AccountQueryStatus): AccountStageBand {
  if (queryStatus === "账号未找到") return "未找到";
  if (followers === null) return null;
  if (followers >= 1000) return "1000+";
  if (followers >= 500) return "500-999";
  if (followers >= 300) return "300-499";
  if (followers >= 100) return "100-299";
  return "0-99";
}

function buildDashboardRow(
  profile: ProfileRow,
  currentSnapshot: SnapshotRow | null,
  previousSnapshot: SnapshotRow | null,
  sevenDaySnapshot: SnapshotRow | null,
): DashboardAccountRow {
  const queryStatus = queryStatusFromSnapshot(currentSnapshot);
  const currentFollowers = numberValue(currentSnapshot?.follower_count);
  const previousFollowers = numberValue(previousSnapshot?.follower_count);
  const sevenDayFollowers = numberValue(sevenDaySnapshot?.follower_count);
  const success = queryStatus === "成功";
  const todayGrowth =
    currentFollowers !== null && previousFollowers !== null ? currentFollowers - previousFollowers : null;
  const sevenDayGrowth =
    currentFollowers !== null && sevenDayFollowers !== null ? currentFollowers - sevenDayFollowers : null;
  const currentVideoTotal = videoTotalFromSnapshot(currentSnapshot);
  const previousVideoTotal = videoTotalFromSnapshot(previousSnapshot);
  const todayPublishedVideoCount =
    success && currentVideoTotal !== null && previousVideoTotal !== null
      ? Math.max(0, currentVideoTotal - previousVideoTotal)
      : null;
  const todayPublishedVideoValidation =
    !success
      ? "账号主页数据未成功刷新，无法计算视频数量"
      : currentVideoTotal === null
        ? "TikTok 公开主页未返回视频总数"
        : previousVideoTotal === null
          ? "缺少前一日视频总数快照"
          : "TikTok 公开主页视频总数较前一日快照计算";
  const stage = deriveStageLabel(
    currentFollowers,
    queryStatus,
    profile.storefront_status,
    profile.cart_status,
  );
  const thousandPending =
    currentFollowers !== null &&
    currentFollowers >= 1000 &&
    (normalizeText(profile.storefront_status) !== "已开通" ||
      normalizeText(profile.cart_status) !== "已开通");

  return {
    username: profile.username,
    ownerName: profile.owner_name,
    loginPhone: profile.login_phone,
    registeredAt: profile.registered_at,
    storefrontStatus: profile.storefront_status,
    cartStatus: profile.cart_status,
    operationNotes: profile.operation_notes,
    queryStatus,
    currentFollowers,
    previousFollowers,
    todayGrowth,
    todayPublishedVideoCount,
    todayPublishedVideoValidation,
    sevenDayGrowth,
    currentStage: stage,
    stageBand: deriveStageBand(currentFollowers, queryStatus),
    displayName: currentSnapshot?.display_name || "",
    likeCount: numberValue(currentSnapshot?.like_count),
    followingCount: numberValue(currentSnapshot?.following_count),
    dataSource: currentSnapshot?.data_source || "",
    profileUrl: currentSnapshot?.profile_url || buildFallbackProfileUrl(profile.username),
    fastMossValidation: currentSnapshot?.fastmoss_validation || "",
    capturedAt: timestampToIso(currentSnapshot?.captured_at ?? null),
    refreshError: currentSnapshot?.refresh_error || "",
    snapshotDate: currentSnapshot?.snapshot_date || null,
    previousSnapshotDate: previousSnapshot?.snapshot_date || null,
    sevenDaySnapshotDate: sevenDaySnapshot?.snapshot_date || null,
    zeroFan: success && currentFollowers === 0,
    notFound: queryStatus === "账号未找到",
    thousandPending,
    success,
  };
}

export async function getDashboardPayload(snapshotDate?: string | null): Promise<DashboardPayload> {
  const database = getDatabase();
  const [profilesResult, datesResult] = await Promise.all([
    database
      .prepare(
        `SELECT username, owner_name, login_phone, registered_at, storefront_status, cart_status,
                operation_notes, created_at, updated_at
         FROM account_profiles
         ORDER BY owner_name COLLATE NOCASE, username COLLATE NOCASE`,
      )
      .all<ProfileRow>(),
    database
      .prepare(
        `SELECT DISTINCT snapshot_date
         FROM account_snapshot_history
         ORDER BY snapshot_date DESC`,
      )
      .all<{ snapshot_date: string }>(),
  ]);

  const availableSnapshotDates = datesResult.results
    .map((row) => row.snapshot_date)
    .filter((value) => /^\d{4}-\d{2}-\d{2}$/.test(value));
  const selectedSnapshotDate =
    snapshotDate && availableSnapshotDates.includes(snapshotDate)
      ? snapshotDate
      : availableSnapshotDates[0] || snapshotDateFromTimestamp(Date.now());
  const previousDate = shiftDate(selectedSnapshotDate, -1);
  const sevenDayDate = shiftDate(selectedSnapshotDate, -7);

  const snapshotsResult = await database
    .prepare(
      `SELECT username, snapshot_date, creator_uid, display_name, follower_count, like_count,
              following_count, today_video_count, today_video_validation, query_status, data_source, profile_url, fastmoss_validation,
              captured_at, refresh_error, raw_response_json
       FROM account_snapshot_history
       WHERE snapshot_date IN (?, ?, ?)
       ORDER BY username COLLATE NOCASE, snapshot_date DESC`,
    )
    .bind(selectedSnapshotDate, previousDate, sevenDayDate)
    .all<SnapshotRow>();

  const snapshotMap = new Map<string, SnapshotRow>();
  for (const snapshot of snapshotsResult.results) {
    snapshotMap.set(`${snapshot.username}::${snapshot.snapshot_date}`, snapshot);
  }

  const rows = profilesResult.results.map((profile) =>
    buildDashboardRow(
      profile,
      snapshotMap.get(`${profile.username}::${selectedSnapshotDate}`) ?? null,
      snapshotMap.get(`${profile.username}::${previousDate}`) ?? null,
      snapshotMap.get(`${profile.username}::${sevenDayDate}`) ?? null,
    ),
  );

  const generatedAtTimestamp = Math.max(
    0,
    ...rows.map((row) => (row.capturedAt ? Date.parse(row.capturedAt) : 0)).filter(Number.isFinite),
  );

  return {
    generatedAt: generatedAtTimestamp ? new Date(generatedAtTimestamp).toISOString() : null,
    selectedSnapshotDate,
    availableSnapshotDates,
    rows,
    configuration: {
      configured: true,
      missingConfig: [],
      refreshWindowHours: REFRESH_WINDOW_MS / (60 * 60 * 1000),
      notice:
        "新账号刷新会处理新增账号及当天无有效快照的账号；每日 08:00、12:00、16:00（北京时间）自动全量刷新。基础数据直接读取 TikTok 公开主页。",
    },
  };
}

export async function getAccountsPayload(): Promise<AccountsPayload> {
  const database = getDatabase();
  const [profilesResult, latestResult] = await Promise.all([
    database
      .prepare(
        `SELECT username, owner_name, login_phone, registered_at, storefront_status, cart_status,
                operation_notes, created_at, updated_at
         FROM account_profiles
         ORDER BY owner_name COLLATE NOCASE, username COLLATE NOCASE`,
      )
      .all<ProfileRow>(),
    database
      .prepare(
      `SELECT username, snapshot_date, creator_uid, display_name, follower_count, like_count,
                following_count, today_video_count, today_video_validation, query_status, data_source, profile_url, fastmoss_validation,
                captured_at, refresh_error, raw_response_json
         FROM account_latest_snapshots`,
      )
      .all<SnapshotRow>(),
  ]);

  const latestMap = new Map(latestResult.results.map((row) => [row.username, row]));
  const today = snapshotDateFromTimestamp(Date.now());
  const accounts: AccountAdminRow[] = profilesResult.results.map((profile) => {
    const latest = latestMap.get(profile.username) ?? null;
    return {
      username: profile.username,
      ownerName: profile.owner_name,
      loginPhone: profile.login_phone,
      registeredAt: profile.registered_at,
      storefrontStatus: profile.storefront_status,
      cartStatus: profile.cart_status,
      operationNotes: profile.operation_notes,
      latestSnapshotDate: latest?.snapshot_date || null,
      latestFollowers: numberValue(latest?.follower_count),
      latestQueryStatus: queryStatusFromSnapshot(latest),
      latestCapturedAt: timestampToIso(latest?.captured_at ?? null),
      latestProfileUrl: latest?.profile_url || buildFallbackProfileUrl(profile.username),
      latestDisplayName: latest?.display_name || "",
    };
  });

  return {
    accounts,
    summary: {
      totalAccounts: accounts.length,
      syncedToday: accounts.filter(
        (account) => account.latestSnapshotDate === today && account.latestQueryStatus === "成功",
      ).length,
      pendingRefresh: accounts.filter((account) => {
        if (account.latestSnapshotDate !== today) return true;
        return (
          account.latestQueryStatus === "未刷新" ||
          account.latestQueryStatus === "刷新失败" ||
          account.latestQueryStatus === "数据不足"
        );
      }).length,
      exceptionAccounts: accounts.filter((account) => account.latestQueryStatus === "账号未找到").length,
      notFound: accounts.filter((account) => account.latestQueryStatus === "账号未找到").length,
    },
    configuration: {
      configured: true,
      missingConfig: [],
      notice: "账号主档与刷新快照分开保存，维护字段不会覆盖历史快照。刷新直接读取 TikTok 公开主页。",
    },
  };
}

const IMPORT_FIELD_ALIASES = {
  username: ["账号用户名", "账号", "用户名", "账号主键", "username"],
  ownerName: ["负责人", "负责人姓名", "owner", "ownername"],
  loginPhone: ["登录手机", "登录手机号", "手机", "loginphone"],
  registeredAt: ["注册日期", "注册时间", "registeredat"],
  storefrontStatus: ["橱窗状态", "橱窗", "storefrontstatus"],
  cartStatus: ["挂车状态", "挂车", "cartstatus"],
  operationNotes: ["运营备注", "备注", "operationnotes"],
} as const;

type ImportedAccountProfile = {
  username: string;
  ownerName?: string;
  loginPhone?: string;
  registeredAt?: string;
  storefrontStatus?: string;
  cartStatus?: string;
  operationNotes?: string;
};

function normalizeImportHeader(value: string) {
  return value.trim().toLowerCase().replace(/[\s_\-()（）]/g, "");
}

function readImportField(record: JsonRecord, aliases: readonly string[]) {
  const aliasSet = new Set(aliases.map(normalizeImportHeader));
  for (const [key, value] of Object.entries(record)) {
    if (aliasSet.has(normalizeImportHeader(key))) {
      return { provided: true, value };
    }
  }
  return { provided: false, value: undefined };
}

function normalizeImportedAccount(input: unknown): ImportedAccountProfile | null {
  const record = asRecord(input);
  const usernameField = readImportField(record, IMPORT_FIELD_ALIASES.username);
  const username = normalizeUsername(usernameField.value);
  if (!username) return null;

  const result: ImportedAccountProfile = { username };
  const ownerName = readImportField(record, IMPORT_FIELD_ALIASES.ownerName);
  const loginPhone = readImportField(record, IMPORT_FIELD_ALIASES.loginPhone);
  const registeredAt = readImportField(record, IMPORT_FIELD_ALIASES.registeredAt);
  const storefrontStatus = readImportField(record, IMPORT_FIELD_ALIASES.storefrontStatus);
  const cartStatus = readImportField(record, IMPORT_FIELD_ALIASES.cartStatus);
  const operationNotes = readImportField(record, IMPORT_FIELD_ALIASES.operationNotes);

  if (ownerName.provided) result.ownerName = normalizeText(ownerName.value);
  if (loginPhone.provided) result.loginPhone = normalizeText(loginPhone.value);
  if (registeredAt.provided) result.registeredAt = normalizeDateOnly(registeredAt.value);
  if (storefrontStatus.provided) result.storefrontStatus = normalizeText(storefrontStatus.value);
  if (cartStatus.provided) result.cartStatus = normalizeText(cartStatus.value);
  if (operationNotes.provided) result.operationNotes = normalizeText(operationNotes.value);
  return result;
}

export async function importAccountProfiles(rowsInput: unknown): Promise<AccountImportResult> {
  if (!Array.isArray(rowsInput)) {
    throw new Error("Excel 导入内容无效，请选择包含账号主档的工作表。");
  }

  const invalidRows: AccountImportResult["summary"]["invalidRows"] = [];
  const importEntries = new Map<string, { row: number; account: ImportedAccountProfile }>();
  rowsInput.forEach((row, index) => {
    const account = normalizeImportedAccount(row);
    if (!account) {
      invalidRows.push({ row: index + 2, reason: "缺少账号用户名" });
      return;
    }
    // The final duplicate row in a workbook is the intentional update.
    importEntries.set(account.username, { row: index + 2, account });
  });

  const database = getDatabase();
  const profiles = await listProfilesForRefresh();
  const profileMap = new Map(profiles.map((profile) => [profile.username, profile]));
  const now = Date.now();
  let added = 0;
  let updated = 0;
  const statements: D1PreparedStatement[] = [];

  for (const { account } of importEntries.values()) {
    const existing = profileMap.get(account.username);
    if (existing) updated += 1;
    else added += 1;

    statements.push(
      database
        .prepare(
          `INSERT INTO account_profiles (
            username, owner_name, login_phone, registered_at, storefront_status, cart_status,
            operation_notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(username) DO UPDATE SET
            owner_name = excluded.owner_name,
            login_phone = excluded.login_phone,
            registered_at = excluded.registered_at,
            storefront_status = excluded.storefront_status,
            cart_status = excluded.cart_status,
            operation_notes = excluded.operation_notes,
            updated_at = excluded.updated_at`,
        )
        .bind(
          account.username,
          account.ownerName ?? existing?.owner_name ?? "",
          account.loginPhone ?? existing?.login_phone ?? "",
          account.registeredAt ?? existing?.registered_at ?? "",
          account.storefrontStatus ?? existing?.storefront_status ?? "",
          account.cartStatus ?? existing?.cart_status ?? "",
          account.operationNotes ?? existing?.operation_notes ?? "",
          now,
          now,
        ),
    );
  }

  for (const chunk of chunkStatements(statements, 50)) {
    await database.batch(chunk);
  }

  const imported = importEntries.size;
  return {
    payload: await getAccountsPayload(),
    summary: {
      received: rowsInput.length,
      imported,
      added,
      updated,
      skipped: rowsInput.length - imported,
      invalidRows,
    },
  };
}

export async function saveAccountProfile(input: SaveAccountProfileInput) {
  const originalUsername = normalizeUsername(input.originalUsername);
  const username = normalizeUsername(input.username);
  if (!username) {
    throw new Error("请填写账号用户名。");
  }

  const ownerName = normalizeText(input.ownerName);
  const loginPhone = normalizeText(input.loginPhone);
  const registeredAt = normalizeDateOnly(input.registeredAt);
  const storefrontStatus = normalizeText(input.storefrontStatus);
  const cartStatus = normalizeText(input.cartStatus);
  const operationNotes = normalizeText(input.operationNotes);
  const database = getDatabase();
  const now = Date.now();

  if (originalUsername && originalUsername !== username) {
    const conflict = await database
      .prepare("SELECT username FROM account_profiles WHERE username = ?")
      .bind(username)
      .first<{ username: string }>();
    if (conflict?.username) {
      throw new Error("该账号用户名已存在，请直接编辑原记录。");
    }

    await database.batch([
      database
        .prepare(
          `UPDATE account_profiles
           SET username = ?, owner_name = ?, login_phone = ?, registered_at = ?,
               storefront_status = ?, cart_status = ?, operation_notes = ?, updated_at = ?
           WHERE username = ?`,
        )
        .bind(
          username,
          ownerName,
          loginPhone,
          registeredAt,
          storefrontStatus,
          cartStatus,
          operationNotes,
          now,
          originalUsername,
        ),
      database.prepare("UPDATE account_latest_snapshots SET username = ? WHERE username = ?").bind(username, originalUsername),
      database.prepare("UPDATE account_snapshot_history SET username = ? WHERE username = ?").bind(username, originalUsername),
    ]);
  } else {
    const existing = await database
      .prepare("SELECT created_at FROM account_profiles WHERE username = ?")
      .bind(username)
      .first<{ created_at: number }>();
    await database
      .prepare(
        `INSERT INTO account_profiles (
          username, owner_name, login_phone, registered_at, storefront_status, cart_status,
          operation_notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(username) DO UPDATE SET
          owner_name = excluded.owner_name,
          login_phone = excluded.login_phone,
          registered_at = excluded.registered_at,
          storefront_status = excluded.storefront_status,
          cart_status = excluded.cart_status,
          operation_notes = excluded.operation_notes,
          updated_at = excluded.updated_at`,
      )
      .bind(
        username,
        ownerName,
        loginPhone,
        registeredAt,
        storefrontStatus,
        cartStatus,
        operationNotes,
        existing?.created_at ?? now,
        now,
      )
      .run();
  }

  return getAccountsPayload();
}

export async function deleteAccountProfile(usernameInput: unknown) {
  const username = normalizeUsername(usernameInput);
  if (!username) {
    throw new Error("请选择要删除的账号。");
  }
  const database = getDatabase();
  await database.batch([
    database.prepare("DELETE FROM account_snapshot_history WHERE username = ?").bind(username),
    database.prepare("DELETE FROM account_latest_snapshots WHERE username = ?").bind(username),
    database.prepare("DELETE FROM account_profiles WHERE username = ?").bind(username),
  ]);
  return getAccountsPayload();
}

async function listProfilesForRefresh() {
  const result = await getDatabase()
    .prepare(
      `SELECT username, owner_name, login_phone, registered_at, storefront_status, cart_status,
              operation_notes, created_at, updated_at
       FROM account_profiles
       ORDER BY owner_name COLLATE NOCASE, username COLLATE NOCASE`,
    )
    .all<ProfileRow>();
  return result.results;
}

async function listLatestSnapshotsForRefresh() {
  const result = await getDatabase()
    .prepare(
      `SELECT username, snapshot_date, creator_uid, display_name, follower_count, like_count,
              following_count, today_video_count, today_video_validation, query_status, data_source, profile_url, fastmoss_validation,
              captured_at, refresh_error, raw_response_json
       FROM account_latest_snapshots`,
    )
    .all<SnapshotRow>();
  return result.results;
}

async function saveSnapshot(record: SnapshotPersistenceInput) {
  const database = getDatabase();
  const hasTodayVideoMetric = record.todayVideoCount !== undefined;
  await database.batch([
    database
      .prepare(
        `INSERT INTO account_latest_snapshots (
          username, snapshot_date, creator_uid, display_name, follower_count, like_count,
          following_count, today_video_count, today_video_validation, query_status, data_source, profile_url, fastmoss_validation,
          captured_at, refresh_error, raw_response_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(username) DO UPDATE SET
          snapshot_date = excluded.snapshot_date,
          creator_uid = excluded.creator_uid,
          display_name = excluded.display_name,
          follower_count = excluded.follower_count,
          like_count = excluded.like_count,
          following_count = excluded.following_count,
          today_video_count = CASE
            WHEN ? THEN excluded.today_video_count
            ELSE account_latest_snapshots.today_video_count
          END,
          today_video_validation = CASE
            WHEN ? THEN excluded.today_video_validation
            ELSE account_latest_snapshots.today_video_validation
          END,
          query_status = excluded.query_status,
          data_source = excluded.data_source,
          profile_url = excluded.profile_url,
          fastmoss_validation = excluded.fastmoss_validation,
          captured_at = excluded.captured_at,
          refresh_error = excluded.refresh_error,
          raw_response_json = excluded.raw_response_json
        WHERE excluded.snapshot_date > account_latest_snapshots.snapshot_date
           OR (
             excluded.snapshot_date = account_latest_snapshots.snapshot_date
             AND excluded.captured_at >= account_latest_snapshots.captured_at
           )`,
      )
      .bind(
        record.username,
        record.snapshotDate,
        record.creatorUid,
        record.displayName,
        record.followerCount,
        record.likeCount,
        record.followingCount,
        record.todayVideoCount ?? null,
        normalizeText(record.todayVideoValidation),
        record.queryStatus,
        record.dataSource,
        record.profileUrl,
        record.fastMossValidation,
        record.capturedAt,
        record.refreshError,
        record.rawResponseJson,
        hasTodayVideoMetric ? 1 : 0,
        hasTodayVideoMetric ? 1 : 0,
      ),
    database
      .prepare(
        `INSERT INTO account_snapshot_history (
          username, snapshot_date, creator_uid, display_name, follower_count, like_count,
          following_count, today_video_count, today_video_validation, query_status, data_source, profile_url, fastmoss_validation,
          captured_at, refresh_error, raw_response_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(username, snapshot_date) DO UPDATE SET
          creator_uid = excluded.creator_uid,
          display_name = excluded.display_name,
          follower_count = excluded.follower_count,
          like_count = excluded.like_count,
          following_count = excluded.following_count,
          today_video_count = CASE
            WHEN ? THEN excluded.today_video_count
            ELSE account_snapshot_history.today_video_count
          END,
          today_video_validation = CASE
            WHEN ? THEN excluded.today_video_validation
            ELSE account_snapshot_history.today_video_validation
          END,
          query_status = excluded.query_status,
          data_source = excluded.data_source,
          profile_url = excluded.profile_url,
          fastmoss_validation = excluded.fastmoss_validation,
          captured_at = excluded.captured_at,
          refresh_error = excluded.refresh_error,
          raw_response_json = excluded.raw_response_json`,
      )
      .bind(
        record.username,
        record.snapshotDate,
        record.creatorUid,
        record.displayName,
        record.followerCount,
        record.likeCount,
        record.followingCount,
        record.todayVideoCount ?? null,
        normalizeText(record.todayVideoValidation),
        record.queryStatus,
        record.dataSource,
        record.profileUrl,
        record.fastMossValidation,
        record.capturedAt,
        record.refreshError,
        record.rawResponseJson,
        hasTodayVideoMetric ? 1 : 0,
        hasTodayVideoMetric ? 1 : 0,
      ),
  ]);
}

function publicProfileUrl(username: string) {
  return `https://www.tiktok.com/@${encodeURIComponent(normalizeUsername(username).replace(/^@/, ""))}`;
}

function isExplicitTikTokNotFound(detail: JsonRecord) {
  const statusCode = numberValue(detail.statusCode);
  if (statusCode !== null && TIKTOK_NOT_FOUND_STATUS_CODES.has(statusCode)) return true;

  const message = readString(detail.statusMsg).toLowerCase();
  return /not found|couldn't find|find this account|does not exist|doesn't exist|unavailable|账号未找到|找不到此账号|账号不存在|用户不存在/i.test(
    message,
  );
}

type TikTokPageDiagnostic = {
  status: number;
  finalUrl: string;
  contentType: string | null;
  pageLength: number;
  pageTitle: string;
  scriptIds: string[];
};

class TikTokProfileFetchError extends Error {
  constructor(message: string, readonly diagnostic: TikTokPageDiagnostic) {
    super(message);
    this.name = "TikTokProfileFetchError";
  }
}

async function fetchTikTokPublicProfile(username: string): Promise<JsonRecord> {
  const response = await fetch(publicProfileUrl(username), {
    headers: TIKTOK_PROFILE_HEADERS,
    redirect: "follow",
    signal: AbortSignal.timeout(TIKTOK_PROFILE_TIMEOUT_MS),
  });
  const page = await response.text();
  const diagnostic: TikTokPageDiagnostic = {
    status: response.status,
    finalUrl: response.url,
    contentType: response.headers.get("content-type"),
    pageLength: page.length,
    pageTitle: page.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.slice(0, 160) ?? "",
    scriptIds: [...page.matchAll(/<script[^>]*id=["']([^"']+)/gi)].slice(0, 20).map((item) => item[1]),
  };
  if (!response.ok) {
    throw new TikTokProfileFetchError(`TikTok 公开主页请求失败（${response.status}）。`, diagnostic);
  }
  if (new URL(response.url).pathname === "/in/about") {
    throw new TikTokProfileFetchError("TikTok 地区限制：主页被重定向至印度说明页（/in/about）。", diagnostic);
  }

  const match = page.match(TIKTOK_PROFILE_DATA_PATTERN);
  if (!match?.[1]) {
    throw new TikTokProfileFetchError("TikTok 公开主页未返回可读取的公开数据。", diagnostic);
  }

  try {
    return asRecord(JSON.parse(match[1]));
  } catch {
    throw new TikTokProfileFetchError("TikTok 公开主页数据解析失败。", diagnostic);
  }
}

function buildTikTokPublicProfileSnapshot(username: string, response: JsonRecord): FetchedSnapshot {
  const scope = asRecord(response.__DEFAULT_SCOPE__);
  const detail = asRecord(scope["webapp.user-detail"]);
  const userInfo = asRecord(detail.userInfo);
  const user = asRecord(userInfo.user);
  const stats = asRecord(userInfo.stats);
  const capturedAt = Date.now();
  const handle = readString(user.uniqueId, username.replace(/^@/, ""));
  const baseRecord = {
    username,
    snapshotDate: snapshotDateFromTimestamp(capturedAt),
    creatorUid: readString(user.id),
    displayName: readString(user.nickname),
    followerCount: numberValue(stats.followerCount),
    likeCount: numberValue(stats.heartCount) ?? numberValue(stats.heart),
    followingCount: numberValue(stats.followingCount),
    dataSource: TIKTOK_PUBLIC_PROFILE_DATA_SOURCE,
    profileUrl: buildFallbackProfileUrl(`@${handle}`),
    capturedAt,
    rawResponseJson: JSON.stringify({
      capturedAt: new Date(capturedAt).toISOString(),
      publicProfile: {
        statusCode: numberValue(detail.statusCode),
        statusMessage: readString(detail.statusMsg),
        user: {
          id: readString(user.id),
          uniqueId: handle,
          nickname: readString(user.nickname),
        },
        stats: {
          followerCount: numberValue(stats.followerCount),
          followingCount: numberValue(stats.followingCount),
          heartCount: numberValue(stats.heartCount) ?? numberValue(stats.heart),
          videoCount: numberValue(stats.videoCount),
        },
      },
    }),
  };

  if (!baseRecord.creatorUid && isExplicitTikTokNotFound(detail)) {
    return {
      state: "not_found",
      record: {
        ...baseRecord,
        queryStatus: "账号未找到",
        fastMossValidation: "TikTok 公开主页明确未找到",
        refreshError: "",
        followerCount: null,
        likeCount: null,
        followingCount: null,
      },
    };
  }

  if (!baseRecord.creatorUid || baseRecord.followerCount === null) {
    return {
      state: "data_insufficient",
      record: {
        ...baseRecord,
        queryStatus: "数据不足",
        fastMossValidation: "TikTok 公开主页未返回完整账号数据",
        refreshError: "",
        followerCount: null,
        likeCount: null,
        followingCount: null,
      },
    };
  }

  return {
    state: "success",
    record: {
      ...baseRecord,
      queryStatus: "成功",
      fastMossValidation: "TikTok 公开主页命中",
      refreshError: "",
    },
  };
}

async function fetchTikTokPublicProfileSnapshot(username: string): Promise<FetchedSnapshot> {
  const response = await fetchTikTokPublicProfile(username);
  return buildTikTokPublicProfileSnapshot(username, response);
}

function buildFailedSnapshot(username: string, error: unknown): SnapshotPersistenceInput {
  const capturedAt = Date.now();
  const message = error instanceof Error ? error.message : "TikTok 公开主页刷新失败。";
  const upstreamResponse = error instanceof TikTokProfileFetchError ? error.diagnostic : undefined;
  console.error("TikTok profile refresh failed", { username, message, upstreamResponse });
  return {
    username,
    snapshotDate: snapshotDateFromTimestamp(capturedAt),
    creatorUid: "",
    displayName: "",
    followerCount: null,
    likeCount: null,
    followingCount: null,
    queryStatus: "刷新失败",
    dataSource: TIKTOK_PUBLIC_PROFILE_DATA_SOURCE,
    profileUrl: buildFallbackProfileUrl(username),
    fastMossValidation: "TikTok 公开主页请求失败",
    capturedAt,
    refreshError: message,
    rawResponseJson: JSON.stringify({
      capturedAt: new Date(capturedAt).toISOString(),
      error: message,
      upstreamResponse,
    }),
  };
}

function applySnapshotDateOverride(record: SnapshotPersistenceInput, snapshotDate: string) {
  if (!snapshotDate || snapshotDate === record.snapshotDate) return record;

  let rawResponse = asRecord({});
  try {
    rawResponse = asRecord(JSON.parse(record.rawResponseJson));
  } catch {
    // Keep the original response content optional; the explicit fields remain authoritative.
  }

  return {
    ...record,
    snapshotDate,
    dataSource: `${record.dataSource}（补录）`,
    fastMossValidation: `${record.fastMossValidation}；${snapshotDate} 历史快照补录`,
    rawResponseJson: JSON.stringify({
      ...rawResponse,
      historicalBackfill: {
        snapshotDate,
        capturedAt: new Date(record.capturedAt).toISOString(),
      },
    }),
  };
}

function applyTodayVideoMetric(record: SnapshotPersistenceInput, metric: TodayVideoMetric | undefined) {
  if (!metric) return record;
  return {
    ...record,
    todayVideoCount: metric.count,
    todayVideoValidation: metric.validation,
  };
}

export async function refreshDashboardBatch(
  offsetInput?: number,
  force = false,
  targetUsernamesInput?: unknown,
  options: RefreshBatchOptions = {},
): Promise<RefreshPayload> {
  const [profiles, latestSnapshots] = await Promise.all([
    listProfilesForRefresh(),
    listLatestSnapshotsForRefresh(),
  ]);
  const today = snapshotDateFromTimestamp(Date.now());
  const suppliedSnapshotDate = normalizeText(options.snapshotDate);
  const requestedSnapshotDate = normalizeSnapshotDate(suppliedSnapshotDate);
  if (suppliedSnapshotDate && !requestedSnapshotDate) {
    return { state: "error", message: "补录日期格式无效，请使用 YYYY-MM-DD。" };
  }
  if (requestedSnapshotDate && requestedSnapshotDate > today) {
    return { state: "error", message: "不能为未来日期创建快照。" };
  }
  const snapshotDate = requestedSnapshotDate || today;
  const latestMap = new Map(latestSnapshots.map((snapshot) => [snapshot.username, snapshot]));
  const computedTargets = force
    ? profiles.map((profile) => profile.username)
    : profiles
        .map((profile) => profile.username)
        .filter((username) => {
          const latest = latestMap.get(username);
          if (!latest) return true;
          if (latest.snapshot_date !== today) return true;
          if (!latest.raw_response_json || latest.raw_response_json === "{}") return true;
          const latestStatus = queryStatusFromSnapshot(latest);
          return latestStatus === "刷新失败" || latestStatus === "未刷新" || latestStatus === "数据不足";
        });
  const profileUsernames = new Set(profiles.map((profile) => profile.username));
  const suppliedTargets = Array.isArray(targetUsernamesInput)
    ? [...new Set(targetUsernamesInput.map(normalizeUsername).filter((username) => profileUsernames.has(username)))]
    : null;
  const refreshTargets = suppliedTargets ?? computedTargets;

  const skipped = profiles.length - refreshTargets.length;
  if (!refreshTargets.length) {
    return {
      state: "ready",
      snapshotDate,
      progress: {
        processed: skipped,
        total: profiles.length,
        succeeded: 0,
        dataInsufficient: 0,
        notFound: 0,
        failed: 0,
        skipped,
        nextOffset: null,
        targetUsernames: [],
      },
      message: !profiles.length
        ? "请先在账号管理页保存至少一个账号。"
        : requestedSnapshotDate ? "没有需要补录的账号。" : "没有需要执行新账号刷新的账号。",
    };
  }

  const start = Math.max(0, Math.min(Math.floor(offsetInput ?? 0), refreshTargets.length));
  const batch = refreshTargets.slice(start, start + REFRESH_BATCH_SIZE);
  let succeeded = 0;
  let dataInsufficient = 0;
  let notFound = 0;
  let failed = 0;

  for (const username of batch) {
    try {
      const fetched = await fetchTikTokPublicProfileSnapshot(username);
      await saveSnapshot(
        applySnapshotDateOverride(
          applyTodayVideoMetric(fetched.record, options.todayVideoMetrics?.[username]),
          requestedSnapshotDate,
        ),
      );
      if (fetched.state === "data_insufficient") dataInsufficient += 1;
      else if (fetched.state === "not_found") notFound += 1;
      else succeeded += 1;
    } catch (error) {
      await saveSnapshot(
        applySnapshotDateOverride(
          applyTodayVideoMetric(buildFailedSnapshot(username, error), options.todayVideoMetrics?.[username]),
          requestedSnapshotDate,
        ),
      );
      failed += 1;
    }
  }

  const processed = Math.min(start + batch.length, refreshTargets.length);
  const nextOffset = processed < refreshTargets.length ? processed : null;
  return {
    state: "ready",
    snapshotDate,
    progress: {
      processed: skipped + processed,
      total: profiles.length,
      succeeded,
      dataInsufficient,
      notFound,
      failed,
      skipped,
      nextOffset,
      targetUsernames: refreshTargets,
    },
    message: requestedSnapshotDate
      ? `${snapshotDate} 历史快照补录中。`
      : force
        ? "正在执行强制全量刷新。"
        : "正在执行新账号刷新。",
  };
}

export async function refreshAllDashboardProfiles(options: RefreshBatchOptions = {}) {
  let nextOffset: number | null = 0;
  let targetUsernames: string[] | null = null;
  let snapshotDate = snapshotDateFromTimestamp(Date.now());
  let total = 0;
  let succeeded = 0;
  let dataInsufficient = 0;
  let notFound = 0;
  let failed = 0;

  while (nextOffset !== null) {
    const payload = await refreshDashboardBatch(nextOffset, true, targetUsernames, options);
    if (payload.state === "error") {
      throw new Error(payload.message);
    }

    snapshotDate = payload.snapshotDate;
    total = payload.progress.total;
    targetUsernames = payload.progress.targetUsernames;
    succeeded += payload.progress.succeeded;
    dataInsufficient += payload.progress.dataInsufficient;
    notFound += payload.progress.notFound;
    failed += payload.progress.failed;
    nextOffset = payload.progress.nextOffset;
  }

  return {
    snapshotDate,
    total,
    succeeded,
    dataInsufficient,
    notFound,
    failed,
  };
}
