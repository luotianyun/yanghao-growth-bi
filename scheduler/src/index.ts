type SchedulerEnv = {
  DASHBOARD_REFRESH_URL: string;
  REGIONAL_RELAY?: Fetcher;
};

type RefreshProgress = {
  processed: number;
  total: number;
  succeeded: number;
  dataInsufficient: number;
  notFound: number;
  failed: number;
  skipped: number;
  nextOffset: number | null;
  targetUsernames: string[];
};

type ReadyRefreshPayload = {
  state: "ready";
  snapshotDate: string;
  progress: RefreshProgress;
  message: string;
};

const MAX_BATCHES = 100;
const REQUEST_TIMEOUT_MS = 120_000;
const REFRESH_CRONS = new Set(["0 0 * * *", "0 4 * * *", "0 8 * * *", "0 0,4,8 * * *"]);

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isReadyRefreshPayload(value: unknown): value is ReadyRefreshPayload {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  if (record.state !== "ready" || typeof record.snapshotDate !== "string" || typeof record.message !== "string") {
    return false;
  }

  const progress = record.progress;
  if (!progress || typeof progress !== "object") return false;
  const fields = progress as Record<string, unknown>;
  return (
    isFiniteNumber(fields.processed) &&
    isFiniteNumber(fields.total) &&
    isFiniteNumber(fields.succeeded) &&
    isFiniteNumber(fields.dataInsufficient) &&
    isFiniteNumber(fields.notFound) &&
    isFiniteNumber(fields.failed) &&
    isFiniteNumber(fields.skipped) &&
    (fields.nextOffset === null || isFiniteNumber(fields.nextOffset)) &&
    Array.isArray(fields.targetUsernames) &&
    fields.targetUsernames.every((username) => typeof username === "string")
  );
}

function responseMessage(payload: unknown, status: number) {
  if (payload && typeof payload === "object" && "message" in payload && typeof payload.message === "string") {
    return payload.message;
  }
  return `刷新接口返回 HTTP ${status}。`;
}

// The Site owns collection and persistence. This Worker only starts its normal refresh batches on schedule.
export async function runHostedFullRefresh(
  env: SchedulerEnv,
  request: typeof fetch = (input, init) => {
    if (!env.REGIONAL_RELAY) throw new Error("未配置固定地区刷新转发服务，已停止定时刷新。");
    return env.REGIONAL_RELAY.fetch(input instanceof URL ? input.toString() : input, init);
  },
): Promise<{
  snapshotDate: string;
  total: number;
  succeeded: number;
  dataInsufficient: number;
  notFound: number;
  failed: number;
}> {
  const endpoint = new URL(env.DASHBOARD_REFRESH_URL);
  if (endpoint.protocol !== "https:") {
    throw new Error("DASHBOARD_REFRESH_URL must use HTTPS.");
  }

  let offset = 0;
  let targetUsernames: string[] | null = null;
  let snapshotDate = "";
  let total = 0;
  let succeeded = 0;
  let dataInsufficient = 0;
  let notFound = 0;
  let failed = 0;

  for (let batchIndex = 0; batchIndex < MAX_BATCHES; batchIndex += 1) {
    const response = await request(endpoint.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(batchIndex === 0 ? { "X-Refresh-Diagnostic": "1" } : {}) },
      body: JSON.stringify({ offset, force: true, targetUsernames }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const payload: unknown = await response.json().catch(() => null);
    if (batchIndex === 0) console.log("Refresh relay location", { colo: response.headers.get("X-Refresh-Relay-Colo") });
    if (!response.ok || !isReadyRefreshPayload(payload)) {
      throw new Error(responseMessage(payload, response.status));
    }

    snapshotDate = payload.snapshotDate;
    total = payload.progress.total;
    succeeded += payload.progress.succeeded;
    dataInsufficient += payload.progress.dataInsufficient;
    notFound += payload.progress.notFound;
    failed += payload.progress.failed;

    console.log("Refresh batch result", JSON.stringify({ offset, ...payload.progress, targetUsernames: undefined }));

    if (payload.progress.nextOffset === null) {
      if (succeeded === 0 && notFound === 0 && failed + dataInsufficient > 0) {
        throw new Error(`全量采集失败：成功 ${succeeded}，数据不足 ${dataInsufficient}，失败 ${failed}，总计 ${total}。`);
      }
      return { snapshotDate, total, succeeded, dataInsufficient, notFound, failed };
    }
    if (!Number.isInteger(payload.progress.nextOffset) || payload.progress.nextOffset <= offset) {
      throw new Error("刷新接口返回了无效的下一批次位置。");
    }

    offset = payload.progress.nextOffset;
    targetUsernames = payload.progress.targetUsernames;
  }

  throw new Error("刷新批次超过安全上限，已停止执行。");
}

export default {
  fetch() {
    return new Response("Not Found", { status: 404 });
  },

  async scheduled(controller, env, ctx) {
    // Retired schedules can still arrive while Cloudflare propagates trigger changes.
    if (!REFRESH_CRONS.has(controller.cron)) {
      console.warn("Ignoring retired refresh schedule", { cron: controller.cron });
      return;
    }
    const run = runHostedFullRefresh(env)
      .then((summary) => {
        console.log(
          "Scheduled full refresh completed",
          JSON.stringify({ cron: controller.cron, scheduledTime: controller.scheduledTime, ...summary }),
        );
      })
      .catch((error: unknown) => {
        console.error("Scheduled full refresh failed", {
          cron: controller.cron,
          scheduledTime: controller.scheduledTime,
          error: error instanceof Error ? error.message : String(error),
        });
        throw error;
      });

    ctx.waitUntil(run);
  },
} satisfies ExportedHandler<SchedulerEnv>;
