# =============================================================================
# orchestratorNotebook.py
# -----------------------
# Microsoft Fabric – ITGC Analysis Launcher
#
# PURPOSE
# -------
# Receives a run request (client_folder_url, analyses[]) from the Fabric
# Notebook Job API, iterates over the requested analysis types, and calls
# 01_ITGC_Calculations for each one via mssparkutils.notebook.run().
#
# PARAMETERS (injected by Fabric Job API – see fabricJobApi.ts)
# ----------
#   client_folder_url : str  – SharePoint folder URL of the client data.
#                              The last path segment is used as CLIENT name.
#   analyses          : str  – JSON-encoded list of analysis keys to run,
#                              e.g. '["SA-Role","SA-User","SOD-Role","SOD-User"]'
#
# HOW ANALYSIS KEYS MAP TO NOTEBOOK PARAMETERS
# ---------------------------------------------
#   "SOD-Role"  →  RISK_TYPE="SOD",  ANALYSIS_TYPE="Role"
#   "SA-User"   →  RISK_TYPE="SA",   ANALYSIS_TYPE="User"
#
# The orchestrator calls 01_ITGC_Calculations via mssparkutils.notebook.run()
# passing RISK_TYPE, ANALYSIS_TYPE, CLIENT, and RULEBOOK_NAME as parameters.
# 01_ITGC_Calculations then uses %run to execute 00_ITGC_Imports in the same
# kernel session, inheriting those parameter variables.
#
# OUTPUTS
# -------
#   Appends status rows to Delta table  itgc_job_log  via logWriter.py.
#
# ENVIRONMENT (optional)
# -----------
#   TEAMS_WEBHOOK_URL        – Teams incoming webhook for notifications
#   DATASET_ID               – Fabric dataset ID for refresh on completion
#   CALC_TIMEOUT_SECONDS     – Timeout per analysis run (default: 1800s)
#   RULEBOOK_NAME            – Override default rulebook filename
# =============================================================================

# --- PARAMETERS ---
# Specify the client folder to process (e.g. "MOCKCLIENT").
CLIENT = ""  # e.g. "MOCKCLIENT"
analyses = ["SOD-Role"]  # Example default. Supply one or more analysis keys.



import json
import os
import traceback
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError

# Fabric / Spark runtime imports
try:
    from pyspark.sql import SparkSession
    spark = SparkSession.builder.getOrCreate()
except ImportError:
    spark = None  # unit-test shim

try:
    from notebookutils import mssparkutils  # type: ignore
except ImportError:
    mssparkutils = None  # unit-test / local-run shim

# Import the log writer utility
try:
    from logWriter import append_log_row, JobStatus
except ImportError:
    import sys
    sys.path.insert(0, "/lakehouse/default/Files/scripts")
    from logWriter import append_log_row, JobStatus  # noqa: E402

# -----------------------------------------------------------------------------
# Helper utilities
# -----------------------------------------------------------------------------
def _parse_analysis_key(key: str) -> tuple[str, str]:
    """
    Parse "SOD-Role" → ("SOD", "Role").
    Raises ValueError if format is invalid.
    """
    parts = key.strip().split("-", 1)
    if len(parts) != 2:
        raise ValueError(
            f"Invalid analysis key '{key}'. Expected 'RISK_TYPE-ANALYSIS_TYPE' "
            f"(e.g. 'SOD-Role', 'SA-User')."
        )
    risk_type, analysis_type = parts[0].upper(), parts[1]
    allowed_risk = {"SA", "SOD"}
    allowed_analysis = {"Role", "User"}
    if risk_type not in allowed_risk:
        raise ValueError(f"Unsupported RISK_TYPE '{risk_type}'. Allowed: {sorted(allowed_risk)}")
    if analysis_type not in allowed_analysis:
        raise ValueError(f"Unsupported ANALYSIS_TYPE '{analysis_type}'. Allowed: {sorted(allowed_analysis)}")
    return risk_type, analysis_type


