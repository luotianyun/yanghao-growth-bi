"use client";

import { type CSSProperties, useEffect, useRef, useState, useTransition } from "react";

import type { DashboardAccountRow, DashboardPayload, RefreshPayload } from "@/lib/bi-types";

const STAGE_ORDER = ["0-99", "100-299", "300-499", "500-999", "1000+", "未找到"] as const;
const STAGE_FILTER_LABELS = ["全部阶段", "待核实", "正常养号", "冲刺", "待确认挂车", "成功"] as const;
const FOLLOWER_STAGE_FILTER_LABELS = ["全部粉丝阶段", ...STAGE_ORDER] as const;
const SEVEN_DAY_GROWTH_FILTER_LABELS = ["全部", "是", "否"] as const;
const STATUS_LABELS = ["全部状态", "成功", "数据不足", "账号未找到", "刷新失败", "未刷新"] as const;

type DashboardPage = "overview" | "execution";

type ActionPriority = "P0" | "P1" | "P1机会";
type OwnerStructureCategory = "all" | "active" | "zeroFan" | "notFound";
type ExecutionKpiFocus = "todayAction" | "zeroFan" | "notFound" | "thousandPending";

type ActionRow = {
  username: string;
  ownerName: string;
  priority: ActionPriority;
  actionLabel: string;
  statusLabel: string;
  currentFollowers: number | null;
  previousFollowers: number | null;
  todayGrowth: number | null;
  sevenDayGrowth: number | null;
  currentStage: string;
  queryStatus: string;
  profileUrl: string;
  capturedAt: string | null;
  highlight: "danger" | "warning" | "growth" | "neutral";
};

type OwnerStructureRow = {
  ownerName: string;
  active: number;
  zeroFan: number;
  notFound: number;
  total: number;
};

type OwnerStructureFocus = {
  ownerName: string;
  category: OwnerStructureCategory;
};

const OWNER_STRUCTURE_LABELS: Record<OwnerStructureCategory, string> = {
  all: "全部账号",
  active: "活跃账号",
  zeroFan: "0粉账号",
  notFound: "未找到账号",
};

const EXECUTION_KPI_FOCUS_LABELS: Record<ExecutionKpiFocus, string> = {
  todayAction: "今日需处理",
  zeroFan: "0粉账号",
  notFound: "主页未找到",
  thousandPending: "千粉待确认",
};

function formatNumber(value: number | null) {
  if (value === null || !Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("zh-CN").format(value);
}

function formatSignedNumber(value: number | null) {
  if (value === null || !Number.isFinite(value)) return "数据不足";
  if (value === 0) return "0";
  return `${value > 0 ? "+" : ""}${new Intl.NumberFormat("zh-CN").format(value)}`;
}

function formatFilterDate(value: string) {
  if (!value) return "";
  return value;
}

function formatDateTime(value: string | null) {
  if (!value) return "暂无快照";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(value));
}

function formatDateOnly(value: string) {
  const match = value.match(/^\d{4}-\d{2}-\d{2}/);
  return match ? match[0] : value.trim() || "—";
}

function formatNurtureDays(registeredAt: string, snapshotDate: string) {
  const registered = formatDateOnly(registeredAt);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(registered) || !/^\d{4}-\d{2}-\d{2}$/.test(snapshotDate)) {
    return "—";
  }

  const registeredAtUtc = Date.parse(`${registered}T00:00:00Z`);
  const snapshotAtUtc = Date.parse(`${snapshotDate}T00:00:00Z`);
  const days = Math.floor((snapshotAtUtc - registeredAtUtc) / (24 * 60 * 60 * 1000));
  return Number.isFinite(days) && days >= 0 ? formatNumber(days) : "—";
}

function formatTeamFollowers(row: DashboardAccountRow) {
  if (row.notFound) return "未找到";
  return row.currentFollowers === null ? "数据不足" : formatNumber(row.currentFollowers);
}

function formatTodayPublishedVideos(row: DashboardAccountRow) {
  if (row.notFound) return "未找到";
  return row.todayPublishedVideoCount === null ? "数据不足" : formatNumber(row.todayPublishedVideoCount);
}

function formatThousandProgress(row: DashboardAccountRow) {
  if (row.currentFollowers === null) return row.notFound ? "0%" : "数据不足";
  return new Intl.NumberFormat("zh-CN", {
    style: "percent",
    maximumFractionDigits: 1,
  }).format(Math.min(Math.max(row.currentFollowers / 1000, 0), 1));
}

function formatCellText(value: string) {
  return value.trim() || "—";
}

function compareByUsername(left: { username: string }, right: { username: string }) {
  return left.username.localeCompare(right.username, "en");
}

function buildOwnerSummary(rows: DashboardAccountRow[]) {
  const summary = new Map<
    string,
    {
      ownerName: string;
      accountCount: number;
      currentFollowers: number;
      todayGrowth: number | null;
      todayGrowthCount: number;
      zeroFan: number;
      notFound: number;
    }
  >();

  for (const row of rows) {
    const current = summary.get(row.ownerName) ?? {
      ownerName: row.ownerName,
      accountCount: 0,
      currentFollowers: 0,
      todayGrowth: 0,
      todayGrowthCount: 0,
      zeroFan: 0,
      notFound: 0,
    };
    current.accountCount += 1;
    if (row.currentFollowers !== null) current.currentFollowers += row.currentFollowers;
    if (row.todayGrowth !== null) {
      current.todayGrowth = (current.todayGrowth ?? 0) + row.todayGrowth;
      current.todayGrowthCount += 1;
    }
    if (row.zeroFan) current.zeroFan += 1;
    if (row.notFound) current.notFound += 1;
    summary.set(row.ownerName, current);
  }

  return [...summary.values()].map((entry) => ({
    ...entry,
    todayGrowth: entry.todayGrowthCount > 0 ? entry.todayGrowth : null,
  }));
}

