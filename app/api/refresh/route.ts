import { normalizeTodayVideoMetrics, refreshDashboardBatch } from "@/lib/bi-data";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let body: {
    offset?: unknown;
    force?: unknown;
    targetUsernames?: unknown;
    snapshotDate?: unknown;
    todayVideoMetrics?: unknown;
  };
  try {
    body = (await request.json()) as {
      offset?: unknown;
      force?: unknown;
      targetUsernames?: unknown;
      snapshotDate?: unknown;
      todayVideoMetrics?: unknown;
    };
  } catch {
    return Response.json(
      { state: "error", message: "刷新请求格式无效。" },
      {
        status: 400,
        headers: {
          "Cache-Control": "private, no-store",
        },
      },
    );
  }

  const offset = typeof body.offset === "number" ? body.offset : 0;
  const force = body.force === true;
  const snapshotDate = typeof body.snapshotDate === "string" ? body.snapshotDate : undefined;
  const todayVideoMetrics = normalizeTodayVideoMetrics(body.todayVideoMetrics);
  if (snapshotDate && !force) {
    return Response.json(
      { state: "error", message: "历史快照补录必须执行强制全量刷新。" },
      {
        status: 400,
        headers: {
          "Cache-Control": "private, no-store",
        },
      },
    );
  }
  const payload = await refreshDashboardBatch(offset, force, body.targetUsernames, {
    snapshotDate,
    todayVideoMetrics,
  });
  const status = payload.state === "error" ? 502 : 200;
  console.log("Refresh batch result", {
    source: request.headers.get("cf-worker") ? "worker" : "browser-or-api",
    ray: request.headers.get("cf-ray"),
    offset,
    force,
    result: payload.state === "ready" ? { ...payload.progress, targetUsernames: undefined } : payload.message,
  });

  return Response.json(payload, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
    },
  });
}
