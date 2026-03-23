# ITGC Project Work Log

Purpose: maintain a durable history of what changed, why it changed, and what remains open.

How to use this log:
- Add one new section per day (or per work session)
- Include config/script/notebook changes with file paths
- Record blockers, decisions, and follow-up actions
- Keep entries concise and factual

Quick append command:
- `scripts/Run/AddWorkLogEntry.ps1 -SessionTitle "Short title" -Completed "..." -Decisions "..." -ActiveBlockers "..." -NextActions "..."`
- Use `-DryRun` to preview without writing.

## 2026-03-13

### Completed
- Reworked orchestrator and notebook flow to use proper notebook-run orchestration pattern.
- Fixed imports notebook bug where `get_usr02_data()` returned wrong variable.
- Added flexible path behavior in imports notebook so rulebook and client/lakehouse paths can be split by environment.
- Updated dev setup to support local CloudFrontend workflow with DevServer and DevGateway.
- Built frontend test bundle successfully.
- Fixed manifest package build pipeline issues on Windows:
  - Correct OS detection in `scripts/Build/BuildManifestPackage.ps1`
  - Fixed manifest nuspec path handling and variable replacement behavior
  - Switched manifest package file patterns to relative paths in `Workload/Manifest/ManifestPackage.nuspec`
- Generated manifest artifacts:
  - `build/Manifest/ItgcAnalysisLauncher.1.0.0-dev.nupkg`
  - `release/ItgcAnalysisLauncher.1.0.0-test.nupkg`
- Created missing env files and aligned values:
  - `Workload/.env.dev`
  - `Workload/.env.prod`
- Added `CLIENT_SHAREPOINT_FOLDER` variable in:
  - `Workload/.env.dev`
  - `Workload/.env.test`
- Updated orchestrator parameter forwarding to pass `CLIENT_SHAREPOINT_FOLDER` and `LAKEHOUSE_PATH` into runtime notebooks:
  - `notebooks/00_ITGC_Orchestrator.py`
  - `notebooks/orchestratorNotebook.py`
- Updated ITGC workflow documentation in `README.md`.

### Decisions
- Keep rulebook and shared templates read-only from original source paths.
- Move client input/output and lakehouse writes to dev-specific paths.
- Prefer explicit orchestrator parameter passing over notebook hardcoded defaults.

### Active Blockers
- DevGateway registration currently blocked by Fabric tenant setting:
  - `FeatureNotAvailable (HTTP 403)`
  - Requires tenant admin to enable Fabric developer features for workload development.

### Next Actions
- After tenant feature enablement, re-run:
  - `scripts/Run/StartDevGateway.ps1 -InteractiveLogin $true`
- Validate item appears in Fabric New Item list.
- Run one end-to-end analysis through item UI and verify notebook outputs in dev lakehouse.


### Session 14:07 - Final validation and test round

#### Completed
- Ran frontend tests (23/23 pass)
- Ran webpack build:test successfully
- Reworked Python tests into executable orchestrator smoke tests (5/5 pass)
- Removed duplicate success log line in both orchestrator notebook sources
- Patched lingering return agr_users bug in active Downloads imports notebook copy

#### Decisions
- Keep Python tests focused on wiring/smoke checks for Fabric notebooks in local env

#### Active Blockers
- DevGateway registration still blocked by Fabric tenant FeatureNotAvailable 403

#### Next Actions
- Retry StartDevGateway after tenant developer features are enabled

## Entry Template

## YYYY-MM-DD

### Completed
- 

### Decisions
- 

### Active Blockers
- 

### Next Actions
- 

