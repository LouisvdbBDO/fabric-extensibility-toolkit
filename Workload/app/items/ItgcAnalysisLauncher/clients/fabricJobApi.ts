/**
 * fabricJobApi.ts
 * ---------------
 * REST wrapper that submits and monitors Fabric Notebook Job runs.
 *
 * The Fabric REST API for notebook jobs is used to:
 *   1. Submit a new job  (POST /workspaces/{wsId}/notebooks/{nbId}/jobs/instances)
 *   2. Poll job status   (GET  /workspaces/{wsId}/notebooks/{nbId}/jobs/instances/{jobId})
 *
 * Configuration
 * -------------
 * FABRIC_WORKSPACE_ID (env)  – target Fabric workspace GUID.
 * ITGC_ORCHESTRATOR_NOTEBOOK_ID (env) – notebook item ID for the orchestrator.
 * TEAMS_WEBHOOK_URL (env, optional) – Teams incoming webhook for notifications.
 * DATASET_ID (env, optional)  – Fabric dataset to refresh on success.
 *
 * The caller must supply a valid AAD Bearer token obtained through the Fabric
 * workload client SDK (user-delegated flow).  Only members of the AAD group
 * "BDO-ITGC-Operators" should be allowed to POST new runs (enforced by the
 * frontend operator check in useIsOperator).
 */

import { sendAdaptiveCard } from "../../../utils/teamsNotify";
import { triggerDatasetRefresh } from "../../../utils/reportRefresh";
import { Result } from "../../../types/result";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Parameters used to build a notebook job submission request. */
export interface ItgcJobParams {
  /** Fabric workspace GUID — read from process.env.FABRIC_WORKSPACE_ID. */
  workspaceId: string;
  /** Notebook item id of the orchestrator notebook in Fabric. */
  orchestratorNotebookId: string;
  /** SharePoint folder URL from the item definition. */
  clientFolderUrl: string;
  /** Array of analysis keys (e.g. ["SA-Role","SOD-User"]). */
  analyses: string[];
}

/** Shape of the Fabric Notebook Job status response (simplified). */
export interface FabricJobStatus {
  jobId: string;
  /** "NotStarted" | "Running" | "Completed" | "Failed" | "Cancelled" */
  status: "NotStarted" | "Running" | "Completed" | "Failed" | "Cancelled";
  /** ISO-8601 start timestamp. */
  startTimeUtc?: string;
  /** ISO-8601 end timestamp (undefined while running). */
  endTimeUtc?: string;
  /** Human-readable failure reason (only present on "Failed"). */
  failureReason?: string;
}

/** A single row from the itgc_job_log Delta table. */
export interface JobLogRow {
  jobId: string;
  clientName: string;
  analysis: string;
  status: "pending" | "running" | "success" | "error";
  message: string;
  /** ISO-8601 timestamp. */
  updatedAt: string;
}

export interface RunItgcJobResult {
  jobId: string;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Fabric REST API base URL. */
const FABRIC_API_BASE = "https://api.fabric.microsoft.com/v1";

/** Poll interval in milliseconds for the log viewer. */
export const LOG_POLL_INTERVAL_MS = 5_000;
const JOB_STATUS_POLL_INTERVAL_MS = 10_000;

// ---------------------------------------------------------------------------
// Internal helper
// ---------------------------------------------------------------------------

async function fabricFetch<T>(
  url: string,
  accessToken: string,
  options?: RequestInit
): Promise<T> {
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      ...(options?.headers ?? {}),
    },
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `Fabric API ${response.status} ${response.statusText}: ${body}`
    );
  }

  // 202 Accepted responses may have an empty body.
  const text = await response.text();
  return text ? (JSON.parse(text) as T) : ({} as T);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Build the JSON payload expected by the Fabric Notebook Job API.
 * Extracted as a pure function so it can be unit-tested independently.
 */
export function buildJobPayload(params: ItgcJobParams): Record<string, unknown> {
  return {
    executionData: {
      parameters: {
        client_folder_url: { value: params.clientFolderUrl, type: "string" },
        analyses: {
          value: JSON.stringify(params.analyses),
          type: "string",
        },
      },
    },
  };
}

/**
 * Submit the ITGC orchestrator notebook as a Fabric job.
 * Returns the new job id on success.
 *
 * @param params       - Job parameters (workspace, notebook, client, analyses).
 * @param accessToken  - AAD Bearer token (must belong to BDO-ITGC-Operators).
 */
