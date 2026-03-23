import React, { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Dropdown,
  Label,
  MessageBar,
  MessageBarBody,
  Option,
  Spinner,
  Text,
  makeStyles,
  tokens,
} from "@fluentui/react-components";
import { Play20Filled, Warning20Filled } from "@fluentui/react-icons";
import { WorkloadClientAPI } from "@ms-fabric/workload-client";

import { ItgcAnalysisLauncherDefinition, DEFAULT_ANALYSES } from "../ItgcAnalysisLauncherDefinition";
import {
  DriveFolder,
  DriveFile,
  getSharePointFolders,
  getFilesInFolder,
  getOversizedFiles,
  validateClientFiles,
  ValidationResult,
} from "../clients/spClient";
import {
  runItgcJob,
  getJobLogRows,
  JobLogRow,
  LOG_POLL_INTERVAL_MS,
} from "../clients/fabricJobApi";

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const useStyles = makeStyles({
  root: {
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacingVerticalL,
    padding: tokens.spacingHorizontalXL,
    maxWidth: "800px",
  },
  sectionTitle: {
    fontWeight: tokens.fontWeightSemibold,
    fontSize: tokens.fontSizeBase400,
  },
  checkboxGroup: {
    display: "flex",
    flexDirection: "column",
    gap: tokens.spacingVerticalS,
  },
  checkboxRow: {
    display: "flex",
    alignItems: "center",
    gap: tokens.spacingHorizontalS,
  },
  validationBox: {
    padding: tokens.spacingVerticalS,
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground2,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  logViewer: {
    fontFamily: tokens.fontFamilyMonospace,
    fontSize: tokens.fontSizeBase200,
    backgroundColor: tokens.colorNeutralBackground4,
    borderRadius: tokens.borderRadiusMedium,
    padding: tokens.spacingVerticalS,
    height: "250px",
    overflowY: "auto",
    whiteSpace: "pre-wrap",
  },
  actionRow: {
    display: "flex",
    gap: tokens.spacingHorizontalM,
    alignItems: "center",
  },
});

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

export interface RunPageProps {
  workloadClient: WorkloadClientAPI;
  definition: ItgcAnalysisLauncherDefinition;
  /** Callback so the editor can persist definition changes. */
  onDefinitionChange: (updated: ItgcAnalysisLauncherDefinition) => void;
  isOperator: boolean;
  isOperatorLoading: boolean;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function RunPage({
  workloadClient,
  definition,
  onDefinitionChange,
  isOperator,
  isOperatorLoading,
}: RunPageProps) {
  const { t } = useTranslation();
  const styles = useStyles();

  const formatError = useCallback((err: unknown): string => {
    if (err instanceof Error) {
      return err.message;
    }
    if (typeof err === "string") {
      return err;
    }
    if (err && typeof err === "object") {
      const maybeCode = (err as { error?: unknown }).error;
      if (typeof maybeCode === "number") {
        const authCodeMap: Record<number, string> = {
          0: "Authentication is not supported in this environment.",
          1: "Token request requires user interaction and was not completed.",
          2: "Authentication configuration is invalid (frontend app/redirect/audience).",
          3: "Unknown authentication failure from Fabric host. Verify frontend app registration and Graph permissions.",
          4: "Invalid Graph scopes requested for token acquisition.",
        };
        return authCodeMap[maybeCode] ?? `Authentication failed with code ${maybeCode}.`;
      }

      const maybeMessage = (err as { message?: unknown }).message;
      if (typeof maybeMessage === "string" && maybeMessage.length > 0) {
        return maybeMessage;
      }
      try {
        return JSON.stringify(err);
      } catch {
        return "Unexpected error object received.";
      }
    }
    return String(err);
  }, []);

  // ── SharePoint folder list ──────────────────────────────────────────────
  const [folders, setFolders] = useState<DriveFolder[]>([]);
  const [foldersLoading, setFoldersLoading] = useState(false);
  const [foldersError, setFoldersError] = useState<string | null>(null);

  // ── Selected client folder ──────────────────────────────────────────────
  const [selectedFolder, setSelectedFolder] = useState<DriveFolder | null>(null);

  // ── Files + validation ──────────────────────────────────────────────────
  const [clientFiles, setClientFiles] = useState<DriveFile[]>([]);
  const [filesLoading, setFilesLoading] = useState(false);
  const [validation, setValidation] = useState<ValidationResult | null>(null);
  const [showLargeFileDialog, setShowLargeFileDialog] = useState(false);

  const [analyses, setAnalyses] = useState<string[]>(
    definition.selectedAnalyses ?? [...DEFAULT_ANALYSES]
  );

  // ── Run state ───────────────────────────────────────────────────────────
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(
    definition.lastRunId ?? null
  );

  // ── Log viewer ──────────────────────────────────────────────────────────
  const [logRows, setLogRows] = useState<JobLogRow[]>([]);
  const logRef = useRef<HTMLPreElement>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  /** Retrieve an AAD token via the workload client SDK. */
  const getToken = useCallback(async (): Promise<string> => {
    try {
      console.log("[RunPage] 🔐 Attempting token acquisition...");
      console.log("[RunPage] workloadClient type:", typeof workloadClient);
      console.log("[RunPage] workloadClient.auth:", workloadClient?.auth);
      console.log("[RunPage] DEV_AAD_CONFIG_FE_APPID:", (process.env as any).DEV_AAD_CONFIG_FE_APPID);
      console.log("[RunPage] DEV_AAD_CONFIG_FE_TENANT_ID:", (process.env as any).DEV_AAD_CONFIG_FE_TENANT_ID);
      
      const authClient = (workloadClient as any).auth;
      if (!authClient) {
        throw new Error("workloadClient.auth is undefined or null");
      }
      
      console.log("[RunPage] auth methods:", Object.getOwnPropertyNames(Object.getPrototypeOf(authClient)));
      
      const scopeCandidates: string[][] = [
        [
          "https://graph.microsoft.com/Sites.Read.All",
          "https://graph.microsoft.com/Files.Read.All",
          "https://graph.microsoft.com/User.Read",
        ],
        ["https://graph.microsoft.com/.default"],
        ["https://graph.microsoft.com/*"],
      ];

      let lastError: unknown = null;
      for (const scopes of scopeCandidates) {
        try {
          console.log("[RunPage] Trying scopes:", scopes);
          const result = await authClient.acquireFrontendAccessToken({ scopes });

          console.log("[RunPage] 📦 Token acquisition result:", result);
          console.log("[RunPage] Result type:", typeof result);
          console.log("[RunPage] Result keys:", Object.keys(result || {}));
          console.log("[RunPage] result.token:", result?.token);
          console.log("[RunPage] result.accessToken:", result?.accessToken);
          console.log("[RunPage] result.access_token:", (result as any)?.access_token);

          const token = result?.token ?? result?.accessToken ?? (result as any)?.access_token ?? "";
          if (token) {
            console.log("[RunPage] ✅ Token acquired successfully");
            return token;
          }

          throw new Error(`Token response did not include a token field. Got: ${JSON.stringify(result)}`);
        } catch (scopeError) {
          lastError = scopeError;
          try {
            console.warn(
              "[RunPage] Scope attempt failed:",
              scopes,
              JSON.stringify(scopeError, Object.getOwnPropertyNames(scopeError as object))
            );
          } catch {
            console.warn("[RunPage] Scope attempt failed:", scopes, String(scopeError));
          }
        }
      }

      // Some tenants require explicit consent bootstrap before frontend graph scopes can be issued.
      // Try one-time consent flow, then retry the primary Graph scope set.
      if (typeof authClient.acquireAccessToken === "function") {
        try {
          const consentScopes = [
            "https://graph.microsoft.com/Sites.Read.All",
            "https://graph.microsoft.com/Files.Read.All",
            "https://graph.microsoft.com/User.Read",
          ];
          console.warn("[RunPage] Attempting consent bootstrap via acquireAccessToken:", consentScopes);
          const consentResult = await authClient.acquireAccessToken({
            additionalScopesToConsent: consentScopes,
            promptFullConsent: true,
          });

          console.log("[RunPage] Consent bootstrap result:", consentResult);

          const retryScopes = scopeCandidates[0];
          console.log("[RunPage] Retrying frontend token acquisition after consent bootstrap:", retryScopes);
          const retryResult = await authClient.acquireFrontendAccessToken({ scopes: retryScopes });
          const retryToken =
            retryResult?.token ?? retryResult?.accessToken ?? (retryResult as any)?.access_token ?? "";

          if (retryToken) {
            console.log("[RunPage] ✅ Token acquired successfully after consent bootstrap");
            return retryToken;
          }
          lastError = new Error(
            `Consent bootstrap succeeded but frontend token remained empty: ${JSON.stringify(retryResult)}`
          );
        } catch (consentErr) {
          lastError = consentErr;
          try {
            console.warn(
              "[RunPage] Consent bootstrap failed:",
              JSON.stringify(consentErr, Object.getOwnPropertyNames(consentErr as object))
            );
          } catch {
            console.warn("[RunPage] Consent bootstrap failed:", String(consentErr));
          }
        }
      }

      throw lastError ?? new Error("Token acquisition failed for all scope candidates.");
    } catch (err) {
      console.error("[RunPage] ❌ Token acquisition failed:", err);
      console.error("[RunPage] Error type:", typeof err);
      console.error("[RunPage] Error constructor:", (err as any)?.constructor?.name);
      try {
        console.error("[RunPage] Error stringified:", JSON.stringify(err, Object.getOwnPropertyNames(err)));
      } catch (stringifyErr) {
        console.error("[RunPage] Could not stringify error");
      }
      console.error("[RunPage] Error object keys:", Object.keys(err || {}));
      console.error("[RunPage] Error string representation:", String(err));
      if (err instanceof Error) {
        console.error("[RunPage] Error.message:", err.message);
        console.error("[RunPage] Error.stack:", err.stack);
      }
      throw err;
    }
  }, [workloadClient]);

  const validateFiles = useCallback(
    async (filesToValidate: DriveFile[]) => {
      const token = await getToken();
      const siteId = process.env.SP_SITE_ID ?? "";
      const validationResult = await validateClientFiles(filesToValidate, siteId, token);
      if (validationResult.ok === false) {
        const validationError = validationResult.error;
        setValidation({
          valid: false,
          errors: [
            {
              code: "DOWNLOAD_FAILED",
              message: validationError.message,
            },
          ],
          oversizedFiles: [],
        });
        return;
      }

      setValidation(validationResult.data);
    },
    [getToken]
  );

  /** Load top-level SharePoint client folders on mount. */
  useEffect(() => {
    (async () => {
      setFoldersLoading(true);
      setFoldersError(null);
      try {
        const siteId = process.env.SP_SITE_ID ?? "";
        console.log("[RunPage] Loading folders from SharePoint site:", siteId);
        
        if (!siteId) {
          throw new Error("SP_SITE_ID environment variable is not configured. Check .env.dev");
        }
        
        const token = await getToken();
        const list = await getSharePointFolders(siteId, token);
        console.log("[RunPage] ✅ Loaded folders:", list);
        setFolders(list);
      } catch (err) {
        const errorMsg = formatError(err);
        console.error("[RunPage] ❌ Folder load error:", errorMsg);
        setFoldersError(errorMsg);
      } finally {
        setFoldersLoading(false);
      }
    })();
  }, [formatError, getToken]);

  /** When a folder is selected, fetch its files and run validation. */
  const handleFolderSelect = useCallback(
    async (_: unknown, data: { optionValue?: string }) => {
      const folder = folders.find((f) => f.id === data.optionValue) ?? null;
      setSelectedFolder(folder);
      setClientFiles([]);
      setValidation(null);
      if (!folder) return;

      setFilesLoading(true);
      try {
        const token = await getToken();
        const siteId = process.env.SP_SITE_ID ?? "";
        const files = await getFilesInFolder(siteId, folder.id, token);
        setClientFiles(files);
        await validateFiles(files);
        onDefinitionChange({ ...definition, clientFolderUrl: folder.webUrl });
      } catch (err) {
        setValidation({
          valid: false,
          errors: [
            {
              code: "DOWNLOAD_FAILED",
              message: formatError(err),
            },
          ],
          oversizedFiles: [],
        });
      } finally {
        setFilesLoading(false);
      }
    },
    [definition, folders, formatError, getToken, onDefinitionChange, validateFiles]
  );

  /** Toggle an analysis checkbox. */
  const handleAnalysisToggle = useCallback(
    (key: string, checked: boolean) => {
      const next = checked
        ? [...analyses, key]
        : analyses.filter((a) => a !== key);
      setAnalyses(next);
      onDefinitionChange({ ...definition, selectedAnalyses: next });
      // Validation is file-schema based, not analysis-specific.
      // No need to re-download and re-validate files when analyses change.
    },
    [analyses, definition, onDefinitionChange]
  );

  /** Start polling log rows for the given job. */
  const startLogPolling = useCallback(
    (jobId: string) => {
      if (pollRef.current) clearInterval(pollRef.current);

      const poll = async () => {
        try {
          const token = await getToken();
          const wsId = process.env.FABRIC_WORKSPACE_ID ?? "";
          const rows = await getJobLogRows(wsId, jobId, token);
          setLogRows(rows);
          // Auto-scroll to bottom.
          if (logRef.current) {
            logRef.current.scrollTop = logRef.current.scrollHeight;
          }
        } catch {
          // Swallow polling errors silently — the viewer will just not update.
        }
      };

      poll(); // immediate first fetch
      pollRef.current = setInterval(poll, LOG_POLL_INTERVAL_MS);
    },
    [getToken]
  );

  /** Stop polling when component unmounts. */
  useEffect(() => {
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  const executeRun = useCallback(async () => {
    if (!validation?.valid || analyses.length === 0) return;

    setRunning(true);
    setRunError(null);

    try {
      const token = await getToken();
      const wsId = process.env.FABRIC_WORKSPACE_ID ?? "";
      const notebookId = process.env.ITGC_ORCHESTRATOR_NOTEBOOK_ID ?? "";

      const runResult = await runItgcJob(
        {
          workspaceId: wsId,
          orchestratorNotebookId: notebookId,
          clientFolderUrl: selectedFolder?.webUrl ?? "",
          analyses,
        },
        token
      );

      if (runResult.ok === false) {
        const runError = runResult.error;
        throw runError;
      }

      const jobId = runResult.data.jobId;

      setActiveJobId(jobId);
      onDefinitionChange({ ...definition, lastRunId: jobId });
      startLogPolling(jobId);
    } catch (err) {
      setRunError(formatError(err));
    } finally {
      setRunning(false);
    }
  }, [
    analyses,
    definition,
    formatError,
    getToken,
    onDefinitionChange,
    selectedFolder,
    startLogPolling,
    validation,
  ]);

  const handleRunProcessing = useCallback(async () => {
    if (isOperatorLoading) {
      return;
    }

    if (!isOperator) {
      setRunError(
        t(
          "RunPage_OperatorOnly_Error",
          "Only members of BDO-ITGC-Operators can run processing jobs."
        )
      );
      return;
    }

    if (!validation?.valid || analyses.length === 0) return;

    const oversizedFiles = validation.oversizedFiles.length
      ? validation.oversizedFiles
      : getOversizedFiles(clientFiles);

    if (oversizedFiles.length > 0) {
      setShowLargeFileDialog(true);
      return;
    }

    await executeRun();
  }, [
    analyses,
    clientFiles,
    executeRun,
    isOperator,
    isOperatorLoading,
    t,
    validation,
  ]);

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  const canRun =
    validation?.valid === true &&
    analyses.length > 0 &&
    isOperator &&
    !isOperatorLoading &&
    !running;

  return (
    <div className={styles.root} role="main" aria-label={t("RunPage_AriaLabel", "ITGC Run Processing")}>

      {/* ── Section 1: Client folder ─────────────────────────── */}
      <Text className={styles.sectionTitle}>
        {t("RunPage_Section_Client", "1. Select client folder")}
      </Text>

      {foldersError && (
        <MessageBar intent="error" icon={<Warning20Filled />}>
          <MessageBarBody>{foldersError}</MessageBarBody>
        </MessageBar>
      )}

      {!isOperatorLoading && !isOperator && (
        <MessageBar intent="warning" icon={<Warning20Filled />}>
          <MessageBarBody>
            {t(
              "RunPage_NotOperator_Warning",
              "You are not a member of BDO-ITGC-Operators. Run Processing is disabled."
            )}
          </MessageBarBody>
        </MessageBar>
      )}

      {!foldersLoading && !foldersError && folders.length === 0 && (
        <MessageBar intent="warning" icon={<Warning20Filled />}>
          <MessageBarBody>
            {`No client folders found in SharePoint root for SP_SITE_ID='${process.env.SP_SITE_ID ?? ""}'. Add folders under that site's default document library root, or update SP_SITE_ID.`}
          </MessageBarBody>
        </MessageBar>
      )}

      <Label htmlFor="client-dropdown">
        {t("RunPage_ClientDropdown_Label", "Client (SharePoint folder)")}
      </Label>
      <Dropdown
        id="client-dropdown"
        placeholder={
          foldersLoading
            ? t("RunPage_ClientDropdown_Loading", "Loading folders…")
            : t("RunPage_ClientDropdown_Placeholder", "Choose a client folder")
        }
        disabled={foldersLoading || folders.length === 0}
        onOptionSelect={handleFolderSelect}
        aria-busy={foldersLoading}
      >
        {folders.map((folder) => (
          <Option key={folder.id} value={folder.id}>
            {folder.name}
          </Option>
        ))}
      </Dropdown>

      {/* ── File validation panel ──────────────────────────────── */}
      {filesLoading && <Spinner size="tiny" label={t("RunPage_FilesLoading", "Checking files…")} />}

      {validation && (
        <div className={styles.validationBox} role="status" aria-live="polite">
          {validation.valid ? (
            <MessageBar intent="success">
              <MessageBarBody>
                {t("RunPage_Validation_OK", "All required files detected (AGR_1251, AGR_USERS, USR02).")}
              </MessageBarBody>
            </MessageBar>
          ) : (
            <MessageBar intent="error" icon={<Warning20Filled />}>
              <MessageBarBody>
                <ul style={{ margin: 0, paddingLeft: "1.4em" }}>
                  {validation.errors.map((e, i) => (
                    <li key={i}>{e.message}</li>
                  ))}
                </ul>
              </MessageBarBody>
            </MessageBar>
          )}
        </div>
      )}

      <Text className={styles.sectionTitle}>
        {t("RunPage_Section_Analyses", "2. Select analyses to run")}
      </Text>

      <div className={styles.checkboxGroup} role="group" aria-labelledby="analyses-group-label">
        <span id="analyses-group-label" className={styles.sectionTitle} aria-hidden />
        {DEFAULT_ANALYSES.map((key) => (
          <div key={key} className={styles.checkboxRow}>
            <Checkbox
              label={key}
              checked={analyses.includes(key)}
              onChange={(_, data) => handleAnalysisToggle(key, !!data.checked)}
              aria-label={key}
            />
          </div>
        ))}
      </div>

      {/* ── Section 3: Run ────────────────────────────────────── */}
      <div className={styles.actionRow}>
        <Button
          appearance="primary"
          icon={<Play20Filled />}
          onClick={handleRunProcessing}
          disabled={!canRun}
          aria-disabled={!canRun}
          aria-label={t("RunPage_RunButton_AriaLabel", "Run ITGC processing")}
        >
          {running
            ? t("RunPage_RunButton_InProgress", "Submitting…")
            : t("RunPage_RunButton_Label", "Run Processing")}
        </Button>
        {running && <Spinner size="tiny" />}
      </div>

      <Dialog open={showLargeFileDialog}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>
              {t(
                "RunPage_LargeFiles_Title",
                "Large files detected"
              )}
            </DialogTitle>
            <DialogContent>
              {t(
                "RunPage_LargeFiles_Message",
                "These files are large; run may consume significant capacity. Continue?"
              )}
            </DialogContent>
            <DialogActions>
              <Button
                appearance="secondary"
                onClick={() => setShowLargeFileDialog(false)}
              >
                {t("RunPage_LargeFiles_Cancel", "Cancel")}
              </Button>
              <Button
                appearance="primary"
                onClick={async () => {
                  setShowLargeFileDialog(false);
                  await executeRun();
                }}
              >
                {t("RunPage_LargeFiles_Continue", "Continue")}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>

      {runError && (
        <MessageBar intent="error" icon={<Warning20Filled />}>
          <MessageBarBody>{runError}</MessageBarBody>
        </MessageBar>
      )}

      {/* ── Section 4: Log viewer ─────────────────────────────── */}
      {activeJobId && (
        <>
          <Text className={styles.sectionTitle}>
            {t("RunPage_Section_Log", "3. Live run log")}
          </Text>
          <pre
            ref={logRef}
            className={styles.logViewer}
            aria-label={t("RunPage_LogViewer_AriaLabel", "Real-time job log")}
            aria-live="polite"
          >
            {logRows.length === 0
              ? t("RunPage_LogViewer_Waiting", "Waiting for log entries…")
              : logRows
                  .map(
                    (r) =>
                      `[${r.updatedAt}] [${r.analysis}] ${r.status.toUpperCase()} – ${r.message}`
                  )
                  .join("\n")}
          </pre>
        </>
      )}
    </div>
  );
}
