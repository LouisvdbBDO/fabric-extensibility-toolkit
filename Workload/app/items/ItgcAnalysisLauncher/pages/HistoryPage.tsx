import React, { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Badge,
  Button,
  DataGrid,
  DataGridBody,
  DataGridCell,
  DataGridHeader,
  DataGridHeaderCell,
  DataGridRow,
  Dropdown,
  Input,
  Option,
  Spinner,
  Text,
  TableColumnDefinition,
  createTableColumn,
  makeStyles,
  tokens,
} from "@fluentui/react-components";
import { ArrowClockwise20Regular, Search20Regular } from "@fluentui/react-icons";
import { WorkloadClientAPI } from "@ms-fabric/workload-client";
import { getJobLogRows, JobLogRow } from "../clients/fabricJobApi";

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const useStyles = makeStyles({
  root: {
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacingVerticalL,
    padding: tokens.spacingHorizontalXL,
  },
  toolbar: {
    display: "flex",
    gap: tokens.spacingHorizontalM,
    alignItems: "center",
    flexWrap: "wrap",
  },
  pillPending: { backgroundColor: tokens.colorPaletteBlueBorderActive, color: tokens.colorNeutralForegroundOnBrand },
  pillRunning: { backgroundColor: tokens.colorPaletteYellowBorderActive, color: "#000" },
  pillSuccess: { backgroundColor: tokens.colorPaletteGreenBorderActive, color: "#fff" },
  pillError:   { backgroundColor: tokens.colorPaletteRedBorderActive,   color: "#fff" },
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Aggregated row representing one job run (one row per jobId). */
type JobSummaryRow = {
  jobId: string;
  clientName: string;
  analyses: string;
  /** Worst-case status across all log rows for this job. */
  status: JobLogRow["status"];
  /** Most recent updatedAt timestamp. */
  lastUpdated: string;
};

const STATUS_PRIORITY: Record<JobLogRow["status"], number> = {
  error: 4,
  running: 3,
  pending: 2,
  success: 1,
};

/** Fold an array of log rows for one job into a single summary. */
function aggregateJob(rows: JobLogRow[]): JobSummaryRow {
  let worstStatus: JobLogRow["status"] = "success";
  let worstPriority = 0;
  let latestUpdated = rows[0].updatedAt;
  const analysesSet = new Set<string>();

  for (const row of rows) {
    analysesSet.add(row.analysis);
    const p = STATUS_PRIORITY[row.status];
    if (p > worstPriority) {
      worstPriority = p;
      worstStatus = row.status;
    }
    if (row.updatedAt > latestUpdated) {
      latestUpdated = row.updatedAt;
    }
  }

  return {
    jobId: rows[0].jobId,
    clientName: rows[0].clientName,
    analyses: [...analysesSet].join(", "),
    status: worstStatus,
    lastUpdated: latestUpdated,
  };
}

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

export interface HistoryPageProps {
  workloadClient: WorkloadClientAPI;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function HistoryPage({ workloadClient }: HistoryPageProps) {
  const { t } = useTranslation();
  const styles = useStyles();

  const [rows, setRows] = useState<JobSummaryRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [textFilter, setTextFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");

  // ── Fetch ────────────────────────────────────────────────────────────────

  const fetchHistory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const tokenResponse = await (workloadClient as any).auth?.acquireFrontendAccessToken({
        scopes: ["https://graph.microsoft.com/.default"],
      });
      const token: string = tokenResponse?.token ?? tokenResponse?.accessToken ?? "";

      const wsId = process.env.FABRIC_WORKSPACE_ID ?? "";
      const logRows = await getJobLogRows(wsId, undefined, token);

      // Group by jobId.
      const byJob = new Map<string, JobLogRow[]>();
      for (const row of logRows) {
        if (!byJob.has(row.jobId)) byJob.set(row.jobId, []);
        byJob.get(row.jobId)!.push(row);
      }

      setRows([...byJob.values()].map(aggregateJob));
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  }, [workloadClient]);

  useEffect(() => { fetchHistory(); }, [fetchHistory]);

  // ── Filtered rows ────────────────────────────────────────────────────────

  const filteredRows = rows.filter((r) => {
    const matchesText =
      textFilter === "" ||
      r.clientName.toLowerCase().includes(textFilter.toLowerCase()) ||
      r.jobId.toLowerCase().includes(textFilter.toLowerCase());
    const matchesStatus = statusFilter === "all" || r.status === statusFilter;
    return matchesText && matchesStatus;
  });

  // ── Column definitions ───────────────────────────────────────────────────

  const columns: TableColumnDefinition<JobSummaryRow>[] = [
    createTableColumn<JobSummaryRow>({
      columnId: "jobId",
      renderHeaderCell: () =>
        t("HistoryPage_Col_JobId", "Job ID"),
      renderCell: (item) => (
        <DataGridCell style={{ fontFamily: "monospace", fontSize: "0.8em" }}>
          {item.jobId.slice(0, 8)}…
        </DataGridCell>
      ),
    }),
    createTableColumn<JobSummaryRow>({
      columnId: "clientName",
      renderHeaderCell: () => t("HistoryPage_Col_Client", "Client"),
      renderCell: (item) => <DataGridCell>{item.clientName}</DataGridCell>,
    }),
    createTableColumn<JobSummaryRow>({
      columnId: "analyses",
      renderHeaderCell: () => t("HistoryPage_Col_Analyses", "Analyses"),
      renderCell: (item) => <DataGridCell>{item.analyses}</DataGridCell>,
    }),
    createTableColumn<JobSummaryRow>({
      columnId: "status",
      renderHeaderCell: () => t("HistoryPage_Col_Status", "Status"),
      renderCell: (item) => (
        <DataGridCell>
          <StatusPill status={item.status} styles={styles} />
        </DataGridCell>
      ),
    }),
    createTableColumn<JobSummaryRow>({
      columnId: "lastUpdated",
      renderHeaderCell: () => t("HistoryPage_Col_LastUpdated", "Last updated"),
      renderCell: (item) => (
        <DataGridCell>
          {new Date(item.lastUpdated).toLocaleString()}
        </DataGridCell>
      ),
    }),
  ];

  // ── Render ───────────────────────────────────────────────────────────────

  return (
    <div className={styles.root} role="main" aria-label={t("HistoryPage_AriaLabel", "ITGC Run History")}>
      <Text size={500} weight="semibold">
        {t("HistoryPage_Title", "Run History")}
      </Text>

      {/* Filter toolbar */}
      <div className={styles.toolbar}>
        <Input
          contentBefore={<Search20Regular />}
          placeholder={t("HistoryPage_Filter_Placeholder", "Search client or job ID…")}
          value={textFilter}
          onChange={(_, d) => setTextFilter(d.value)}
          aria-label={t("HistoryPage_Filter_AriaLabel", "Filter rows by client name or job ID")}
          style={{ minWidth: "240px" }}
        />

        <Dropdown
          value={statusFilter}
          onOptionSelect={(_, d) => setStatusFilter(d.optionValue ?? "all")}
          aria-label={t("HistoryPage_StatusFilter_AriaLabel", "Filter by status")}
        >
          <Option value="all">{t("HistoryPage_Status_All", "All statuses")}</Option>
          <Option value="pending">{t("HistoryPage_Status_Pending", "Pending")}</Option>
          <Option value="running">{t("HistoryPage_Status_Running", "Running")}</Option>
          <Option value="success">{t("HistoryPage_Status_Success", "Success")}</Option>
          <Option value="error">{t("HistoryPage_Status_Error", "Error")}</Option>
        </Dropdown>

        <Button
          icon={<ArrowClockwise20Regular />}
          appearance="subtle"
          onClick={fetchHistory}
          disabled={loading}
          aria-label={t("HistoryPage_Refresh_AriaLabel", "Refresh history")}
        >
          {t("HistoryPage_Refresh_Label", "Refresh")}
        </Button>

        {loading && <Spinner size="tiny" />}
      </div>

      {error && (
        <Text style={{ color: tokens.colorPaletteRedForeground1 }}>{error}</Text>
      )}

      {/* DataGrid */}
      <DataGrid
        items={filteredRows}
        columns={columns}
        sortable
        getRowId={(item) => item.jobId}
        aria-label={t("HistoryPage_Grid_AriaLabel", "ITGC run history table")}
      >
        <DataGridHeader>
          <DataGridRow>
            {({ renderHeaderCell }) => (
              <DataGridHeaderCell>{renderHeaderCell()}</DataGridHeaderCell>
            )}
          </DataGridRow>
        </DataGridHeader>
        <DataGridBody<JobSummaryRow>>
          {({ item, rowId }) => (
            <DataGridRow<JobSummaryRow> key={rowId}>
              {({ renderCell }) => (
                <DataGridCell>{renderCell(item)}</DataGridCell>
              )}
            </DataGridRow>
          )}
        </DataGridBody>
      </DataGrid>

      {!loading && filteredRows.length === 0 && (
        <Text>{t("HistoryPage_NoRows", "No runs found matching the current filters.")}</Text>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// StatusPill sub-component
// ---------------------------------------------------------------------------

interface StatusPillProps {
  status: JobLogRow["status"];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  styles: Record<string, any>;
}

const STATUS_LABELS: Record<JobLogRow["status"], string> = {
  pending: "Pending",
  running: "Running",
  success: "Success",
  error: "Error",
};

function StatusPill({ status, styles }: StatusPillProps) {
  const pillClass = {
    pending: styles.pillPending,
    running: styles.pillRunning,
    success: styles.pillSuccess,
    error: styles.pillError,
  }[status];

  return (
    <Badge
      className={pillClass}
      shape="rounded"
      role="status"
      aria-label={`Status: ${STATUS_LABELS[status]}`}
    >
      {STATUS_LABELS[status]}
    </Badge>
  );
}
