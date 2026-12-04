"use client";

import { type ChangeEvent, useEffect, useState, useTransition } from "react";

import type { AccountAdminRow, AccountImportResult, AccountsPayload, RefreshPayload } from "@/lib/bi-types";
import { downloadXlsx, readXlsxRows } from "@/lib/xlsx-client";

type AccountFormState = {
  originalUsername: string;
  username: string;
  ownerName: string;
  loginPhone: string;
  registeredAt: string;
  storefrontStatus: string;
  cartStatus: string;
  operationNotes: string;
};

const EMPTY_FORM: AccountFormState = {
  originalUsername: "",
  username: "",
  ownerName: "",
  loginPhone: "",
  registeredAt: "",
  storefrontStatus: "",
  cartStatus: "",
  operationNotes: "",
};

const PAGE_SIZE = 20;
const ACCOUNT_IMPORT_HEADERS = [
  "账号用户名",
  "负责人",
  "登录手机",
  "注册日期",
  "橱窗状态",
  "挂车状态",
  "运营备注",
] as const;

function formatNumber(value: number | null) {
  if (value === null || !Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("zh-CN").format(value);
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

function toFormState(account?: AccountAdminRow): AccountFormState {
  if (!account) return EMPTY_FORM;
  return {
    originalUsername: account.username,
    username: account.username,
    ownerName: account.ownerName,
    loginPhone: account.loginPhone,
    registeredAt: account.registeredAt,
    storefrontStatus: account.storefrontStatus,
    cartStatus: account.cartStatus,
    operationNotes: account.operationNotes,
  };
}

function fileDateStamp() {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(new Date())
    .match(/\d+/g);
  return parts ? parts.join("") : "export";
}

function accountExportRows(accounts: AccountAdminRow[]) {
  return accounts.map((account) => [
    account.username,
    account.ownerName,
    account.loginPhone,
    account.registeredAt,
    account.storefrontStatus,
    account.cartStatus,
    account.operationNotes,
  ]);
}

function statusClassName(status: AccountAdminRow["latestQueryStatus"]) {
  if (status === "账号未找到") return "is-danger";
  if (status === "成功") return "is-growth";
  return status === "数据不足" || status === "刷新失败" ? "is-warning" : "";
}

function isExceptionAccount(account: AccountAdminRow) {
  return account.latestQueryStatus === "账号未找到";
}

export function AccountsClient() {
  const [payload, setPayload] = useState<AccountsPayload | null>(null);
  const [form, setForm] = useState<AccountFormState>(EMPTY_FORM);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [accountFilter, setAccountFilter] = useState("");
  const [ownerFilter, setOwnerFilter] = useState("");
  const [exceptionFilter, setExceptionFilter] = useState(false);
  const [page, setPage] = useState(1);
  const [importing, setImporting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError("");
      try {
        const response = await fetch("/api/accounts", { cache: "no-store" });
        if (!response.ok) {
          throw new Error("读取账号管理数据失败。");
        }
        const nextPayload = (await response.json()) as AccountsPayload;
        if (!cancelled) setPayload(nextPayload);
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : "读取账号管理数据失败。");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [reloadVersion]);

  async function saveAccount() {
    setError("");
    setMessage("");
    const response = await fetch("/api/accounts", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(form),
    });
    const result = (await response.json()) as AccountsPayload | { message: string };
    if (!response.ok) {
      setError("message" in result ? result.message : "保存账号失败。");
      return;
    }
    setPayload(result as AccountsPayload);
    setForm(EMPTY_FORM);
    setPage(1);
    setMessage("账号主档已保存。");
  }

  async function deleteAccount(username: string) {
    if (!confirm(`确定删除 ${username} 及其历史快照吗？`)) return;
    setError("");
    setMessage("");
    const response = await fetch(`/api/accounts?username=${encodeURIComponent(username)}`, {
      method: "DELETE",
    });
    const result = (await response.json()) as AccountsPayload | { message: string };
    if (!response.ok) {
      setError("message" in result ? result.message : "删除账号失败。");
      return;
    }
    setPayload(result as AccountsPayload);
    setForm(EMPTY_FORM);
    setPage(1);
    setMessage("账号已删除。");
  }

  function exportAccounts() {
    if (!payload) return;
    downloadXlsx(
      `养号账号主档_${fileDateStamp()}.xlsx`,
      [ACCOUNT_IMPORT_HEADERS, ...accountExportRows(payload.accounts)],
      [22, 14, 18, 14, 14, 14, 38],
    );
    setMessage(`已导出 ${payload.accounts.length} 条账号主档。`);
  }

  function downloadImportTemplate() {
    downloadXlsx(
      "养号账号主档导入模板.xlsx",
      [
        ACCOUNT_IMPORT_HEADERS,
        ["@example_account", "负责人姓名", "登录手机", "2026-08-24", "待确认", "待确认", "示例行可删除"],
      ],
      [22, 14, 18, 14, 14, 14, 38],
    );
    setMessage("已下载 Excel 导入模板。");
  }

  async function importAccounts(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setError("");
    setMessage("");

    try {
      if (!/\.xlsx$/i.test(file.name)) {
        throw new Error("请上传 .xlsx 格式的 Excel 文件。");
      }
      if (file.size > 8 * 1024 * 1024) {
        throw new Error("Excel 文件不能超过 8MB。");
      }

      setImporting(true);
      const rows = readXlsxRows(await file.arrayBuffer()).filter((row) =>
        Object.values(row).some((value) => value.trim()),
      );
      if (!rows.length) {
        throw new Error("Excel 中没有可导入的数据行。");
      }

      const response = await fetch("/api/accounts?action=import", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ rows }),
      });
      const result = (await response.json()) as AccountImportResult | { message: string };
      if (!response.ok) {
        throw new Error("message" in result ? result.message : "导入账号失败。");
      }

      const imported = result as AccountImportResult;
      setPayload(imported.payload);
      setPage(1);
      const invalidHint = imported.summary.invalidRows.length
        ? `；${imported.summary.invalidRows.length} 行缺少账号已跳过`
        : "";
      setMessage(
        `Excel 已导入：新增 ${imported.summary.added} 条，更新 ${imported.summary.updated} 条${invalidHint}。`,
      );
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : "导入账号失败。");
    } finally {
      input.value = "";
      setImporting(false);
    }
  }

  async function refreshNewAccounts() {
    setError("");
    setMessage("开始执行新账号刷新…");
    setRefreshing(true);

    let nextOffset = 0;
    let succeeded = 0;
    let dataInsufficient = 0;
    let notFound = 0;
    let failed = 0;
    let targetUsernames: string[] | null = null;

    try {
      for (;;) {
        const response = await fetch("/api/refresh", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ offset: nextOffset, force: false, targetUsernames }),
        });
        const result = (await response.json()) as RefreshPayload;
        if (!response.ok || result.state === "error") {
          throw new Error(result.state === "error" ? result.message : "新账号刷新失败。");
        }

        succeeded += result.progress.succeeded;
        dataInsufficient += result.progress.dataInsufficient;
        notFound += result.progress.notFound;
        failed += result.progress.failed;
        targetUsernames = result.progress.targetUsernames;
        setMessage(
          `新账号刷新：${result.progress.processed}/${result.progress.total}，命中 ${succeeded}，数据不足 ${dataInsufficient}，未找到 ${notFound}，失败 ${failed}，跳过 ${result.progress.skipped}`,
        );

        if (result.progress.nextOffset === null) {
          setMessage(
            `新账号刷新已完成：命中 ${succeeded}，数据不足 ${dataInsufficient}，未找到 ${notFound}，失败 ${failed}。`,
          );
          startTransition(() => setReloadVersion((value) => value + 1));
          return;
        }

        nextOffset = result.progress.nextOffset;
      }
    } catch (refreshError) {
      setMessage("");
      setError(refreshError instanceof Error ? refreshError.message : "新账号刷新失败。");
    } finally {
      setRefreshing(false);
    }
  }

  const owners = payload
    ? [...new Set(payload.accounts.map((account) => account.ownerName.trim()).filter(Boolean))].sort((left, right) =>
        left.localeCompare(right, "zh-CN"),
      )
    : [];
  const normalizedAccountFilter = accountFilter.trim().toLowerCase();
  const filteredAccounts = payload
    ? payload.accounts.filter((account) => {
        const matchesAccount =
          !normalizedAccountFilter ||
          account.username.toLowerCase().includes(normalizedAccountFilter) ||
          account.latestDisplayName.toLowerCase().includes(normalizedAccountFilter);
        return (
          matchesAccount &&
          (!ownerFilter || account.ownerName === ownerFilter) &&
          (!exceptionFilter || isExceptionAccount(account))
        );
      })
    : [];
  const totalPages = Math.max(1, Math.ceil(filteredAccounts.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageStart = (currentPage - 1) * PAGE_SIZE;
  const visibleAccounts = filteredAccounts.slice(pageStart, pageStart + PAGE_SIZE);

  return (
    <div className="bi-site">
      <header className="bi-topbar">
        <div className="bi-brand">
          <p className="bi-kicker">账号维护中心</p>
          <h1>养号账号管理</h1>
          <p>维护账号用户名、负责人、登录手机、注册日期、权限状态与运营备注。</p>
        </div>

        <div className="bi-toolbar">
          <nav className="bi-tabs" aria-label="页面导航">
            <a className="bi-tab" href="/overview">
              管理总览
            </a>
            <a className="bi-tab" href="/execution">
              团队执行
            </a>
          </nav>
          <div className="bi-actions">
            <button
              className="bi-button bi-button-secondary"
              type="button"
              disabled={loading || refreshing || importing}
              onClick={() => void refreshNewAccounts()}
            >
              {refreshing ? "正在刷新…" : "新账号刷新"}
            </button>
            <a className="bi-button bi-button-primary" href="/overview">
              返回看板
            </a>
          </div>
        </div>
      </header>

      <section className="bi-notice-row">
        <div className="bi-notice">
          <strong>维护说明</strong>
          <span>{payload?.configuration.notice || "等待账号管理数据…"}</span>
        </div>
        {message ? <div className="bi-notice is-growth">{message}</div> : null}
        {error ? <div className="bi-notice is-danger">{error}</div> : null}
      </section>

      {loading ? (
        <div className="bi-state-card">正在加载账号主档…</div>
      ) : payload ? (
        <main className="bi-page">
          <section className="bi-kpis">
            <article className="bi-kpi">
              <span className="bi-kpi-label">账号总数</span>
              <strong className="bi-kpi-value">{formatNumber(payload.summary.totalAccounts)}</strong>
              <span className="bi-kpi-note">当前已纳入独立 BI 的账号主档数</span>
            </article>
            <article className="bi-kpi">
              <span className="bi-kpi-label">今日已同步</span>
              <strong className="bi-kpi-value is-positive">{formatNumber(payload.summary.syncedToday)}</strong>
              <span className="bi-kpi-note">主页读取成功且已生成今日快照</span>
            </article>
            <article className="bi-kpi">
              <span className="bi-kpi-label">待刷新</span>
              <strong className="bi-kpi-value is-warning">{formatNumber(payload.summary.pendingRefresh)}</strong>
              <span className="bi-kpi-note">没有有效今日快照、刷新失败或数据不足</span>
            </article>
            <button
              className={`bi-kpi bi-kpi-button ${exceptionFilter ? "is-selected" : ""}`}
              type="button"
              aria-pressed={exceptionFilter}
              onClick={() => {
                setExceptionFilter((current) => !current);
                setPage(1);
              }}
            >
              <span className="bi-kpi-label">异常账号</span>
              <strong className="bi-kpi-value is-danger">{formatNumber(payload.summary.exceptionAccounts)}</strong>
              <span className="bi-kpi-note">主页未找到，需人工核实</span>
            </button>
          </section>

          <section className="bi-account-layout">
            <article className="bi-panel">
              <div className="bi-panel-title">
                <div>
                  <h2>{form.originalUsername ? "编辑账号" : "新增账号"}</h2>
                  <p>保存后不会覆盖历史快照；修改用户名时会同步更新该账号的快照主键。</p>
                </div>
                {form.originalUsername ? (
                  <button className="bi-inline-link" type="button" onClick={() => setForm(EMPTY_FORM)}>
                    清空表单
                  </button>
                ) : null}
              </div>

              <div className="bi-form-grid">
                <label className="bi-field">
                  <span>账号用户名</span>
                  <input
                    value={form.username}
                    onChange={(event) => setForm({ ...form, username: event.target.value })}
                    placeholder="@username"
                  />
                </label>
                <label className="bi-field">
                  <span>负责人</span>
                  <input
                    value={form.ownerName}
                    onChange={(event) => setForm({ ...form, ownerName: event.target.value })}
                    placeholder="负责人姓名"
                  />
                </label>
                <label className="bi-field">
                  <span>登录手机</span>
                  <input
                    value={form.loginPhone}
                    onChange={(event) => setForm({ ...form, loginPhone: event.target.value })}
                    placeholder="设备/手机标识"
                  />
                </label>
                <label className="bi-field">
                  <span>注册日期</span>
                  <input
                    type="date"
                    value={form.registeredAt}
                    onChange={(event) => setForm({ ...form, registeredAt: event.target.value })}
                  />
                </label>
                <label className="bi-field">
                  <span>橱窗状态</span>
                  <input
                    value={form.storefrontStatus}
                    onChange={(event) => setForm({ ...form, storefrontStatus: event.target.value })}
                    placeholder="已开通 / 待确认"
                  />
                </label>
                <label className="bi-field">
                  <span>挂车状态</span>
                  <input
                    value={form.cartStatus}
                    onChange={(event) => setForm({ ...form, cartStatus: event.target.value })}
                    placeholder="已开通 / 待确认"
                  />
                </label>
                <label className="bi-field bi-field-wide">
                  <span>运营备注</span>
                  <textarea
                    value={form.operationNotes}
                    onChange={(event) => setForm({ ...form, operationNotes: event.target.value })}
                    placeholder="记录账号节奏、风险、素材方向或权限备注"
                    rows={5}
                  />
                </label>
              </div>

              <div className="bi-form-actions">
                <button className="bi-button bi-button-primary" type="button" disabled={isPending || importing || refreshing} onClick={() => void saveAccount()}>
                  保存账号
                </button>
                {form.originalUsername ? (
                  <button
                    className="bi-button bi-button-secondary"
                    type="button"
                    disabled={isPending || importing || refreshing}
                    onClick={() => void deleteAccount(form.originalUsername)}
                  >
                    删除账号
                  </button>
                ) : null}
              </div>
            </article>

            <article className="bi-panel">
              <div className="bi-panel-title">
                <div>
                  <h2>账号主档列表</h2>
                  <p>支持按账号或负责人筛选；每页显示 20 条。Excel 以账号用户名为主键，重复账号更新，新增账号插入。</p>
                </div>
                <button
                  className="bi-inline-link"
                  type="button"
                  onClick={() => startTransition(() => setReloadVersion((value) => value + 1))}
                >
                  重新加载
                </button>
              </div>

              <div className="bi-account-tools">
                <label className="bi-control">
                  <span>账号筛选</span>
                  <input
                    value={accountFilter}
                    onChange={(event) => {
                      setAccountFilter(event.target.value);
                      setPage(1);
                    }}
                    placeholder="用户名或主页昵称"
                  />
                </label>
                <label className="bi-control">
                  <span>负责人筛选</span>
                  <select
                    value={ownerFilter}
                    onChange={(event) => {
                      setOwnerFilter(event.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="">全部负责人</option>
                    {owners.map((owner) => (
                      <option key={owner} value={owner}>
                        {owner}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="bi-account-file-actions" aria-label="Excel 操作">
                  <button className="bi-button bi-button-secondary" type="button" onClick={downloadImportTemplate}>
                    下载模板
                  </button>
                  <label className="bi-button bi-button-secondary bi-file-button">
                    {importing ? "正在导入…" : "导入 Excel"}
                    <input type="file" accept=".xlsx" disabled={importing || refreshing} onChange={(event) => void importAccounts(event)} />
                  </label>
                  <button className="bi-button bi-button-primary" type="button" onClick={exportAccounts}>
                    导出 Excel
                  </button>
                </div>
              </div>

              {exceptionFilter ? (
                <div className="bi-active-filters">
                  <span className="bi-chip">指标联动：异常账号</span>
                  <button
                    className="bi-inline-link"
                    type="button"
                    onClick={() => {
                      setExceptionFilter(false);
                      setPage(1);
                    }}
                  >
                    清除筛选
                  </button>
                </div>
              ) : null}

              <div className="bi-table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>账号</th>
                      <th>负责人</th>
                      <th>登录手机</th>
                      <th>注册日期</th>
                      <th>橱窗</th>
                      <th>挂车</th>
                      <th className="bi-num">最新粉丝</th>
                      <th>最新状态</th>
                      <th>抓取时间</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleAccounts.length ? (
                      visibleAccounts.map((account) => (
                        <tr key={account.username} onClick={() => setForm(toFormState(account))}>
                          <td>{account.username}</td>
                          <td>{account.ownerName}</td>
                          <td>{account.loginPhone || "—"}</td>
                          <td>{account.registeredAt || "—"}</td>
                          <td>{account.storefrontStatus || "未填"}</td>
                          <td>{account.cartStatus || "未填"}</td>
                          <td className="bi-num">{formatNumber(account.latestFollowers)}</td>
                          <td>
                            <span className={`bi-status ${statusClassName(account.latestQueryStatus)}`}>
                              {account.latestQueryStatus}
                            </span>
                          </td>
                          <td>{formatDateTime(account.latestCapturedAt)}</td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td className="bi-empty-cell" colSpan={9}>
                          没有符合当前筛选条件的账号。
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="bi-pagination" aria-label="账号主档分页">
                <span>
                  {filteredAccounts.length
                    ? `显示 ${pageStart + 1}-${Math.min(pageStart + PAGE_SIZE, filteredAccounts.length)} / ${filteredAccounts.length} 条`
                    : "0 条"}
                </span>
                <div>
                  <button className="bi-button bi-button-secondary" type="button" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>
                    上一页
                  </button>
                  <strong>
                    第 {currentPage} / {totalPages} 页
                  </strong>
                  <button
                    className="bi-button bi-button-secondary"
                    type="button"
                    disabled={currentPage >= totalPages}
                    onClick={() => setPage(currentPage + 1)}
                  >
                    下一页
                  </button>
                </div>
              </div>
            </article>
          </section>
        </main>
      ) : (
        <div className="bi-state-card is-danger">暂时无法显示账号主档。</div>
      )}
    </div>
  );
}
