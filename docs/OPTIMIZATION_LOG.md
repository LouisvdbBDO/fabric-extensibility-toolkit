# Optimization Log — 2026-03-20

This file tracks all optimizations applied during the codebase audit session.
If any change causes a regression, use this log to quickly identify and revert
the specific change.

---

## Applied Changes

### 1. logWriter.py — DDL caching (line ~78)
- **What changed:** Added a module-level `_table_created` flag so
  `_ensure_table_exists()` only executes the `CREATE TABLE IF NOT EXISTS`
  DDL once per Spark session instead of on every `append_log_row()` call.
- **Why:** Eliminated 8-12 redundant DDL round-trips per orchestrator run.
- **Risk:** Low. If the table is somehow dropped mid-session the flag would
  need a manual reset, but this never happens in practice.
- **Revert:** Remove the `_table_created` global and `if` guard; restore the
  direct `spark.sql(_CREATE_TABLE_DDL)` call.

### 2. RunPage.tsx — Stripped debug logging from `getToken()` (~line 190)
- **What changed:** Removed ~20 `console.log`/`console.error` statements with
  emoji that dumped token metadata, auth client internals, and error objects
  to the browser console. Kept the scope-retry logic and consent-bootstrap
  fallback intact. Also removed the `https://graph.microsoft.com/*` scope
  candidate (invalid and never succeeds).
- **Why:** Reduced render-cycle overhead; prevented leaking sensitive token
  metadata in browser DevTools; cleaned up console noise.
- **Risk:** Low. All functional auth retry logic is preserved. If auth
  debugging is needed again, add targeted `console.warn` calls.
- **Revert:** Restore the verbose logging block from git history for the
  `getToken` useCallback in RunPage.tsx.

### 3. RunPage.tsx — Removed re-validation on checkbox toggle (~line 397)
- **What changed:** `handleAnalysisToggle` no longer calls
  `validateFiles(clientFiles)` when an analysis checkbox is toggled.
- **Why:** Validation downloads and parses all 3 required XLSX files from
  SharePoint; this is file-schema based, not analysis-specific. Toggling a
  checkbox was triggering 3 redundant XLSX downloads + ExcelJS parses.
- **Risk:** Low. If future analysis-specific validation rules are added,
  re-enable the call. Current validation is purely file-schema based.
- **Revert:** Re-add `if (clientFiles.length > 0) { void validateFiles(clientFiles); }`
  inside `handleAnalysisToggle` and add `clientFiles` + `validateFiles` back
  to the dependency array.

### 4. spClient.ts — Parallel file downloads (~line 300)
- **What changed:** Replaced sequential `for...of` loop downloading 3 XLSX
  files with `Promise.all()` so all 3 downloads + ExcelJS parses run in
  parallel.
- **Why:** Reduced validation latency from 3× sequential to 1× parallel.
- **Risk:** Low. Graph API rate limits are per-user and 3 concurrent requests
  is well within limits.
- **Revert:** Replace the `Promise.all(requiredFiles.map(...))` block with the
  original `for (const file of requiredFiles) { ... }` sequential loop.

### 5. HistoryPage.tsx — Single-pass aggregation (~line 71)
- **What changed:** `aggregateJob()` now finds worst status and latest
  timestamp in a single O(n) loop instead of sorting O(n log n) + reduce.
- **Why:** Cleaner algorithm; avoids array copy + sort for a simple max-find.
- **Risk:** Very low. Pure algorithm change with identical output.
- **Revert:** Restore the `[...rows].sort(...)` + `.reduce(...)` version.

### 6. BuildManifestPackage.ps1 — Single-pass regex replacement (~line 120)
- **What changed:** Replaced the nested `foreach ($key in $envVars.Keys)`
  loop with a single `[regex]::Replace` callback that matches all `{{KEY}}`
  tokens in one pass and looks up the value from `$envVars`.
- **Why:** Reduced from O(files × vars) regex operations to O(files × tokens).
  Also consolidated the `WORKLOAD_ID` alias and `MANIFEST_FOLDER` handling
  into the same callback.
- **Risk:** Low. Build-time only; the replacement logic is equivalent. If a
  build produces incorrect manifests, this is the first place to check.
- **Revert:** Restore the `foreach ($key in $envVars.Keys) { ... }` loop plus
  the separate `WORKLOAD_ID` and `MANIFEST_FOLDER` replacement blocks.

### 7. orchestratorNotebook.py — Removed dead code at end of file (line 211-213)
- **What changed:** Removed 3 lines that re-imported `mssparkutils` and called
  `mssparkutils.fs.ls("Files/3. Clients")` unconditionally at the bottom of
  the orchestrator script.
- **Why:** This was leftover debug code that ran after every successful
  completion, importing a module already imported at the top, and would
  crash in non-Fabric environments.
- **Risk:** None. The code was unreachable after the `raise RuntimeError`
  error path, and only produced a debug print on success.
- **Revert:** Re-add the 3 lines at the bottom of the file.

### 8. Shared `Result<T, E>` type — New file + import updates
- **What changed:** Created `Workload/app/types/result.ts` with the shared
  `Result<T, E>` type. Updated imports in:
  - `clients/fabricJobApi.ts`
  - `clients/spClient.ts`
  - `utils/teamsNotify.ts`
  - `utils/reportRefresh.ts`
  - `hooks/useIsOperator.ts`
- **Why:** The identical type was duplicated in 4+ files. Single source of
  truth makes future changes (e.g., adding a `warnings` field) one-file edits.
- **Risk:** Low. All imports verified with zero TypeScript compile errors.
- **Revert:** Delete `types/result.ts`, re-add the local `Result` type alias
  in each of the 5 files listed above.

### 9. spClient.ts — Stripped debug logging from `graphFetch()` (~line 96)
- **What changed:** Removed `console.log` with emoji for every Graph request
  and response, and `console.error` with emoji on failures.
- **Why:** Reduced console noise; error messages are still thrown and caught
  by callers who display them in the UI.
- **Risk:** Very low. Errors are still propagated via `throw new Error(...)`.
- **Revert:** Re-add the three `console.log`/`console.error` lines in
  `graphFetch()`.

---

## Deferred Changes (not applied — higher risk)

### A. logWriter.py — Replace DataFrame append with SQL INSERT
- **Why deferred:** Changing the write mechanism from `spark.createDataFrame` +
  `.saveAsTable()` to raw `spark.sql(INSERT INTO ...)` would be a significant
  behavior change. While faster, f-string SQL could have edge cases with
  special characters in error messages.
- **Apply when:** After adding parameterized query support or when Spark
  structured streaming is available for the log table.

### B. fabricJobApi.ts — Token refresh during long polls
- **Why deferred:** `waitForJobCompletion()` currently accepts a static
  `accessToken` string. Changing the signature to accept a token-refresh
  callback would require updating all callers and the lifecycle monitoring
  pattern.
- **Apply when:** When jobs start exceeding the AAD token lifetime (~60 min),
  or when a centralized token-refresh hook is available.
