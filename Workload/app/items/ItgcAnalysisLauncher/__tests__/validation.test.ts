/**
 * validation.test.ts
 * ------------------
 * Unit tests for spClient validation helpers.
 *
 * Covers:
 *  - End-to-end validation for required files.
 *  - Positive/negative schema checks for required worksheet columns.
 *  - Large-file warning utility for >500 MB workbooks.
 */

/// <reference types="jest" />

jest.mock("exceljs", (): unknown => {
  class MockWorkbook {
    // Provide the xlsx.load API used in validateClientFiles.
    public xlsx: { load: (_bytes: ArrayBuffer) => Promise<void> } = {
      load: async (_bytes: ArrayBuffer): Promise<void> => undefined,
    };

    // Return worksheets with the required headers by default.
    public getWorksheet(sheetName: string) {
      const defaultHeadersBySheet: Record<string, string[]> = {
        AGR_1251: ["AGR_NAME", "OBJECT", "FIELD", "VALUE"],
        AGR_USERS: ["AGR_NAME", "UNAME", "FROM_DAT", "TO_DAT"],
        USR02: ["BNAME", "GLTGB", "GLTGV"],
      };

      const headers = defaultHeadersBySheet[sheetName];
      if (!headers) {
        return undefined;
      }

      return {
        getRow: () => ({
          eachCell: (callback: (cell: { value: string }) => void) => {
            headers.forEach((header) => callback({ value: header }));
          },
        }),
      };
    }
  }

  return {
    __esModule: true,
    default: {
      Workbook: MockWorkbook,
    },
    Workbook: MockWorkbook,
  };
});

import {
  getSharePointFolders,
  getFilesInFolder,
  copyFileToWorkspace,
  validateClientFiles,
  validateWorkbookSchema,
  getOversizedFiles,
  LARGE_FILE_THRESHOLD_BYTES,
  DriveFile,
} from "../clients/spClient";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Build a minimal DriveFile stub. */
function makeFile(name: string, size = 1024): DriveFile {
  return {
    id: `id-${name}`,
    name,
    size,
    lastModifiedDateTime: "2026-01-01T00:00:00Z",
    webUrl: `https://example.sharepoint.com/${name}`,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("validateClientFiles", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = jest.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  const validWorkbookBytes = new Uint8Array([80, 75, 3, 4]).buffer;

  test("returns valid=true when all three required files and schema are present", async () => {
    const files: DriveFile[] = [
      makeFile("AGR_1251.xlsx"),
      makeFile("AGR_USERS.xlsx"),
      makeFile("USR02.xlsx"),
    ];

    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      arrayBuffer: async () => validWorkbookBytes,
    });

    const result = await validateClientFiles(files, "site-id", "token");

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.valid).toBe(true);
      expect(result.data.errors).toHaveLength(0);
    }
  });

  test("reports an error when AGR_1251.xlsx is missing", async () => {
    const files: DriveFile[] = [
      makeFile("AGR_USERS.xlsx"),
      makeFile("USR02.xlsx"),
    ];

    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      arrayBuffer: async () => validWorkbookBytes,
    });

    const result = await validateClientFiles(files, "site-id", "token");

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.valid).toBe(false);
      expect(result.data.errors.some((error) => error.message.includes("AGR_1251"))).toBe(true);
    }
  });

  test("reports an error when a file is present but has zero bytes", async () => {
    const files: DriveFile[] = [
      makeFile("AGR_1251.xlsx", 0), // empty!
      makeFile("AGR_USERS.xlsx"),
      makeFile("USR02.xlsx"),
    ];

    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      arrayBuffer: async () => validWorkbookBytes,
    });

    const result = await validateClientFiles(files, "site-id", "token");

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.valid).toBe(false);
      expect(result.data.errors.some((error) => error.message.includes("AGR_1251.xlsx"))).toBe(true);
    }
  });

  test("reports multiple errors when two files are missing", async () => {
    const files: DriveFile[] = [makeFile("AGR_1251.xlsx")];

    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      arrayBuffer: async () => validWorkbookBytes,
    });

    const result = await validateClientFiles(files, "site-id", "token");

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.valid).toBe(false);
      expect(result.data.errors.length).toBeGreaterThanOrEqual(2);
    }
  });

  test("accepts files regardless of case", async () => {
    // File names in SharePoint exports may vary in casing.
    const files: DriveFile[] = [
      makeFile("agr_1251.xlsx"),   // lowercase
      makeFile("AGR_USERS.xlsx"),
      makeFile("USR02.xlsx"),
    ];

    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      arrayBuffer: async () => validWorkbookBytes,
    });

    const result = await validateClientFiles(files, "site-id", "token");

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.valid).toBe(true);
      expect(result.data.errors).toHaveLength(0);
    }
  });

  test("returns valid=false with empty file list", async () => {
    const result = await validateClientFiles([], "site-id", "token");

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.valid).toBe(false);
      expect(result.data.errors).toHaveLength(3); // all three missing
    }
  });
});

