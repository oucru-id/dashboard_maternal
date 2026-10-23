-- Schedule only after the High-Risk V3 refresh succeeds.
-- Idempotent: rerunning a date replaces exactly that date/dimension combination.

CREATE TABLE IF NOT EXISTS `stellar-orb-451904-d9.maternal_high_risk.t_high_risk_daily_snapshot` (
  snapshot_date DATE NOT NULL,
  refresh_timestamp TIMESTAMP NOT NULL,
  monitoring_group STRING NOT NULL,
  facility_name STRING NOT NULL,
  episode_count INT64 NOT NULL,
  high_risk_evidence_count INT64 NOT NULL,
  review_required_count INT64 NOT NULL,
  critical_history_count INT64 NOT NULL,
  outcome_confirmation_count INT64 NOT NULL
)
PARTITION BY snapshot_date
CLUSTER BY monitoring_group, facility_name
OPTIONS(description='Daily aggregate snapshots; no patient identifiers');

DECLARE run_date DATE DEFAULT CURRENT_DATE('Asia/Jakarta');

MERGE `stellar-orb-451904-d9.maternal_high_risk.t_high_risk_daily_snapshot` target
USING (
  SELECT
    run_date AS snapshot_date,
    CURRENT_TIMESTAMP() AS refresh_timestamp,
    dashboard_monitoring_group AS monitoring_group,
    COALESCE(NULLIF(TRIM(faskes_anc), ''), 'Fasilitas belum tercatat') AS facility_name,
    COUNT(*) AS episode_count,
    COUNTIF(v3_combined_specific_evidence) AS high_risk_evidence_count,
    COUNTIF(v3_review_required_final) AS review_required_count,
    COUNTIF(ever_critical_screening_signal) AS critical_history_count,
    COUNTIF(dashboard_monitoring_group IN (
      '02_RECENTLY_PAST_HPL', '03_LONG_OVERDUE_OUTCOME_MISSING'
    )) AS outcome_confirmation_count
  FROM `stellar-orb-451904-d9.maternal_high_risk.v_high_risk_dashboard_episode_v1`
  GROUP BY monitoring_group, facility_name
) source
ON target.snapshot_date = source.snapshot_date
AND target.monitoring_group = source.monitoring_group
AND target.facility_name = source.facility_name
WHEN MATCHED THEN UPDATE SET
  refresh_timestamp = source.refresh_timestamp,
  episode_count = source.episode_count,
  high_risk_evidence_count = source.high_risk_evidence_count,
  review_required_count = source.review_required_count,
  critical_history_count = source.critical_history_count,
  outcome_confirmation_count = source.outcome_confirmation_count
WHEN NOT MATCHED BY SOURCE AND target.snapshot_date = run_date THEN DELETE
WHEN NOT MATCHED THEN INSERT ROW;
