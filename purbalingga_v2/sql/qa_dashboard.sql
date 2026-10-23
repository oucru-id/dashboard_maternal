-- Read-only dashboard acceptance checks. Each ASSERT must pass.

ASSERT (
  SELECT COUNT(*) = COUNT(DISTINCT pregnancy_episode_id)
  FROM `stellar-orb-451904-d9.maternal_high_risk.v_high_risk_dashboard_episode_v1`
) AS 'QA_FAIL: dashboard base is not one row per pregnancy episode';

ASSERT (
  SELECT COUNT(*) = COUNTIF(dashboard_monitoring_group IN (
    '01_POTENTIAL_ONGOING', '02_RECENTLY_PAST_HPL',
    '03_LONG_OVERDUE_OUTCOME_MISSING', '04_HISTORICAL_OUTCOME',
    '05_DATING_DATA_INCOMPLETE'
  ))
  FROM `stellar-orb-451904-d9.maternal_high_risk.v_high_risk_dashboard_episode_v1`
) AS 'QA_FAIL: missing or unexpected monitoring group';

ASSERT (
  SELECT COUNT(*) = COUNT(DISTINCT pregnancy_episode_id)
  FROM `stellar-orb-451904-d9.maternal_high_risk.v_hr_dashboard_bnba_v1`
) AS 'QA_FAIL: BNBA view duplicates pregnancy episodes';

ASSERT (
  SELECT COUNT(*) = (
    SELECT COUNT(*)
    FROM `stellar-orb-451904-d9.maternal_high_risk.v_high_risk_dashboard_episode_v1`
  )
  FROM `stellar-orb-451904-d9.maternal_high_risk.v_hr_dashboard_bnba_v1`
) AS 'QA_FAIL: BNBA membership differs from dashboard source';

ASSERT (
  SELECT COUNTIF(v3_no_linked_anc_data_gap AND linked_anc_source_encounters != 0) = 0
  FROM `stellar-orb-451904-d9.maternal_high_risk.v_hr_dashboard_bnba_v1`
) AS 'QA_FAIL: no-ANC flag conflicts with linked ANC count';

-- Non-blocking comparison with the 23 Oct 2026 historical baseline.
SELECT
  CURRENT_DATE('Asia/Jakarta') AS qa_run_date,
  MAX(dashboard_as_of_date) AS dashboard_as_of_date,
  COUNT(*) AS total_episodes,
  COUNTIF(v3_combined_specific_evidence) AS high_risk_evidence,
  COUNTIF(v3_review_required_final) AS review_required,
  COUNTIF(ever_critical_screening_signal) AS critical_history,
  COUNTIF(v3_no_linked_anc_data_gap) AS no_linked_anc,
  COUNTIF(v3_has_suspect_coding) AS suspect_coding,
  COUNT(*) - 43582 AS delta_total_from_2026_10_23,
  COUNTIF(v3_combined_specific_evidence) - 11928 AS delta_risk_from_2026_10_23,
  COUNTIF(v3_review_required_final) - 14293 AS delta_review_from_2026_10_23
FROM `stellar-orb-451904-d9.maternal_high_risk.v_high_risk_dashboard_episode_v1`;

SELECT dashboard_monitoring_group, COUNT(*) AS episode_count
FROM `stellar-orb-451904-d9.maternal_high_risk.v_high_risk_dashboard_episode_v1`
GROUP BY dashboard_monitoring_group
ORDER BY dashboard_monitoring_group;

WITH historical_baseline AS (
  SELECT * FROM UNNEST([
    STRUCT('01_POTENTIAL_ONGOING' AS monitoring_group, 6124 AS baseline_episode_count),
    ('02_RECENTLY_PAST_HPL', 1118),
    ('03_LONG_OVERDUE_OUTCOME_MISSING', 12369),
    ('04_HISTORICAL_OUTCOME', 16547),
    ('05_DATING_DATA_INCOMPLETE', 7424)
  ])
), current_counts AS (
  SELECT dashboard_monitoring_group AS monitoring_group, COUNT(*) AS current_episode_count
  FROM `stellar-orb-451904-d9.maternal_high_risk.v_high_risk_dashboard_episode_v1`
  GROUP BY monitoring_group
)
SELECT b.monitoring_group, b.baseline_episode_count,
  COALESCE(c.current_episode_count, 0) AS current_episode_count,
  COALESCE(c.current_episode_count, 0) - b.baseline_episode_count AS delta_from_2026_10_23
FROM historical_baseline b
LEFT JOIN current_counts c USING(monitoring_group)
ORDER BY monitoring_group;
