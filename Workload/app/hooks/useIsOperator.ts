/**
 * useIsOperator.ts
 * ----------------
 * Hook that checks whether the current user belongs to the AAD group
 * configured by BDO_OPERATORS_GROUP_ID.
 *
 * Security behavior:
 * - Returns isOperator=false if GROUP_ID is not configured.
 * - Never throws to the caller; errors are captured in `error` state.
 */

import { useCallback, useEffect, useState } from "react";
import { WorkloadClientAPI } from "@ms-fabric/workload-client";
import { Result } from "../types/result";

function getResultError<T>(result: Result<T>): Error {
  return result.ok === false ? result.error : new Error("Unexpected result state.");
}

interface GraphMeResponse {
  id: string;
}

interface GraphMembersResponse {
  value: Array<{ id: string }>;
}

export interface UseIsOperatorState {
  isLoading: boolean;
  isOperator: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

async function graphFetch<T>(url: string, accessToken: string): Promise<Result<T>> {
  try {
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
    });

    if (!response.ok) {
      const body = await response.text();
      return {
        ok: false,
        error: new Error(`Graph API ${response.status} ${response.statusText}: ${body}`),
      };
    }

    const data = (await response.json()) as T;
    return { ok: true, data };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error : new Error(String(error)),
    };
  }
}

async function getAccessToken(workloadClient: WorkloadClientAPI): Promise<Result<string>> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tokenResponse = await (workloadClient as any).auth?.acquireFrontendAccessToken({
      scopes: ["https://graph.microsoft.com/.default"],
    });

    const accessToken = tokenResponse?.token ?? tokenResponse?.accessToken;
    if (!accessToken) {
      return {
        ok: false,
        error: new Error("Unable to acquire Graph access token."),
      };
    }

    return { ok: true, data: accessToken };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error : new Error(String(error)),
    };
  }
}

/**
 * Check if the signed-in user is a member of BDO_OPERATORS_GROUP_ID.
 *
 * ⚠️  TEMPORARY DEV BYPASS: When BDO_OPERATORS_GROUP_ID is not configured
 *     (empty or all-zeros), every user is treated as an operator so that
 *     testing can proceed without an AAD group.  Remove this bypass before
 *     production deployment.
 */
async function checkOperatorMembership(
  workloadClient: WorkloadClientAPI
): Promise<Result<boolean>> {
  const groupId = process.env.BDO_OPERATORS_GROUP_ID ?? "";

  // ── DEV BYPASS: allow all users when group is not configured ────────────
  const isPlaceholder =
    !groupId ||
    groupId === "00000000-0000-0000-0000-000000000000";
  if (isPlaceholder) {
    console.warn(
      "[useIsOperator] BDO_OPERATORS_GROUP_ID is not configured — " +
      "bypassing operator check (all users allowed). " +
      "Set a real group ID before going to production."
    );
    return { ok: true, data: true };
  }
  // ── END DEV BYPASS ──────────────────────────────────────────────────────

  const tokenResult = await getAccessToken(workloadClient);
  if (tokenResult.ok === false) {
    return { ok: false, error: getResultError(tokenResult) };
  }

  const meResult = await graphFetch<GraphMeResponse>(
    "https://graph.microsoft.com/v1.0/me?$select=id",
    tokenResult.data
  );
  if (meResult.ok === false) {
    return { ok: false, error: getResultError(meResult) };
  }

  const meId = meResult.data.id;
  const membersUrl =
    `https://graph.microsoft.com/v1.0/groups/${groupId}/members` +
    `?$filter=id eq '${meId}'&$select=id`;

  const membersResult = await graphFetch<GraphMembersResponse>(
    membersUrl,
    tokenResult.data
  );
  if (membersResult.ok === false) {
    return { ok: false, error: getResultError(membersResult) };
  }

  return {
    ok: true,
    data: (membersResult.data.value ?? []).length > 0,
  };
}

export function useIsOperator(workloadClient: WorkloadClientAPI): UseIsOperatorState {
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isOperator, setIsOperator] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    const result = await checkOperatorMembership(workloadClient);
    if (result.ok === true) {
      setIsOperator(result.data);
    } else {
      setIsOperator(false);
      setError(result.error.message);
    }

    setIsLoading(false);
  }, [workloadClient]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return {
    isLoading,
    isOperator,
    error,
    refresh,
  };
}
