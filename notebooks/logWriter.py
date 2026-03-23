# =============================================================================
# logWriter.py
# ------------
# Microsoft Fabric – ITGC Analysis Launcher
#
# PURPOSE
# -------
# Utility module imported by orchestratorNotebook.py (and individual analysis
# notebooks) to append status rows to the Delta table  itgc_job_log  that
# lives in the default Fabric Lakehouse attached to the workspace.
#
# TABLE SCHEMA  (itgc_job_log)
# ----------------------------
#   job_id        STRING  – Fabric notebook job id.
#   client_name   STRING  – Short name derived from the SharePoint folder.
#   analysis      STRING  – Analysis key (e.g. "SA-Role").
#   status        STRING  – "pending" | "running" | "success" | "error".
#   message       STRING  – Human-readable status detail / error excerpt.
#   updated_at    TIMESTAMP – UTC timestamp of the row insert.
#
# USAGE
# -----
#   from logWriter import append_log_row, JobStatus
#
#   append_log_row(spark, job_id="abc123", client_name="AcmeCorp",
#                  analysis="SA-Role", status=JobStatus.RUNNING,
#                  message="Processing started.")
# =============================================================================

from __future__ import annotations

import datetime
from dataclasses import dataclass
from enum import Enum
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    # pyspark is only available inside Fabric; type hint only for IDE support.
    from pyspark.sql import SparkSession

# Delta table name – must exist in the default Lakehouse.
_LOG_TABLE = "itgc_job_log"

# DDL used to create the table if it doesn't exist yet.
_CREATE_TABLE_DDL = f"""
CREATE TABLE IF NOT EXISTS {_LOG_TABLE} (
    job_id      STRING        NOT NULL,
    client_name STRING        NOT NULL,
    analysis    STRING        NOT NULL,
    status      STRING        NOT NULL,
    message     STRING,
    updated_at  TIMESTAMP     NOT NULL
)
USING DELTA
PARTITIONED BY (status)
"""


class JobStatus(str, Enum):
    """Allowed values for the `status` column in itgc_job_log."""
    PENDING = "pending"
    RUNNING = "running"
    SUCCESS = "success"
    ERROR   = "error"


@dataclass
class LogRow:
    """In-memory representation of a single log row before writing to Delta."""
    job_id: str
    client_name: str
    analysis: str
    status: str
    message: str
    updated_at: datetime.datetime


# Module-level flag to avoid repeated DDL calls within the same Spark session.
_table_created = False


def _ensure_table_exists(spark: "SparkSession") -> None:
    """
    Idempotently create itgc_job_log if it is absent.
    Uses a module-level flag so the DDL is only executed once per session
    instead of on every append call.
    """
    global _table_created
    if _table_created:
        return
    spark.sql(_CREATE_TABLE_DDL)
    _table_created = True


def append_log_row(
    spark: "SparkSession",
    job_id: str,
    client_name: str,
    analysis: str,
    status: "JobStatus | str",
    message: str = "",
) -> None:
    """
    Append a single status row to itgc_job_log.

    Parameters
    ----------
    spark        : Active SparkSession.
    job_id       : Fabric notebook job id (from mssparkutils.runtime.context).
    client_name  : Short client name derived from the SharePoint folder URL.
    analysis     : Analysis key (e.g. "SA-Role").
    status       : JobStatus enum value or plain string.
    message      : Optional human-readable detail or error excerpt (≤ 4000 chars).
    """
    if spark is None:
        # Graceful no-op in pure Python unit tests where Spark is unavailable.
        print(
            f"[logWriter] (no-op in test) {job_id} | {analysis} | {status} | {message[:80]}"
        )
        return

    # Ensure the Delta table exists before first write.
    _ensure_table_exists(spark)

    now_utc = datetime.datetime.utcnow()

    row = LogRow(
        job_id=job_id,
        client_name=client_name,
        analysis=analysis,
        status=str(status.value if isinstance(status, JobStatus) else status),
        message=(message or "")[:4000],
        updated_at=now_utc,
    )

    # Build a single-row DataFrame and append it to the Delta table.
    df = spark.createDataFrame([row.__dict__])

    (
        df.write
          .format("delta")
          .mode("append")
          .saveAsTable(_LOG_TABLE)
    )

    print(
        f"[logWriter] Appended: job={row.job_id[:8]}… | {row.analysis} | "
        f"{row.status} | {row.message[:60]}"
    )


def get_log_rows(
    spark: "SparkSession",
    job_id: str | None = None,
) -> list[dict]:
    """
    Read log rows from the Delta table.  Optionally filter by job_id.
    Returns a list of dicts suitable for JSON serialisation.

    Used by the workload backend API to serve HistoryPage and the live
    log viewer in RunPage.
    """
    if spark is None:
        return []

    _ensure_table_exists(spark)

    df = spark.table(_LOG_TABLE)
    if job_id:
        df = df.filter(df.job_id == job_id)

    df = df.orderBy("updated_at")
    return [row.asDict() for row in df.collect()]
