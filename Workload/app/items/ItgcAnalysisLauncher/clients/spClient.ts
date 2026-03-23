/**
 * spClient.ts
 * -----------
 * Thin Graph-API wrapper used by the ITGC Analysis Launcher.
 *
 * All calls are authenticated via the token the Fabric workload client
 * has already acquired for the signed-in user (delegated flow).
 *
 * Exported helpers
 * ----------------
 *  getSharePointFolders  – list top-level client folders in a drive
 *  getFilesInFolder      – list files inside a specific folder
 *  copyFileToWorkspace   – copy a file into the ITGC workspace folder
 *  validateClientFiles   – full XLSX schema validation (sheets + columns)
 */

import ExcelJS from "exceljs";
import { Result } from "../../../types/result";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Minimal representation of a SharePoint / OneDrive drive item. */
export interface DriveFolder {
  id: string;
  /** Display name shown in the dropdown. */
  name: string;
  /** Web URL, stored as clientFolderUrl in item definition. */
  webUrl: string;
}

export interface DriveFile {
  id: string;
  name: string;
  size: number;
  /** ISO-8601 last modified timestamp. */
  lastModifiedDateTime: string;
  webUrl: string;
}

/**
 * ValidationError is consumed directly by RunPage.
 * The `code` field allows message mapping / localisation in the UI.
 */
export interface ValidationError {
  code:
    | "MISSING_FILE"
    | "EMPTY_FILE"
    | "DOWNLOAD_FAILED"
    | "MISSING_SHEET"
    | "MISSING_COLUMN"
    | "INVALID_WORKBOOK";
  message: string;
  fileName?: string;
  sheetName?: string;
  missingColumns?: string[];
}

/** Validation result returned by validateClientFiles(). */
export interface ValidationResult {
  valid: boolean;
  errors: ValidationError[];
  oversizedFiles: DriveFile[];
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Required Excel worksheet names that must be present in each client file. */
export const REQUIRED_SHEETS = ["AGR_1251", "AGR_USERS", "USR02"] as const;

/** Required minimum column sets per worksheet. */
const REQUIRED_COLUMNS_BY_SHEET: Record<string, string[]> = {
  AGR_1251: ["AGR_NAME", "OBJECT", "FIELD", "VALUE"],
  AGR_USERS: ["AGR_NAME", "UNAME", "FROM_DAT", "TO_DAT"],
  USR02: ["BNAME", "GLTGB", "GLTGV"],
};

/** 500 MB threshold for the large-file warning modal. */
export const LARGE_FILE_THRESHOLD_BYTES = 500 * 1024 * 1024;

/** Graph API base URL. */
const GRAPH_BASE = "https://graph.microsoft.com/v1.0";

// ---------------------------------------------------------------------------
// Internal helper
// ---------------------------------------------------------------------------

/**
 * Execute a Graph API request using the provided access token.
 * Throws if the response is not 2xx.
 */
async function graphFetch<T>(url: string, accessToken: string): Promise<T> {
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
  });

  if (!response.ok) {
    const body = await response.text();
    const errorMsg = `Graph API error ${response.status} ${response.statusText}: ${body}`;

    throw new Error(errorMsg);
  }

  const data = await response.json() as T;

  return data;
}

/**
 * Download a file's binary content from Graph.
 * Used by validateClientFiles() to parse XLSX workbooks in-browser.
 */