function buildActionRows(rows: DashboardAccountRow[]) {
  const rankedGrowth = rows
    .filter((row) => row.todayGrowth !== null && row.todayGrowth > 0)
    .sort((left, right) => {
      if ((right.todayGrowth ?? 0) !== (left.todayGrowth ?? 0)) {
        return (right.todayGrowth ?? 0) - (left.todayGrowth ?? 0);
      }
      return compareByUsername(left, right);
    })
    .slice(0, 10);
  const growthTargets = new Set(rankedGrowth.map((row) => row.username));
  const actions = new Map<string, ActionRow>();

  for (const row of rows) {
    if (row.notFound) {
      const thousandLoss = row.previousFollowers !== null && row.previousFollowers >= 1000;
      actions.set(row.username, {
        username: row.username,
        ownerName: row.ownerName,
        priority: "P0",
        actionLabel: thousandLoss ? "核实千粉账号消失原因" : "核实用户名或账号状态",
        statusLabel: thousandLoss ? "千粉损失" : "未找到",
        currentFollowers: row.currentFollowers,
        previousFollowers: row.previousFollowers,
        todayGrowth: row.todayGrowth,
        sevenDayGrowth: row.sevenDayGrowth,
        currentStage: row.currentStage,
        queryStatus: row.queryStatus,
        profileUrl: row.profileUrl,
        capturedAt: row.capturedAt,
        highlight: "danger",
      });
      continue;
    }

    if (row.thousandPending) {
      actions.set(row.username, {
        username: row.username,
        ownerName: row.ownerName,
        priority: "P0",
        actionLabel: "确认橱窗与挂车权限",
        statusLabel: "千粉待确认",
        currentFollowers: row.currentFollowers,
        previousFollowers: row.previousFollowers,
        todayGrowth: row.todayGrowth,
        sevenDayGrowth: row.sevenDayGrowth,
        currentStage: row.currentStage,
        queryStatus: row.queryStatus,
        profileUrl: row.profileUrl,
        capturedAt: row.capturedAt,
        highlight: "growth",
      });
      continue;
    }

    if (row.zeroFan) {
      actions.set(row.username, {
        username: row.username,
        ownerName: row.ownerName,
        priority: "P1",
        actionLabel: "检查发帖、内容与账号活跃状态",
        statusLabel: "0粉账号",
        currentFollowers: row.currentFollowers,
        previousFollowers: row.previousFollowers,
        todayGrowth: row.todayGrowth,
        sevenDayGrowth: row.sevenDayGrowth,
        currentStage: row.currentStage,
        queryStatus: row.queryStatus,
        profileUrl: row.profileUrl,
        capturedAt: row.capturedAt,
        highlight: "warning",
      });
      continue;
    }

    if (growthTargets.has(row.username)) {
      actions.set(row.username, {
        username: row.username,
        ownerName: row.ownerName,
        priority: "P1机会",
        actionLabel: "延续节奏并复用增长内容模板",
        statusLabel: "高增长机会",
        currentFollowers: row.currentFollowers,
        previousFollowers: row.previousFollowers,
        todayGrowth: row.todayGrowth,
        sevenDayGrowth: row.sevenDayGrowth,
        currentStage: row.currentStage,
        queryStatus: row.queryStatus,
        profileUrl: row.profileUrl,
        capturedAt: row.capturedAt,
        highlight: "growth",
      });
    }
  }

  const items = [...actions.values()].sort((left, right) => {
    const priorityWeight = { P0: 0, P1: 1, P1机会: 2 } as const;
    if (priorityWeight[left.priority] !== priorityWeight[right.priority]) {
      return priorityWeight[left.priority] - priorityWeight[right.priority];
    }
    if ((right.todayGrowth ?? -Infinity) !== (left.todayGrowth ?? -Infinity)) {
      return (right.todayGrowth ?? -Infinity) - (left.todayGrowth ?? -Infinity);
    }
    return compareByUsername(left, right);
  });

  const anomalyCount = new Set(
    items
      .filter((item) => item.priority === "P0" || item.priority === "P1")
      .map((item) => item.username),
  ).size;

  return { items, anomalyCount };
}

function matchesExecutionKpiFocus(row: DashboardAccountRow, focus: ExecutionKpiFocus) {
  if (focus === "todayAction") {
    return row.notFound || row.zeroFan || row.thousandPending;
  }
  if (focus === "zeroFan") return row.zeroFan;
  if (focus === "notFound") return row.notFound;
  return row.thousandPending;
}

function getOwnerStructureCategory(row: DashboardAccountRow): Exclude<OwnerStructureCategory, "all"> {
  if (row.notFound) return "notFound";
  if (row.zeroFan) return "zeroFan";
  return "active";
}

function buildOwnerStructure(rows: DashboardAccountRow[]) {
  const summary = new Map<string, OwnerStructureRow>();
  for (const row of rows) {
    const current = summary.get(row.ownerName) ?? {
      ownerName: row.ownerName,
      active: 0,
      zeroFan: 0,
      notFound: 0,
      total: 0,
    };
    current.total += 1;
    current[getOwnerStructureCategory(row)] += 1;
    summary.set(row.ownerName, current);
  }
  return [...summary.values()].sort((left, right) => right.total - left.total || left.ownerName.localeCompare(right.ownerName, "zh"));
}

