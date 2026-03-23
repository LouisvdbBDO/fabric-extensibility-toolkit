/**
 * reportRefresh.ts
 * ----------------
 * Utility for triggering a Fabric dataset refresh once all ITGC analyses
 * finish successfully.
 */

import { Result } from "../types/result";

/**
 * Trigger dataset refresh via Fabric REST API.
 */
export async function triggerDatasetRefresh(
  workspaceId: string,
  datasetId: string,
  accessToken: string
): Promise<Result<void>> {
  if (!workspaceId || !datasetId) {
    return {
      ok: false,
      error: new Error("workspaceId or datasetId is missing for refresh."),
    };
  }

  const url = `https://api.fabric.microsoft.com/v1/workspaces/${workspaceId}/datasets/${datasetId}/refreshes`;

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ notifyOption: "NoNotification" }),
    });

    if (!response.ok) {
      const body = await response.text();
      return {
        ok: false,
        error: new Error(`Dataset refresh failed ${response.status}: ${body}`),
      };
    }

    return { ok: true, data: undefined };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error : new Error(String(error)),
    };
  }
}
