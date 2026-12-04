export type AccountQueryStatus = "成功" | "数据不足" | "账号未找到" | "刷新失败" | "未刷新";

export type AccountStageBand =
  | "0-99"
  | "100-299"
  | "300-499"
  | "500-999"
  | "1000+"
  | "未找到"
  | null;

export type AccountStageLabel = "待核实" | "正常养号" | "冲刺" | "待确认挂车" | "成功";

export type DashboardAccountRow = {
  username: string;
  ownerName: string;
  loginPhone: string;
  registeredAt: string;
  storefrontStatus: string;
  cartStatus: string;
  operationNotes: string;
  queryStatus: AccountQueryStatus;
  currentFollowers: number | null;
  previousFollowers: number | null;
  todayGrowth: number | null;
  todayPublishedVideoCount: number | null;
  todayPublishedVideoValidation: string;
  sevenDayGrowth: number | null;
  currentStage: AccountStageLabel;
  stageBand: AccountStageBand;
  displayName: string;
  likeCount: number | null;
  followingCount: number | null;
  dataSource: string;
  profileUrl: string;
  fastMossValidation: string;
  capturedAt: string | null;
  refreshError: string;
  snapshotDate: string | null;
  previousSnapshotDate: string | null;
  sevenDaySnapshotDate: string | null;
  zeroFan: boolean;
  notFound: boolean;
  thousandPending: boolean;
  success: boolean;
};

export type DashboardPayload = {
  generatedAt: string | null;
  selectedSnapshotDate: string;
  availableSnapshotDates: string[];
  rows: DashboardAccountRow[];
  configuration: {
    configured: boolean;
    missingConfig: string[];
    refreshWindowHours: number;
    notice: string;
  };
};

export type RefreshPayload =
  | {
      state: "ready";
      snapshotDate: string;
      progress: {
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
      message: string;
    }
  | {
      state: "error";
      message: string;
    };

export type AccountAdminRow = {
  username: string;
  ownerName: string;
  loginPhone: string;
  registeredAt: string;
  storefrontStatus: string;
  cartStatus: string;
  operationNotes: string;
  latestSnapshotDate: string | null;
  latestFollowers: number | null;
  latestQueryStatus: AccountQueryStatus;
  latestCapturedAt: string | null;
  latestProfileUrl: string;
  latestDisplayName: string;
};

export type AccountsPayload = {
  accounts: AccountAdminRow[];
  summary: {
    totalAccounts: number;
    syncedToday: number;
    pendingRefresh: number;
    exceptionAccounts: number;
    notFound: number;
  };
  configuration: {
    configured: boolean;
    missingConfig: string[];
    notice: string;
  };
};

export type AccountImportResult = {
  payload: AccountsPayload;
  summary: {
    received: number;
    imported: number;
    added: number;
    updated: number;
    skipped: number;
    invalidRows: Array<{
      row: number;
      reason: string;
    }>;
  };
};
