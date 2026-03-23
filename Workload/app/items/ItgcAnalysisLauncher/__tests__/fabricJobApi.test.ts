/**
 * fabricJobApi.test.ts
 * --------------------
 * Unit tests for the Fabric Job API wrapper (fabricJobApi.ts).
 *
 * Covers:
 *  - buildJobPayload: pure function that builds the JSON payload.
 *  - runItgcJob: mocked fetch, happy path + error path.
 *  - getJobStatus: mocked fetch, status mapping.
 */

/// <reference types="jest" />

import { buildJobPayload, runItgcJob, getJobStatus, ItgcJobParams } from "../clients/fabricJobApi";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const BASE_PARAMS: ItgcJobParams = {
  workspaceId: "ws-00000000-0000-0000-0000-000000000001",
  orchestratorNotebookId: "nb-00000000-0000-0000-0000-000000000002",
  clientFolderUrl: "https://bdo.sharepoint.com/sites/ITGC/Docs/AcmeCorp",
  analyses: ["SA-Role", "SOD-User"],
};

// ---------------------------------------------------------------------------
// buildJobPayload
// ---------------------------------------------------------------------------

describe("buildJobPayload", () => {
  test("includes client_folder_url parameter", () => {
    const payload = buildJobPayload(BASE_PARAMS);
    const params = (payload.executionData as { parameters: Record<string, unknown> }).parameters;

    expect(params).toHaveProperty("client_folder_url");
    expect((params.client_folder_url as { value: string }).value).toBe(
      BASE_PARAMS.clientFolderUrl
    );
  });

  test("serialises analyses array as JSON string", () => {
    const payload = buildJobPayload(BASE_PARAMS);
    const params = (payload.executionData as { parameters: Record<string, unknown> }).parameters;
    const analysesParam = params.analyses as { value: string; type: string };

    expect(analysesParam.type).toBe("string");
    const parsed = JSON.parse(analysesParam.value);
    expect(parsed).toEqual(BASE_PARAMS.analyses);
  });

  test("returns a plain object (no class instances)", () => {
    const payload = buildJobPayload(BASE_PARAMS);
    expect(typeof payload).toBe("object");
    expect(payload.constructor).toBe(Object);
  });
});

// ---------------------------------------------------------------------------
// runItgcJob
// ---------------------------------------------------------------------------

describe("runItgcJob", () => {
  const originalFetch = global.fetch;
  const originalTeamsWebhook = process.env.TEAMS_WEBHOOK_URL;
  const originalDatasetId = process.env.DATASET_ID;

  beforeEach(() => {
    process.env.TEAMS_WEBHOOK_URL = "";
    process.env.DATASET_ID = "";
  });

  afterEach(() => {
    global.fetch = originalFetch;
    process.env.TEAMS_WEBHOOK_URL = originalTeamsWebhook;
    process.env.DATASET_ID = originalDatasetId;
  });

  test("returns the job id on a successful 200 response", async () => {
    const mockJobId = "job-abc123";
    global.fetch = jest
      .fn()
      // submit call
      .mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify({ id: mockJobId }),
      })
      // lifecycle poll call
      .mockResolvedValueOnce({
        ok: true,
        text: async () =>
          JSON.stringify({
            jobId: mockJobId,
            status: "Completed",
          }),
      });

    const result = await runItgcJob(BASE_PARAMS, "bearer-token");

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.jobId).toBe(mockJobId);
    }

    // Verify the URL contains the workspace and notebook ids.
    const [url] = (global.fetch as jest.Mock).mock.calls[0] as [string, unknown];
    expect(url).toContain(BASE_PARAMS.workspaceId);
    expect(url).toContain(BASE_PARAMS.orchestratorNotebookId);
  });

  test("returns a failed result when the API returns a non-ok response", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 403,
      statusText: "Forbidden",
      text: async () => "Access denied",
    });

    const result = await runItgcJob(BASE_PARAMS, "bearer-token");

    expect(result.ok).toBe(false);
    if (result.ok === false) {
      expect(result.error.message).toMatch(/403/);
    }
  });

  test("returns failed result when response body is missing the job id", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      text: async () => JSON.stringify({}), // no 'id' field
    });

    const result = await runItgcJob(BASE_PARAMS, "bearer-token");

    expect(result.ok).toBe(false);
    if (result.ok === false) {
      expect(result.error.message).toMatch(/job id was missing/);
    }
  });

  test("sends Authorization header with the provided token", async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify({ id: "job-xyz" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify({ jobId: "job-xyz", status: "Completed" }),
      });

    await runItgcJob(BASE_PARAMS, "my-secret-token");

    const [, options] = (global.fetch as jest.Mock).mock.calls[0] as [string, RequestInit];
    const headers = options.headers as Record<string, string>;
    expect(headers["Authorization"]).toBe("Bearer my-secret-token");
  });
});

// ---------------------------------------------------------------------------
// getJobStatus
// ---------------------------------------------------------------------------

describe("getJobStatus", () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  test("returns the status object from the API", async () => {
    const mockStatus = {
      jobId: "job-abc123",
      status: "Completed",
      startTimeUtc: "2026-03-11T10:00:00Z",
      endTimeUtc: "2026-03-11T10:05:00Z",
    };

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      text: async () => JSON.stringify(mockStatus),
    });

    const result = await getJobStatus(
      BASE_PARAMS.workspaceId,
      BASE_PARAMS.orchestratorNotebookId,
      "job-abc123",
      "token"
    );

    expect(result.status).toBe("Completed");
    expect(result.jobId).toBe("job-abc123");
  });

  test("throws on a 404 response", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 404,
      statusText: "Not Found",
      text: async () => "Job not found",
    });

    await expect(
      getJobStatus(
        BASE_PARAMS.workspaceId,
        BASE_PARAMS.orchestratorNotebookId,
        "nonexistent-job",
        "token"
      )
    ).rejects.toThrow(/404/);
  });
});