export async function runItgcJob(
  params: ItgcJobParams,
  accessToken: string
): Promise<Result<RunItgcJobResult>> {
  const url = `${FABRIC_API_BASE}/workspaces/${params.workspaceId}/notebooks/${params.orchestratorNotebookId}/jobs/instances`;
  const payload = buildJobPayload(params);

  const teamsWebhookUrl = process.env.TEAMS_WEBHOOK_URL ?? "";
  const datasetId = process.env.DATASET_ID ?? "";

  // Notify start (non-blocking failure behavior: do not fail job submission).
  await sendAdaptiveCard(teamsWebhookUrl, {
    title: "ITGC Analysis Launcher",
    status: "start",
    summary: "ITGC processing run submitted.",
    facts: [
      { name: "Workspace", value: params.workspaceId },
      { name: "Client Folder", value: params.clientFolderUrl },
      { name: "Analyses", value: params.analyses.join(", ") },
    ],
  });

  try {
    const response = await fabricFetch<{ id?: string }>(url, accessToken, {
      method: "POST",
      body: JSON.stringify(payload),
    });

    const jobId = response?.id;
    if (!jobId) {
      return {
        ok: false,
        error: new Error(
          "Fabric returned a success response but the job id was missing."
        ),
      };
    }

    // Fire-and-forget lifecycle monitoring:
    // - wait for completion
    // - on success, trigger report refresh
    // - notify Teams on finish (success/failure)
    void monitorRunLifecycle(
      params.workspaceId,
      params.orchestratorNotebookId,
      datasetId,
      jobId,
      accessToken,
      teamsWebhookUrl
    );

    return {
      ok: true,
      data: { jobId },
    };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error
          : new Error(`Failed to submit ITGC job: ${String(error)}`),
    };
  }
}

async function monitorRunLifecycle(
  workspaceId: string,
  notebookId: string,
  datasetId: string,
  jobId: string,
  accessToken: string,
  teamsWebhookUrl: string
): Promise<void> {
  try {
    const status = await waitForJobCompletion(
      workspaceId,
      notebookId,
      jobId,
      accessToken
    );

    if (status.status === "Completed" && datasetId) {
      await triggerDatasetRefresh(workspaceId, datasetId, accessToken);
    }

    await sendAdaptiveCard(teamsWebhookUrl, {
      title: "ITGC Analysis Launcher",
      status: "finish",
      summary:
        status.status === "Completed"
          ? "ITGC processing completed successfully."
          : `ITGC processing finished with status: ${status.status}`,
      facts: [
        { name: "Job ID", value: jobId },
        { name: "Status", value: status.status },
      ],
    });
  } catch (error) {
    await sendAdaptiveCard(teamsWebhookUrl, {
      title: "ITGC Analysis Launcher",
      status: "finish",
      summary: "ITGC processing failed during monitoring.",
      facts: [
        { name: "Job ID", value: jobId },
        { name: "Error", value: String(error) },
      ],
    });
  }
}

async function waitForJobCompletion(
  workspaceId: string,
  notebookId: string,
  jobId: string,
  accessToken: string,
  maxPolls = 720
): Promise<FabricJobStatus> {
  for (let index = 0; index < maxPolls; index += 1) {
    const status = await getJobStatus(workspaceId, notebookId, jobId, accessToken);

    if (
      status.status === "Completed" ||
      status.status === "Failed" ||
      status.status === "Cancelled"
    ) {
      return status;
    }

    await new Promise((resolve) => {
      setTimeout(resolve, JOB_STATUS_POLL_INTERVAL_MS);
    });
  }

  throw new Error(`Job ${jobId} did not finish within polling window.`);
}

/**
 * Poll the status of a running notebook job.
 *
 * @param workspaceId        - Fabric workspace GUID.
 * @param notebookId         - Orchestrator notebook item id.
 * @param jobId              - Job id returned by runItgcJob.
 * @param accessToken        - AAD Bearer token.
 */
export async function getJobStatus(
  workspaceId: string,
  notebookId: string,
  jobId: string,
  accessToken: string
): Promise<FabricJobStatus> {
  const url = `${FABRIC_API_BASE}/workspaces/${workspaceId}/notebooks/${notebookId}/jobs/instances/${jobId}`;
  const raw = await fabricFetch<FabricJobStatus>(url, accessToken);

  return raw;
}

/**
 * Fetch job log rows from the itgc_job_log Delta table.
 *
 * ⚠️  KNOWN LIMITATION (v0.1)
 * ---------------------------
 * There is no workload backend yet that can query the Delta table.
 * The URL below (`/itgc/job-logs`) is a placeholder that will return 404.
 *
 * For testing: the Run page live-log panel will show "Waiting for log entries…"
 * instead of real-time rows.  Job submission and status polling still work.
 *
 * TODO: Implement a workload backend endpoint (or Fabric Lakehouse SQL
 *       Analytics endpoint) that reads `{LAKEHOUSE_PATH}/Tables/itgc_job_log`
 *       and returns rows matching the given jobId.
 *
 * @param workspaceId  - Fabric workspace GUID.
 * @param jobId        - Filter rows to a specific run (undefined = all rows).
 * @param accessToken  - AAD Bearer token.
 */
export async function getJobLogRows(
  workspaceId: string,
  jobId: string | undefined,
  accessToken: string
): Promise<JobLogRow[]> {
  // Placeholder URL — will 404 until a real backend endpoint is built.
  const base = `${FABRIC_API_BASE}/workspaces/${workspaceId}/itgc/job-logs`;
  const url = jobId ? `${base}?jobId=${jobId}` : base;

  try {
    return await fabricFetch<JobLogRow[]>(url, accessToken);
  } catch {
    // Gracefully return empty until the backend endpoint is implemented.
    return [];
  }
}