export function DashboardClient({ defaultPage }: { defaultPage: DashboardPage }) {
  const [payload, setPayload] = useState<DashboardPayload | null>(null);
  const [requestedSnapshotDate, setRequestedSnapshotDate] = useState("");
  const [reloadVersion, setReloadVersion] = useState(0);
  const [ownerFilter, setOwnerFilter] = useState("全部负责人");
  const [stageFilter, setStageFilter] = useState("全部阶段");
  const [detailStageFilter, setDetailStageFilter] = useState("全部阶段");
  const [detailFollowerStageFilter, setDetailFollowerStageFilter] = useState("全部粉丝阶段");
  const [detailAccountIdFilter, setDetailAccountIdFilter] = useState("");
  const [detailSevenDayGrowthFilter, setDetailSevenDayGrowthFilter] = useState("全部");
  const [detailStatusFilter, setDetailStatusFilter] = useState("全部状态");
  const [executionKpiFocus, setExecutionKpiFocus] = useState<ExecutionKpiFocus | null>(null);
  const [structureFocus, setStructureFocus] = useState<OwnerStructureFocus | null>(null);
  const [actionPage, setActionPage] = useState(1);
  const [actionPageSize, setActionPageSize] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refreshMessage, setRefreshMessage] = useState("");
  const [isPending, startTransition] = useTransition();
  const actionQueueHeaderRef = useRef<HTMLDivElement>(null);
  const actionTaskListRef = useRef<HTMLDivElement>(null);
  const actionPaginationRef = useRef<HTMLDivElement>(null);
  const ownerStructureContentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError("");
      try {
        const query = requestedSnapshotDate
          ? `?snapshotDate=${encodeURIComponent(requestedSnapshotDate)}`
          : "";
        const response = await fetch(`/api/dashboard${query}`, {
          cache: "no-store",
        });
        if (!response.ok) {
          throw new Error("读取看板数据失败。");
        }
        const nextPayload = (await response.json()) as DashboardPayload;
        if (cancelled) return;
        setPayload(nextPayload);
        if (!requestedSnapshotDate) {
          setRequestedSnapshotDate(nextPayload.selectedSnapshotDate);
        }
      } catch (loadError) {
        if (cancelled) return;
        setError(loadError instanceof Error ? loadError.message : "读取看板数据失败。");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [requestedSnapshotDate, reloadVersion]);

  const ownerOptions = ["全部负责人", ...new Set((payload?.rows ?? []).map((row) => row.ownerName))];
  const baseRows =
    ownerFilter === "全部负责人"
      ? payload?.rows ?? []
      : (payload?.rows ?? []).filter((row) => row.ownerName === ownerFilter);

  const stageRows =
    stageFilter === "全部阶段"
      ? baseRows
      : baseRows.filter((row) => row.stageBand === stageFilter || row.currentStage === stageFilter);

  const executionRows =
    defaultPage === "execution" && executionKpiFocus
      ? baseRows.filter((row) => matchesExecutionKpiFocus(row, executionKpiFocus))
      : baseRows;

  const topGrowthRows = [...baseRows]
    .filter((row) => row.todayGrowth !== null && row.todayGrowth > 0)
    .sort((left, right) => {
      if ((right.todayGrowth ?? 0) !== (left.todayGrowth ?? 0)) {
        return (right.todayGrowth ?? 0) - (left.todayGrowth ?? 0);
      }
      return compareByUsername(left, right);
    })
    .slice(0, 6);
  const topGrowthLabelWidth = Math.min(
    18,
    Math.max(1, ...topGrowthRows.map((row) => row.username.replace(/^@/, "").length)),
  );

  const stageCounts = STAGE_ORDER.map((stage) => ({
    stage,
    count: baseRows.filter((row) => row.stageBand === stage).length,
  }));
  const stageMax = Math.max(1, ...stageCounts.map((entry) => entry.count));

  const ownerSummary = buildOwnerSummary(stageRows).sort((left, right) => {
    if (right.currentFollowers !== left.currentFollowers) {
      return right.currentFollowers - left.currentFollowers;
    }
    return left.ownerName.localeCompare(right.ownerName, "zh");
  });

  const actionResult = buildActionRows(executionRows);
  const actionTotalPages = Math.max(1, Math.ceil(actionResult.items.length / actionPageSize));
  const currentActionPage = Math.min(actionPage, actionTotalPages);
  const actionPageStart = (currentActionPage - 1) * actionPageSize;
  const pagedActionItems = actionResult.items.slice(actionPageStart, actionPageStart + actionPageSize);
  const hasActionPagination = actionResult.items.length > actionPageSize;
  const ownerStructure = buildOwnerStructure(executionRows);
  const structureRows = structureFocus
    ? executionRows.filter(
        (row) =>
          row.ownerName === structureFocus.ownerName &&
          (structureFocus.category === "all" || getOwnerStructureCategory(row) === structureFocus.category),
      )
    : executionRows;
  let detailRows = structureRows;
  const normalizedDetailAccountIdFilter = detailAccountIdFilter.trim().replace(/^@/, "").toLowerCase();
  if (normalizedDetailAccountIdFilter) {
    detailRows = detailRows.filter((item) =>
      item.username.replace(/^@/, "").toLowerCase().includes(normalizedDetailAccountIdFilter),
    );
  }
  if (detailFollowerStageFilter !== "全部粉丝阶段") {
    detailRows = detailRows.filter((item) => item.stageBand === detailFollowerStageFilter);
  }
  if (detailSevenDayGrowthFilter !== "全部") {
    detailRows = detailRows.filter((item) => {
      if (item.sevenDayGrowth === null) return false;
      return detailSevenDayGrowthFilter === "是" ? item.sevenDayGrowth < 50 : item.sevenDayGrowth >= 50;
    });
  }
  if (detailStageFilter !== "全部阶段") {
    detailRows = detailRows.filter((item) => item.currentStage === detailStageFilter);
  }
  if (detailStatusFilter !== "全部状态") {
    detailRows = detailRows.filter((item) => item.queryStatus === detailStatusFilter);
  }
  detailRows = [...detailRows].sort((left, right) => {
    const followerDifference = (right.currentFollowers ?? -1) - (left.currentFollowers ?? -1);
    return followerDifference || compareByUsername(left, right);
  });

  useEffect(() => {
    if (defaultPage !== "execution") return;

    // Keep the queue page within the owner-structure card's natural content height.
    const updateActionPageSize = () => {
      const ownerContent = ownerStructureContentRef.current;
      const actionHeader = actionQueueHeaderRef.current;
      const actionList = actionTaskListRef.current;
      const actionItem = actionList?.querySelector<HTMLElement>(".bi-task");
      if (!ownerContent || !actionHeader || !actionList || !actionItem) return;

      const ownerHeight = ownerContent.getBoundingClientRect().height;
      const headerStyles = window.getComputedStyle(actionHeader);
      const headerHeight =
        actionHeader.getBoundingClientRect().height + Number.parseFloat(headerStyles.marginBottom || "0");
      const paginationHeight = actionPaginationRef.current?.getBoundingClientRect().height ?? 0;
      const rowGap = Number.parseFloat(window.getComputedStyle(actionList).rowGap || "0");
      const itemHeight = actionItem.getBoundingClientRect().height;
      const availableHeight = ownerHeight - headerHeight - paginationHeight;
      const nextPageSize = Math.max(1, Math.floor((availableHeight + rowGap) / (itemHeight + rowGap)));

      setActionPageSize((current) => (current === nextPageSize ? current : nextPageSize));
    };

    updateActionPageSize();
    const observer = new ResizeObserver(updateActionPageSize);
    [ownerStructureContentRef.current, actionQueueHeaderRef.current, actionTaskListRef.current, actionPaginationRef.current]
      .filter((element) => element !== null)
      .forEach((element) => observer.observe(element));
    return () => observer.disconnect();
  }, [actionResult.items.length, currentActionPage, defaultPage, ownerStructure.length]);

  const currentFollowersTotal = baseRows.reduce((sum, row) => sum + (row.currentFollowers ?? 0), 0);
  const todayGrowthRows = baseRows.filter((row) => row.todayGrowth !== null);
  const todayNetGrowth = todayGrowthRows.reduce((sum, row) => sum + (row.todayGrowth ?? 0), 0);
  const todayPositiveCount = baseRows.filter((row) => (row.todayGrowth ?? 0) > 0).length;
  const readSuccessCount = baseRows.filter((row) => row.success).length;
  const thousandCount = baseRows.filter((row) => (row.currentFollowers ?? 0) >= 1000).length;
  const notFoundCount = baseRows.filter((row) => row.notFound).length;
  const zeroFanCount = baseRows.filter((row) => row.zeroFan).length;
  const thousandPendingCount = baseRows.filter((row) => row.thousandPending).length;
  const todayActionCount = baseRows.filter((row) => matchesExecutionKpiFocus(row, "todayAction")).length;
  const executionFocusLabel = executionKpiFocus ? EXECUTION_KPI_FOCUS_LABELS[executionKpiFocus] : null;

  function selectStructureFocus(ownerName: string, category: OwnerStructureCategory) {
    setDetailAccountIdFilter("");
    setDetailFollowerStageFilter("全部粉丝阶段");
    setDetailSevenDayGrowthFilter("全部");
    setDetailStageFilter("全部阶段");
    setDetailStatusFilter("全部状态");
    setStructureFocus((current) =>
      current?.ownerName === ownerName && current.category === category ? null : { ownerName, category },
    );
  }

  function toggleExecutionKpiFocus(focus: ExecutionKpiFocus) {
    setActionPage(1);
    setDetailAccountIdFilter("");
    setDetailFollowerStageFilter("全部粉丝阶段");
    setDetailSevenDayGrowthFilter("全部");
    setDetailStageFilter("全部阶段");
    setDetailStatusFilter("全部状态");
    setStructureFocus(null);
    setExecutionKpiFocus((current) => (current === focus ? null : focus));
  }

  function clearExecutionKpiFocus() {
    setActionPage(1);
    setExecutionKpiFocus(null);
    setStructureFocus(null);
    setDetailAccountIdFilter("");
    setDetailFollowerStageFilter("全部粉丝阶段");
    setDetailSevenDayGrowthFilter("全部");
    setDetailStageFilter("全部阶段");
    setDetailStatusFilter("全部状态");
  }

  async function runFullRefresh() {
    const refreshLabel = "强制全量刷新";
    setError("");
    setRefreshMessage(`开始执行${refreshLabel}…`);

    let nextOffset = 0;
    let succeeded = 0;
    let dataInsufficient = 0;
    let notFound = 0;
    let failed = 0;
    let targetUsernames: string[] | null = null;
    for (;;) {
      const response = await fetch("/api/refresh", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ offset: nextOffset, force: true, targetUsernames }),
      });
      const result = (await response.json()) as RefreshPayload;
      if (result.state === "error") {
        setRefreshMessage("");
        setError(result.message);
        return;
      }

      succeeded += result.progress.succeeded;
      dataInsufficient += result.progress.dataInsufficient;
      notFound += result.progress.notFound;
      failed += result.progress.failed;
      targetUsernames = result.progress.targetUsernames;
      setRefreshMessage(
        `${refreshLabel}：${result.progress.processed}/${result.progress.total}，命中 ${succeeded}，数据不足 ${dataInsufficient}，未找到 ${notFound}，失败 ${failed}，跳过 ${result.progress.skipped}`,
      );

      if (result.progress.nextOffset === null) {
        startTransition(() => {
          setRequestedSnapshotDate(result.snapshotDate);
          setReloadVersion((value) => value + 1);
        });
        setRefreshMessage(
          `${refreshLabel}已完成：命中 ${succeeded}，数据不足 ${dataInsufficient}，未找到 ${notFound}，失败 ${failed}；最新快照日期为 ${result.snapshotDate}。`,
        );
        return;
      }

      nextOffset = result.progress.nextOffset;
    }
  }

  return (
    <div className="bi-site">
      <header className="bi-topbar">
        <div className="bi-brand">
          <h1>养号增长 BI</h1>
          <div className="bi-brand-meta">
            <p>
              数据更新：{payload?.generatedAt ? formatDateTime(payload.generatedAt) : "等待数据"}
              {" · "}
              {baseRows.length} 个账号
            </p>
            <p>刷新策略：{payload?.configuration.notice || "等待看板数据…"}</p>
          </div>
        </div>

        <div className="bi-toolbar">
          <nav className="bi-tabs" aria-label="页面导航">
            <a className={`bi-tab ${defaultPage === "overview" ? "is-active" : ""}`} href="/overview">
              管理总览
            </a>
            <a className={`bi-tab ${defaultPage === "execution" ? "is-active" : ""}`} href="/execution">
              团队执行
            </a>
          </nav>

          <div className="bi-controls">
            <label className="bi-control">
              <span>快照日期</span>
              <select
                value={requestedSnapshotDate || payload?.selectedSnapshotDate || ""}
                onChange={(event) =>
                  startTransition(() => {
                    setRequestedSnapshotDate(event.target.value);
                    setStageFilter("全部阶段");
                    setStructureFocus(null);
                    setActionPage(1);
                  })
                }
              >
                {(payload?.availableSnapshotDates ?? []).map((date) => (
                  <option key={date} value={date}>
                    {formatFilterDate(date)}
                  </option>
                ))}
              </select>
            </label>

            <label className="bi-control">
              <span>负责人</span>
              <select
                value={ownerFilter}
                onChange={(event) => {
                  setOwnerFilter(event.target.value);
                  setStageFilter("全部阶段");
                  setStructureFocus(null);
                  setActionPage(1);
                }}
              >
                {ownerOptions.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="bi-actions">
            <button
              className="bi-button bi-button-secondary"
              type="button"
              disabled={isPending}
              onClick={() => void runFullRefresh()}
            >
              强制全量刷新
            </button>
            <a className="bi-button bi-button-primary" href="/accounts">
              账号管理
            </a>
          </div>
        </div>
      </header>

      {refreshMessage || error ? (
        <section className="bi-notice-row">
          {refreshMessage ? <div className="bi-notice is-growth">{refreshMessage}</div> : null}
          {error ? <div className="bi-notice is-danger">{error}</div> : null}
        </section>
      ) : null}

      {loading ? (
        <div className="bi-state-card">正在加载看板数据…</div>
      ) : payload ? (
        <main className="bi-page">
          {defaultPage === "overview" ? (
            <>
              <section className="bi-kpis">
                <article className="bi-kpi">
                  <span className="bi-kpi-label">账号总数</span>
                  <strong className="bi-kpi-value">{formatNumber(baseRows.length)}</strong>
                  <span className="bi-kpi-note">{formatNumber(readSuccessCount)} 个主页读取成功</span>
                </article>
                <article className="bi-kpi">
                  <span className="bi-kpi-label">当前总粉丝</span>
                  <strong className="bi-kpi-value">{formatNumber(currentFollowersTotal)}</strong>
                  <span className="bi-kpi-note">{formatNumber(thousandCount)} 个账号突破千粉</span>
                </article>
                <article className="bi-kpi">
                  <span className="bi-kpi-label">今日净涨粉</span>
                  <strong className="bi-kpi-value is-positive">{formatSignedNumber(todayGrowthRows.length ? todayNetGrowth : null)}</strong>
                  <span className="bi-kpi-note">{formatNumber(todayPositiveCount)} 个账号实现增长</span>
                </article>
                <article className="bi-kpi">
                  <span className="bi-kpi-label">异常账号</span>
                  <strong className="bi-kpi-value is-danger">{formatNumber(notFoundCount)}</strong>
                  <span className="bi-kpi-note">主页未找到，需人工核实</span>
                </article>
              </section>

              <section className="bi-grid-two">
                <article className="bi-panel">
                  <div className="bi-panel-title">
                    <div>
                      <h2>粉丝阶段分布</h2>
                      <p>点击阶段可联动负责人表现</p>
                    </div>
                    <button
                      className="bi-inline-link"
                      type="button"
                      onClick={() => setStageFilter("全部阶段")}
                    >
                      {stageFilter}
                    </button>
                  </div>
                  <div className="bi-bar-list">
                    {stageCounts.map((entry) => (
                      <button
                        key={entry.stage}
                        className={`bi-bar-row ${stageFilter === entry.stage ? "is-selected" : ""}`}
                        type="button"
                        title={`${entry.stage}：${entry.count} 个账号`}
                        onClick={() => setStageFilter(stageFilter === entry.stage ? "全部阶段" : entry.stage)}
                      >
                        <span className="bi-bar-label">{entry.stage}</span>
                        <span className="bi-track">
                          <span
                            className={`bi-fill ${entry.stage === "1000+" ? "is-growth" : ""} ${entry.stage === "未找到" ? "is-danger" : ""}`}
                            style={{ width: `${(entry.count / stageMax) * 100}%` }}
                          />
                        </span>
                        <span className="bi-bar-value">{formatNumber(entry.count)}</span>
                      </button>
                    ))}
                  </div>
                </article>

                <article className="bi-panel">
                  <div className="bi-panel-title">
                    <div>
                      <h2>今日涨粉 Top 6</h2>
                      <p>仅统计所选日期可计算且大于 0 的账号</p>
                    </div>
                    <span className="bi-chip">{payload.selectedSnapshotDate}</span>
                  </div>
                  <div
                    className="bi-bar-list bi-growth-list"
                    style={{ "--bi-growth-label-width": `${topGrowthLabelWidth}ch` } as CSSProperties}
                  >
                    {topGrowthRows.length ? (
                      topGrowthRows.map((row) => (
                        <a
                          key={row.username}
                          className="bi-bar-row bi-growth-row"
                          href={row.profileUrl}
                          target="_blank"
                          rel="noreferrer"
                          title={`账号：${row.username.replace(/^@/, "")}\n负责人：${row.ownerName}`}
                        >
                          <span className="bi-bar-label">{row.username.replace(/^@/, "")}</span>
                          <span className="bi-track">
                            <span
                              className="bi-fill is-growth"
                              style={{
                                width: `${((row.todayGrowth ?? 0) / (topGrowthRows[0].todayGrowth ?? 1)) * 100}%`,
                              }}
                            />
                          </span>
                          <span className="bi-bar-value is-positive">{formatSignedNumber(row.todayGrowth)}</span>
                        </a>
                      ))
                    ) : (
                      <div className="bi-empty">所选范围暂无可计算的正增长账号。</div>
                    )}
                  </div>
                </article>
              </section>

              <article className="bi-panel">
                <div className="bi-panel-title">
                  <div>
                    <h2>负责人表现</h2>
                    <p>当前以总粉丝降序展示，点击负责人会同步全页筛选</p>
                  </div>
                  <span className="bi-chip">{stageFilter}</span>
                </div>
                <div className="bi-table-wrap">
                  <table className="bi-owner-summary-table">
                    <thead>
                      <tr>
                        <th>负责人</th>
                        <th className="bi-num">账号数</th>
                        <th className="bi-num">当前总粉丝</th>
                        <th className="bi-num">今日涨粉</th>
                        <th className="bi-num">0粉</th>
                        <th className="bi-num">未找到</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ownerSummary.map((row) => (
                        <tr key={row.ownerName}>
                          <td>
                            <button
                              className="bi-owner-link"
                              type="button"
                              onClick={() => {
                                setOwnerFilter(ownerFilter === row.ownerName ? "全部负责人" : row.ownerName);
                                setActionPage(1);
                              }}
                            >
                              {row.ownerName}
                            </button>
                          </td>
                          <td className="bi-num">{formatNumber(row.accountCount)}</td>
                          <td className="bi-num">{formatNumber(row.currentFollowers)}</td>
                          <td className={`bi-num ${row.todayGrowth !== null && row.todayGrowth > 0 ? "is-positive" : ""}`}>
                            {formatSignedNumber(row.todayGrowth)}
                          </td>
                          <td className="bi-num">{formatNumber(row.zeroFan)}</td>
                          <td className={`bi-num ${row.notFound > 0 ? "is-danger" : ""}`}>{formatNumber(row.notFound)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </article>
            </>
          ) : (
            <>
              <section className="bi-kpis">
                <button
                  className={`bi-kpi bi-kpi-button ${executionKpiFocus === "todayAction" ? "is-selected" : ""}`}
                  type="button"
                  aria-pressed={executionKpiFocus === "todayAction"}
                  title="筛选今日需处理账号"
                  onClick={() => toggleExecutionKpiFocus("todayAction")}
                >
                  <span className="bi-kpi-label">今日需处理</span>
                  <strong className="bi-kpi-value is-warning">{formatNumber(todayActionCount)}</strong>
                  <span className="bi-kpi-note">异常、0粉与千粉待确认</span>
                </button>
                <button
                  className={`bi-kpi bi-kpi-button ${executionKpiFocus === "zeroFan" ? "is-selected" : ""}`}
                  type="button"
                  aria-pressed={executionKpiFocus === "zeroFan"}
                  title="筛选 0 粉账号"
                  onClick={() => toggleExecutionKpiFocus("zeroFan")}
                >
                  <span className="bi-kpi-label">0粉账号</span>
                  <strong className="bi-kpi-value is-warning">{formatNumber(zeroFanCount)}</strong>
                  <span className="bi-kpi-note">优先检查内容发布与账号状态</span>
                </button>
                <button
                  className={`bi-kpi bi-kpi-button ${executionKpiFocus === "notFound" ? "is-selected" : ""}`}
                  type="button"
                  aria-pressed={executionKpiFocus === "notFound"}
                  title="筛选主页未找到账号"
                  onClick={() => toggleExecutionKpiFocus("notFound")}
                >
                  <span className="bi-kpi-label">主页未找到</span>
                  <strong className="bi-kpi-value is-danger">{formatNumber(notFoundCount)}</strong>
                  <span className="bi-kpi-note">核实用户名或封禁状态</span>
                </button>
                <button
                  className={`bi-kpi bi-kpi-button ${executionKpiFocus === "thousandPending" ? "is-selected" : ""}`}
                  type="button"
                  aria-pressed={executionKpiFocus === "thousandPending"}
                  title="筛选千粉待确认账号"
                  onClick={() => toggleExecutionKpiFocus("thousandPending")}
                >
                  <span className="bi-kpi-label">千粉待确认</span>
                  <strong className="bi-kpi-value is-positive">{formatNumber(thousandPendingCount)}</strong>
                  <span className="bi-kpi-note">确认橱窗及挂车权限</span>
                </button>
              </section>

              <div className="bi-kpi-filter-hint" aria-live="polite">
                {executionFocusLabel ? (
                  <>
                    <span>当前指标联动：{executionFocusLabel}。行动队列、负责人结构和账号明细已同步筛选。</span>
                    <button className="bi-inline-link" type="button" onClick={clearExecutionKpiFocus}>
                      清除指标联动
                    </button>
                  </>
                ) : (
                  <span>点击任一指标卡，可同步筛选行动队列、负责人账号结构和账号明细；再次点击同一卡片可取消。</span>
                )}
              </div>

              <section className="bi-action-layout">
                <article className="bi-panel bi-action-queue-panel">
                  <div ref={actionQueueHeaderRef} className="bi-panel-title">
                    <div>
                      <h2>今日行动队列</h2>
                      <p>{executionFocusLabel ? `已按“${executionFocusLabel}”指标联动筛选。` : "按优先级、今日涨粉与账号名排序"}</p>
                    </div>
                    <span className="bi-chip">{formatNumber(actionResult.items.length)} 条</span>
                  </div>
                  <div ref={actionTaskListRef} className="bi-task-list">
                    {actionResult.items.length ? (
                      pagedActionItems.map((item) => (
                        <div key={item.username} className="bi-task">
                          <span className={`bi-priority ${item.priority === "P0" ? "is-danger" : item.priority === "P1" ? "is-warning" : "is-growth"}`}>
                            {item.priority === "P1机会" ? "P1 机会" : item.priority}
                          </span>
                          <strong>{item.username}</strong>
                          <span className="bi-task-action">{item.actionLabel}</span>
                          <span
                            className={`bi-status ${item.highlight === "danger" ? "is-danger" : item.highlight === "warning" ? "is-warning" : item.highlight === "growth" ? "is-growth" : ""}`}
                          >
                            {item.statusLabel === "高增长机会"
                              ? formatSignedNumber(item.todayGrowth)
                              : item.statusLabel === "千粉待确认"
                                ? `${formatNumber(item.currentFollowers)} 粉`
                                : item.statusLabel === "千粉损失"
                                  ? `千粉损失 · 昨日 ${formatNumber(item.previousFollowers)} 粉`
                                : item.statusLabel}
                          </span>
                        </div>
                      ))
                    ) : (
                      <div className="bi-empty">当前范围暂无需要跟进的异常或增长机会。</div>
                    )}
                  </div>
                  {hasActionPagination ? (
                    <div ref={actionPaginationRef} className="bi-pagination" aria-label="今日行动队列分页">
                      <span>
                        显示 {actionPageStart + 1}-{Math.min(actionPageStart + actionPageSize, actionResult.items.length)} / {actionResult.items.length} 条
                      </span>
                      <div>
                        <button
                          className="bi-button bi-button-secondary"
                          type="button"
                          disabled={currentActionPage <= 1}
                          onClick={() => setActionPage(currentActionPage - 1)}
                        >
                          上一页
                        </button>
                        <strong>
                          第 {currentActionPage} / {actionTotalPages} 页
                        </strong>
                        <button
                          className="bi-button bi-button-secondary"
                          type="button"
                          disabled={currentActionPage >= actionTotalPages}
                          onClick={() => setActionPage(currentActionPage + 1)}
                        >
                          下一页
                        </button>
                      </div>
                    </div>
                  ) : null}
                </article>

                <article className="bi-panel bi-owner-structure-panel">
                  <div ref={ownerStructureContentRef} className="bi-owner-structure-content">
                    <div className="bi-panel-title">
                    <div>
                      <h2>负责人账号结构</h2>
                      <p>
                        {structureFocus
                          ? `已筛选 ${structureFocus.ownerName} · ${OWNER_STRUCTURE_LABELS[structureFocus.category]}，下方显示全部符合条件的账号。`
                          : executionFocusLabel
                            ? `已按“${executionFocusLabel}”指标联动筛选；点击负责人或颜色分段继续缩小明细。`
                            : "点击负责人查看全部账号；点击颜色分段筛选下方账号明细。"}
                      </p>
                    </div>
                    {structureFocus ? (
                      <button className="bi-inline-link" type="button" onClick={() => setStructureFocus(null)}>
                        清除结构筛选
                      </button>
                    ) : null}
                  </div>
                  <div className="bi-owner-bars">
                    {ownerStructure.map((row) => {
                      const selectedCategory = structureFocus?.ownerName === row.ownerName ? structureFocus.category : null;
                      return (
                        <div key={row.ownerName} className="bi-owner-row">
                          <button
                            className={`bi-owner-link ${selectedCategory === "all" ? "is-selected" : ""}`}
                            type="button"
                            title={`查看 ${row.ownerName} 的全部账号`}
                            onClick={() => selectStructureFocus(row.ownerName, "all")}
                          >
                            {row.ownerName}
                          </button>
                          <div className="bi-owner-stack-wrap">
                            <div className="bi-stack" aria-label={`${row.ownerName} 的账号结构`}>
                              <button
                                className={`bi-stack-segment is-active ${selectedCategory === "active" ? "is-selected" : ""}`}
                                type="button"
                                style={{ width: `${(row.active / Math.max(1, row.total)) * 100}%` }}
                                aria-label={`${row.ownerName} 活跃账号 ${row.active} 个，点击查看明细`}
                                aria-pressed={selectedCategory === "active"}
                                title={`${row.ownerName} 活跃账号 ${row.active} 个，点击查看明细`}
                                onClick={() => selectStructureFocus(row.ownerName, "active")}
                              />
                              <button
                                className={`bi-stack-segment is-warning ${selectedCategory === "zeroFan" ? "is-selected" : ""}`}
                                type="button"
                                style={{ width: `${(row.zeroFan / Math.max(1, row.total)) * 100}%` }}
                                aria-label={`${row.ownerName} 0粉账号 ${row.zeroFan} 个，点击查看明细`}
                                aria-pressed={selectedCategory === "zeroFan"}
                                title={`${row.ownerName} 0粉账号 ${row.zeroFan} 个，点击查看明细`}
                                onClick={() => selectStructureFocus(row.ownerName, "zeroFan")}
                              />
                              <button
                                className={`bi-stack-segment is-danger ${selectedCategory === "notFound" ? "is-selected" : ""}`}
                                type="button"
                                style={{ width: `${(row.notFound / Math.max(1, row.total)) * 100}%` }}
                                aria-label={`${row.ownerName} 未找到账号 ${row.notFound} 个，点击查看明细`}
                                aria-pressed={selectedCategory === "notFound"}
                                title={`${row.ownerName} 未找到账号 ${row.notFound} 个，点击查看明细`}
                                onClick={() => selectStructureFocus(row.ownerName, "notFound")}
                              />
                            </div>
                            <div className="bi-owner-counts">
                              <span className="is-active">活跃 {formatNumber(row.active)}</span>
                              <span className="is-warning">0粉 {formatNumber(row.zeroFan)}</span>
                              <span className="is-danger">未找到 {formatNumber(row.notFound)}</span>
                            </div>
                          </div>
                          <span className="bi-num">{formatNumber(row.total)}</span>
                        </div>
                      );
                    })}
                  </div>
                  <div className="bi-legend">
                    <span><i className="is-active" /> 活跃账号</span>
                    <span><i className="is-warning" /> 0粉账号</span>
                    <span><i className="is-danger" /> 未找到</span>
                  </div>
                  </div>
                </article>
              </section>

              <article className="bi-panel">
                <div className="bi-panel-title">
                  <div>
                    <h2>团队看板</h2>
                    <p>
                      {structureFocus
                        ? `来自 ${structureFocus.ownerName} · ${OWNER_STRUCTURE_LABELS[structureFocus.category]} 的结构筛选。`
                        : executionFocusLabel
                          ? `来自“${executionFocusLabel}”指标卡的联动筛选。`
                          : "按 Excel 团队看板字段展示当前范围内的全部账号"}
                    </p>
                  </div>
                  <span className="bi-chip">{formatNumber(detailRows.length)} 条</span>
                </div>

                <div className="bi-filter-row">
                  <label className="bi-control">
                    <span>账号 ID</span>
                    <input
                      type="search"
                      value={detailAccountIdFilter}
                      placeholder="输入账号 ID"
                      onChange={(event) => setDetailAccountIdFilter(event.target.value)}
                    />
                  </label>
                  <label className="bi-control">
                    <span>粉丝阶段</span>
                    <select
                      value={detailFollowerStageFilter}
                      onChange={(event) => setDetailFollowerStageFilter(event.target.value)}
                    >
                      {FOLLOWER_STAGE_FILTER_LABELS.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="bi-control">
                    <span>7天涨粉 &lt; 50</span>
                    <select
                      value={detailSevenDayGrowthFilter}
                      onChange={(event) => setDetailSevenDayGrowthFilter(event.target.value)}
                    >
                      {SEVEN_DAY_GROWTH_FILTER_LABELS.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="bi-control">
                    <span>当前阶段</span>
                    <select value={detailStageFilter} onChange={(event) => setDetailStageFilter(event.target.value)}>
                      {STAGE_FILTER_LABELS.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="bi-control">
                    <span>查询状态</span>
                    <select value={detailStatusFilter} onChange={(event) => setDetailStatusFilter(event.target.value)}>
                      {STATUS_LABELS.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="bi-active-filters">
                  {executionFocusLabel ? <span className="bi-chip">指标联动：{executionFocusLabel}</span> : null}
                  {structureFocus ? (
                    <span className="bi-chip">
                      结构筛选：{structureFocus.ownerName} · {OWNER_STRUCTURE_LABELS[structureFocus.category]}
                    </span>
                  ) : null}
                </div>

                <div className="bi-table-wrap">
                  <table className="bi-detail-table bi-team-table">
                    <thead>
                      <tr>
                        <th>序号</th>
                        <th>账号用户名</th>
                        <th>负责人</th>
                        <th>登录手机</th>
                        <th>注册日期</th>
                        <th className="bi-num">养号天数*</th>
                        <th className="bi-num">当前粉丝</th>
                        <th className="bi-num">今日涨粉</th>
                        <th className="bi-num">7D涨粉</th>
                        <th className="bi-num">千粉进度</th>
                        <th className="bi-num">今日发布视频数量</th>
                        <th>橱窗状态</th>
                        <th>挂车状态</th>
                        <th>当前阶段</th>
                        <th>运营备注</th>
                        <th>公开昵称</th>
                        <th className="bi-num">点赞数</th>
                        <th className="bi-num">关注数</th>
                        <th>查询状态</th>
                        <th>主页链接</th>
                        <th>抓取时间（北京时间）</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detailRows.map((item, index) => (
                        <tr key={item.username}>
                          <td className="bi-num">{index + 1}</td>
                          <td>{item.username}</td>
                          <td>{item.ownerName}</td>
                          <td>{formatCellText(item.loginPhone)}</td>
                          <td>{formatDateOnly(item.registeredAt)}</td>
                          <td className="bi-num">{formatNurtureDays(item.registeredAt, payload.selectedSnapshotDate)}</td>
                          <td className="bi-num">{formatTeamFollowers(item)}</td>
                          <td className={`bi-num ${item.todayGrowth !== null && item.todayGrowth > 0 ? "is-positive" : ""}`}>
                            {formatSignedNumber(item.todayGrowth)}
                          </td>
                          <td className={`bi-num ${item.sevenDayGrowth !== null && item.sevenDayGrowth > 0 ? "is-positive" : ""}`}>
                            {formatSignedNumber(item.sevenDayGrowth)}
                          </td>
                          <td className="bi-num">{formatThousandProgress(item)}</td>
                          <td className="bi-num" title={item.todayPublishedVideoValidation || undefined}>
                            {formatTodayPublishedVideos(item)}
                          </td>
                          <td>{formatCellText(item.storefrontStatus)}</td>
                          <td>{formatCellText(item.cartStatus)}</td>
                          <td>{item.currentStage}</td>
                          <td>{formatCellText(item.operationNotes)}</td>
                          <td>{formatCellText(item.displayName)}</td>
                          <td className="bi-num">{formatNumber(item.likeCount)}</td>
                          <td className="bi-num">{formatNumber(item.followingCount)}</td>
                          <td>
                            <span className={`bi-status ${item.queryStatus === "账号未找到" ? "is-danger" : item.queryStatus === "成功" ? "is-growth" : item.queryStatus === "数据不足" || item.queryStatus === "刷新失败" ? "is-warning" : ""}`}>
                              {item.queryStatus}
                            </span>
                          </td>
                          <td>
                            <a href={item.profileUrl} target="_blank" rel="noreferrer">
                              打开主页
                            </a>
                          </td>
                          <td>{formatDateTime(item.capturedAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </article>
            </>
          )}
        </main>
      ) : (
        <div className="bi-state-card is-danger">暂时无法显示看板数据。</div>
      )}
    </div>
  );
}