def _send_teams_notification(
    webhook_url: str, title: str, summary: str, facts: dict[str, str]
) -> None:
    """Send a minimal adaptive card to Teams. Non-blocking on failure."""
    if not webhook_url:
        print("[orchestrator] TEAMS_WEBHOOK_URL not set; skipping notification.")
        return

    card_body = {
        "type": "message",
        "attachments": [{
            "contentType": "application/vnd.microsoft.card.adaptive",
            "content": {
                "$schema": "http://adaptivecards.io/schemas/adaptive-card.json",
                "type": "AdaptiveCard",
                "version": "1.4",
                "body": [
                    {"type": "TextBlock", "text": title, "weight": "Bolder", "size": "Medium"},
                    {"type": "TextBlock", "text": summary, "wrap": True},
                    {"type": "FactSet", "facts": [{"name": k, "value": v} for k, v in facts.items()]},
                ],
            },
        }],
    }

    payload = json.dumps(card_body).encode("utf-8")
    req = Request(webhook_url, data=payload, headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urlopen(req, timeout=30) as resp:
            print(f"[orchestrator] Teams notification sent ({resp.status}).")
    except (HTTPError, URLError, TimeoutError) as err:
        print(f"[orchestrator] Teams notification failed: {err}")

# -----------------------------------------------------------------------------
# 1.  Read notebook parameters
# -----------------------------------------------------------------------------
# Fabric Job API injects parameters as Python variables in the parameter cell.
# For manual/test runs, fall back to environment variables.
try:
    CLIENT  # injected by Fabric
except NameError:
    CLIENT = os.environ.get("CLIENT", "")

try:
    analyses_raw = analyses  # injected as 'analyses', from parameters
except NameError:
    analyses_raw = os.environ.get("analyses", "[]")

# If the Job API passed `analyses` as a string, keep it; if already a list, use as is.
if isinstance(analyses_raw, list):
    analyses = analyses_raw
else:
    try:
        analyses = json.loads(analyses_raw)
    except json.JSONDecodeError as exc:
        raise ValueError(f"'analyses' is not valid JSON: {analyses_raw!r}") from exc

if not CLIENT:
    raise ValueError("Parameter 'CLIENT' is required but was not provided.")
if not analyses:
    raise ValueError("Parameter 'analyses' must contain at least one analysis key.")

# Derived values
client_name: str = CLIENT
teams_webhook_url: str = os.environ.get("TEAMS_WEBHOOK_URL", "")
dataset_id: str = os.environ.get("DATASET_ID", "")

# Job id from Fabric runtime context
try:
    job_id: str = mssparkutils.runtime.context.get("currentRunId", "local-run")
except Exception:
    job_id = os.environ.get("ITGC_JOB_ID", "local-run")

print(f"[orchestrator] job_id        = {job_id}")
print(f"[orchestrator] client_name   = {client_name}")
print(f"[orchestrator] analyses      = {analyses}")

_send_teams_notification(
    teams_webhook_url,
    title="ITGC Analysis Launcher",
    summary="Notebook run started.",
    facts={"Job ID": job_id, "Client": client_name, "Analyses": ", ".join(analyses)},
)

# -----------------------------------------------------------------------------
# 2.  Run loop — call 01_ITGC_Calculations for each analysis
# -----------------------------------------------------------------------------
# The calculation notebook name as it appears in the Fabric workspace.
CALC_NOTEBOOK_NAME = "01_ITGC_Calculations"
CALC_TIMEOUT_SECONDS = int(os.environ.get("CALC_TIMEOUT_SECONDS", "1800"))
DEFAULT_RULEBOOK_NAME = os.environ.get("RULEBOOK_NAME", "BDO Updated Rulebook_0512.xlsx")

overall_success = True

for analysis_key in analyses:
    print(f"\n[orchestrator] {'=' * 60}")
    print(f"[orchestrator]  Starting: {analysis_key}")
    print(f"[orchestrator] {'=' * 60}")

    append_log_row(
        spark=spark, job_id=job_id, client_name=client_name,
        analysis=analysis_key, status=JobStatus.RUNNING, message="Analysis started.",
    )

    try:
        risk_type, analysis_type = _parse_analysis_key(analysis_key)
    except ValueError as ve:
        msg = str(ve)
        print(f"[orchestrator] ERROR: {msg}")
        append_log_row(
            spark=spark, job_id=job_id, client_name=client_name,
            analysis=analysis_key, status=JobStatus.ERROR, message=msg,
        )
        overall_success = False
        continue

    calc_params = {
        "RISK_TYPE": risk_type,
        "ANALYSIS_TYPE": analysis_type,
        "CLIENT": client_name,
        "RULEBOOK_NAME": DEFAULT_RULEBOOK_NAME,
    }

    print(f"[orchestrator] Calling {CALC_NOTEBOOK_NAME} with: {calc_params}")

    try:
        if mssparkutils is None:
            print(f"[orchestrator] (test mode) Skipping notebook call for {analysis_key}")
        else:
            mssparkutils.notebook.run(CALC_NOTEBOOK_NAME, CALC_TIMEOUT_SECONDS, calc_params)

        print(f"[orchestrator] ✓ {analysis_key} completed.")
        append_log_row(
            spark=spark, job_id=job_id, client_name=client_name,
            analysis=analysis_key, status=JobStatus.SUCCESS,
            message="Analysis completed successfully.",
        )

    except Exception:  # noqa: BLE001
        tb = traceback.format_exc()
        print(f"[orchestrator] ✗ {analysis_key} FAILED:\n{tb}")
        append_log_row(
            spark=spark, job_id=job_id, client_name=client_name,
            analysis=analysis_key, status=JobStatus.ERROR, message=tb[:2000],
        )
        overall_success = False

# -----------------------------------------------------------------------------
# 3.  Exit
# -----------------------------------------------------------------------------
if not overall_success:
    _send_teams_notification(
        teams_webhook_url,
        title="ITGC Analysis Launcher",
        summary="Notebook run finished with errors.",
        facts={"Job ID": job_id, "Client": client_name, "Status": "Failed"},
    )
    print("\n[orchestrator] One or more analyses failed. See log for details.")
    raise RuntimeError("ITGC orchestrator: one or more analyses reported errors.")

# Optional: trigger dataset refresh on full success
if dataset_id and mssparkutils:
    try:
        token = mssparkutils.credentials.getToken("https://api.fabric.microsoft.com")
        ws_id = mssparkutils.env.getWorkspaceId()
        refresh_url = f"https://api.fabric.microsoft.com/v1/workspaces/{ws_id}/datasets/{dataset_id}/refreshes"
        body = json.dumps({"notifyOption": "NoNotification"}).encode("utf-8")
        req = Request(
            refresh_url, data=body,
            headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
            method="POST",
        )
        with urlopen(req, timeout=30) as resp:
            print(f"[orchestrator] Dataset refresh requested (status={resp.status}).")
    except Exception as err:
        print(f"[orchestrator] Dataset refresh failed (non-blocking): {err}")

_send_teams_notification(
    teams_webhook_url,
    title="ITGC Analysis Launcher",
    summary="All analyses completed successfully.",
    facts={"Job ID": job_id, "Client": client_name, "Status": "Success"},
)

print("\n[orchestrator] All analyses completed successfully.")