async function downloadFileBytes(
  siteId: string,
  itemId: string,
  accessToken: string
): Promise<ArrayBuffer> {
  const url = `${GRAPH_BASE}/sites/${siteId}/drive/items/${itemId}/content`;
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Graph download failed ${response.status}: ${body}`);
  }

  return response.arrayBuffer();
}

/**
 * Read the first row of a worksheet and normalize the headers.
 * Header matching is case-insensitive and trimmed.
 */
function getNormalizedHeaderSet(workSheet: ExcelJS.Worksheet): Set<string> {
  const headerRow = workSheet.getRow(1);
  const headers: string[] = [];

  headerRow.eachCell((cell) => {
    headers.push(String(cell.value ?? "").trim().toUpperCase());
  });

  return new Set(headers.filter(Boolean));
}

/**
 * Validate worksheet + required column schema for one workbook.
 * Returns validation errors scoped to this workbook.
 */
export function validateWorkbookSchema(
  workbook: ExcelJS.Workbook,
  fileName: string
): ValidationError[] {
  const errors: ValidationError[] = [];

  for (const sheetName of REQUIRED_SHEETS) {
    const sheet = workbook.getWorksheet(sheetName);
    if (!sheet) {
      errors.push({
        code: "MISSING_SHEET",
        fileName,
        sheetName,
        message: `Workbook ${fileName} is missing required worksheet: ${sheetName}.`,
      });
      continue;
    }

    const available = getNormalizedHeaderSet(sheet);
    const requiredColumns = REQUIRED_COLUMNS_BY_SHEET[sheetName];
    const missingColumns = requiredColumns.filter(
      (columnName) => !available.has(columnName)
    );

    if (missingColumns.length > 0) {
      errors.push({
        code: "MISSING_COLUMN",
        fileName,
        sheetName,
        missingColumns,
        message:
          `Worksheet ${sheetName} in ${fileName} is missing columns: ` +
          `${missingColumns.join(", ")}.`,
      });
    }
  }

  return errors;
}

/** Return files that exceed the large-file threshold (500 MB). */
export function getOversizedFiles(files: DriveFile[]): DriveFile[] {
  return files.filter((file) => file.size > LARGE_FILE_THRESHOLD_BYTES);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Retrieve top-level folders from the specified SharePoint site's default
 * document library.  Each folder represents one ITGC client.
 *
 * @param siteId      - SharePoint site id (e.g. from $FABRIC_WORKSPACE_ID env).
 * @param accessToken - AAD access token with Sites.Read.All scope.
 */
export async function getSharePointFolders(
  siteId: string,
  accessToken: string
): Promise<DriveFolder[]> {
  const url = `${GRAPH_BASE}/sites/${siteId}/drive/root/children?$filter=folder ne null&$select=id,name,webUrl`;
  const data = await graphFetch<{ value: DriveFolder[] }>(url, accessToken);
  return data.value ?? [];
}

/**
 * List files inside a folder identified by its Graph drive-item id.
 * Only Excel files (.xlsx) are returned; others are silently filtered out.
 *
 * @param siteId      - SharePoint site id.
 * @param folderId    - Drive item id of the chosen client folder.
 * @param accessToken - AAD access token.
 */
export async function getFilesInFolder(
  siteId: string,
  folderId: string,
  accessToken: string
): Promise<DriveFile[]> {
  const url = `${GRAPH_BASE}/sites/${siteId}/drive/items/${folderId}/children?$select=id,name,size,lastModifiedDateTime,webUrl`;
  const data = await graphFetch<{ value: DriveFile[] }>(url, accessToken);

  // Filter to Excel files only.
  return (data.value ?? []).filter((f) => f.name.endsWith(".xlsx"));
}

/**
 * Validate that a client folder contains all three required Excel files
 * (AGR_1251.xlsx, AGR_USERS.xlsx, USR02.xlsx) with:
 *   1. Presence + non-zero size checks.
 *   2. Full workbook schema validation — downloads each file and verifies
 *      required worksheets and column headers using ExcelJS.
 *
 * @param files       - Files returned by getFilesInFolder.
 * @param siteId      - SharePoint site id for downloading workbook content.
 * @param accessToken - AAD access token with Sites.Read.All scope.
 */
export async function validateClientFiles(
  files: DriveFile[],
  siteId: string,
  accessToken: string
): Promise<Result<ValidationResult, Error>> {
  try {
    const errors: ValidationError[] = [];
    const presentNames = files.map((file) =>
      file.name.replace(".xlsx", "").trim().toUpperCase()
    );

    // 1) Basic presence + size checks.
    for (const requiredSheetName of REQUIRED_SHEETS) {
      if (!presentNames.includes(requiredSheetName)) {
        errors.push({
          code: "MISSING_FILE",
          fileName: `${requiredSheetName}.xlsx`,
          message: `Missing required file: ${requiredSheetName}.xlsx`,
        });
      }
    }

    for (const file of files) {
      if (file.size <= 0) {
        errors.push({
          code: "EMPTY_FILE",
          fileName: file.name,
          message: `File ${file.name} appears to be empty (0 bytes).`,
        });
      }
    }

    // 2) Full workbook schema validation.
    // The minimum required files have canonical names, so only validate these.
    const requiredFiles = files.filter((file) =>
      REQUIRED_SHEETS.includes(
        file.name.replace(".xlsx", "").trim().toUpperCase() as
          (typeof REQUIRED_SHEETS)[number]
      )
    );

    // Download and validate all required files in parallel.
    const schemaResults = await Promise.all(
      requiredFiles.map(async (file) => {
        try {
          const bytes = await downloadFileBytes(siteId, file.id, accessToken);
          const workbook = new ExcelJS.Workbook();
          await workbook.xlsx.load(bytes);
          return validateWorkbookSchema(workbook, file.name);
        } catch (error) {
          return [{
            code: "INVALID_WORKBOOK" as const,
            fileName: file.name,
            message: `Unable to parse workbook ${file.name}: ${String(error)}`,
          }];
        }
      })
    );
    errors.push(...schemaResults.flat());

    const oversizedFiles = getOversizedFiles(files);
    return {
      ok: true,
      data: {
        valid: errors.length === 0,
        errors,
        oversizedFiles,
      },
    };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof Error
          ? error
          : new Error(`Validation failed: ${String(error)}`),
    };
  }
}

/**
 * Copy a source drive item into the ITGC workspace processing folder.
 * Used by the orchestrator to stage files before notebook execution.
 *
 * @param siteId            - SharePoint site id.
 * @param sourceItemId      - Drive item id to copy.
 * @param destinationDriveId - Target drive id.
 * @param destinationPath   - Target folder path relative to drive root.
 * @param accessToken       - AAD access token with Files.ReadWrite scope.
 */
export async function copyFileToWorkspace(
  siteId: string,
  sourceItemId: string,
  destinationDriveId: string,
  destinationPath: string,
  accessToken: string
): Promise<void> {
  const url = `${GRAPH_BASE}/sites/${siteId}/drive/items/${sourceItemId}/copy`;

  const payload = {
    parentReference: {
      driveId: destinationDriveId,
      path: destinationPath,
    },
  };

  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  // Graph returns 202 Accepted for copy; throw on anything else.
  if (response.status !== 202) {
    const body = await response.text();
    throw new Error(
      `Copy failed – Graph returned ${response.status}: ${body}`
    );
  }
}