describe("validateWorkbookSchema", () => {
  function fakeSheet(headers: string[]) {
    return {
      getRow: () => ({
        eachCell: (callback: (cell: { value: string }) => void) => {
          headers.forEach((header) => callback({ value: header }));
        },
      }),
    };
  }

  function fakeWorkbook(sheets: Record<string, string[]>) {
    return {
      getWorksheet: (sheetName: string) => {
        if (!sheets[sheetName]) {
          return undefined;
        }

        return fakeSheet(sheets[sheetName]);
      },
    };
  }

  test("passes when all required columns are present", () => {
    const workbook = fakeWorkbook({
      AGR_1251: ["AGR_NAME", "OBJECT", "FIELD", "VALUE"],
      AGR_USERS: ["AGR_NAME", "UNAME", "FROM_DAT", "TO_DAT"],
      USR02: ["BNAME", "GLTGB", "GLTGV"],
    });

    const errors = validateWorkbookSchema(workbook as never, "AGR_1251.xlsx");

    expect(errors).toHaveLength(0);
  });

  test("returns missing-column errors when schema is incomplete", () => {
    const workbook = fakeWorkbook({
      AGR_1251: ["AGR_NAME", "OBJECT"],
      AGR_USERS: ["AGR_NAME", "UNAME"],
      USR02: ["BNAME"],
    });

    const errors = validateWorkbookSchema(workbook as never, "AGR_1251.xlsx");

    expect(errors.length).toBeGreaterThan(0);
    expect(errors.some((error) => error.code === "MISSING_COLUMN")).toBe(true);
  });
});

describe("Graph helper APIs", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = jest.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  test("getSharePointFolders returns folder list", async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => ({
        value: [{ id: "1", name: "Mock Client", webUrl: "https://example/folder" }],
      }),
    });

    const result = await getSharePointFolders("site-id", "token");

    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("Mock Client");
  });

  test("getFilesInFolder returns only xlsx files", async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      json: async () => ({
        value: [
          makeFile("AGR_1251.xlsx"),
          makeFile("readme.txt"),
          makeFile("USR02.xlsx"),
        ],
      }),
    });

    const files = await getFilesInFolder("site-id", "folder-id", "token");

    expect(files).toHaveLength(2);
    expect(files.every((file) => file.name.endsWith(".xlsx"))).toBe(true);
  });

  test("copyFileToWorkspace succeeds on HTTP 202", async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      status: 202,
    });

    await expect(
      copyFileToWorkspace("site-id", "item-id", "drive-id", "/target/path", "token")
    ).resolves.toBeUndefined();
  });

  test("copyFileToWorkspace throws on non-202 status", async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      status: 400,
      text: async () => "bad request",
    });

    await expect(
      copyFileToWorkspace("site-id", "item-id", "drive-id", "/target/path", "token")
    ).rejects.toThrow(/Copy failed/);
  });
});

describe("getOversizedFiles", () => {
  test("returns files larger than 500MB threshold", () => {
    const files: DriveFile[] = [
      makeFile("AGR_1251.xlsx", LARGE_FILE_THRESHOLD_BYTES + 1),
      makeFile("AGR_USERS.xlsx", LARGE_FILE_THRESHOLD_BYTES - 1),
      makeFile("USR02.xlsx", LARGE_FILE_THRESHOLD_BYTES + 100),
    ];

    const oversized = getOversizedFiles(files);

    expect(oversized.map((file) => file.name)).toEqual([
      "AGR_1251.xlsx",
      "USR02.xlsx",
    ]);
  });

  test("returns empty list when all files are below threshold", () => {
    const files: DriveFile[] = [
      makeFile("AGR_1251.xlsx", 1000),
      makeFile("AGR_USERS.xlsx", 2000),
      makeFile("USR02.xlsx", 3000),
    ];

    const oversized = getOversizedFiles(files);

    expect(oversized).toHaveLength(0);
  });
});
