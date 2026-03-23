# ITGC Analysis Launcher

ITGC Analysis Launcher is a Fabric custom item used to run SAP ITGC analyses from a client SharePoint folder and track run status/history inside Fabric.

## What This Item Does

1. Loads client folders from SharePoint through Microsoft Graph.
2. Validates required files before execution:
   - AGR_1251.xlsx
   - AGR_USERS.xlsx
   - USR02.xlsx
3. Validates required worksheet columns in those files (downloaded and parsed in-browser via ExcelJS).
4. Lets an operator start a Fabric notebook run with selected analyses.
5. Shows live run status via Fabric Job API polling.
6. Shows aggregated historical runs in the History page.
7. Optionally sends Teams start/finish messages and triggers dataset refresh after successful completion.

## Architecture

### Three-Notebook Design

The frontend submits a single Fabric notebook job to the **orchestrator notebook** (`orchestratorNotebook.py`). The orchestrator then calls two child notebooks sequentially:

1. **orchestratorNotebook.py** — receives `client_folder_url` + `analyses[]` from the frontend, coordinates execution, logs to Delta table, handles Teams notifications and dataset refresh.
2. **00_ITGC_IMPORTS** — imports raw SAP data from the client folder.
3. **01_ITGC_Calculations** — runs the actual ITGC analysis calculations.

### Frontend Layers

- **Editor shell**: `ItgcAnalysisLauncherEditor.tsx` — owns item load/save and view routing (Empty, Run, History).
- **Business pages**:
  - `pages/RunPage.tsx` — folder selection, file validation, analysis checkboxes, job submission, log viewer.
  - `pages/HistoryPage.tsx` — aggregated historical run grid with filters.
- **API clients**:
  - `clients/spClient.ts` — Graph API calls for SharePoint folder/file operations and XLSX validation.
  - `clients/fabricJobApi.ts` — Fabric Notebook Job API for submission, status polling, and log retrieval.
- **Security hook**: `hooks/useIsOperator.ts` — AAD group membership check.
- **Integrations**:
  - `utils/teamsNotify.ts` — Teams incoming webhook notifications.
  - `utils/reportRefresh.ts` — Fabric dataset refresh.

### Runtime Flow

1. User opens item editor.
2. Operator check runs through Graph membership endpoint.
3. Run page loads SharePoint folders from configured `SP_SITE_ID`.
4. User selects a client folder.
5. File validation runs (presence, size, workbook schema via ExcelJS).
6. If valid, user selects analyses and starts processing.
7. Frontend submits notebook job to Fabric with parameters: `client_folder_url`, `analyses`.
8. Orchestrator notebook executes imports → calculations.
9. Status is polled via Fabric Job API; log viewer shows placeholder until backend endpoint is implemented.
10. History page reads and groups job logs by job ID.

## Required Environment Variables

| Variable | Purpose | Required |
|---|---|---|
| FABRIC_WORKSPACE_ID | Target Fabric workspace GUID | Yes |
| ITGC_ORCHESTRATOR_NOTEBOOK_ID | Orchestrator notebook item ID | Yes |
| FRONTEND_APPID | Entra app ID for frontend auth | Yes |
| SP_SITE_ID | SharePoint site ID for Graph calls | Yes |
| BDO_OPERATORS_GROUP_ID | Operator security group ID | Yes |
| TEAMS_WEBHOOK_URL | Teams incoming webhook URL | No (leave empty to disable) |
| DATASET_ID | Dataset ID to refresh on success | No (leave empty to skip) |
| ITEM_NAMES | Comma-separated item names for build | Yes (for build) |

All env vars must be declared in the webpack DefinePlugin (see `webpack.config.js`) to be available at runtime in the browser bundle.

## Known Limitations (v0.1)

- **Log viewer**: The `getJobLogRows` endpoint is a placeholder — there is no workload backend to query the Delta table yet. The log panel shows "Waiting for log entries…" during runs. Job submission and status polling work correctly.
- **History page**: Depends on the same log endpoint. Will show empty until the backend is implemented.

## Development Commands

```bash
npm install
npm run test:coverage
npm run build:test
```

## Code Organization

1. UI state and behavior stay in page components.
2. External API calls stay in dedicated client/util modules.
3. Item definition remains minimal and persistence-focused.
4. Security check is isolated in a hook.
5. Run orchestration and monitoring are separated from UI rendering.
6. All styling uses Fluent UI `makeStyles()` — no external CSS/SCSS files.
