-- Run before reporting_views.sql. Returns every required column that is missing
-- or whose current BigQuery data type differs from the expected contract.

WITH expected AS (
  SELECT 'maternal_high_risk' dataset_name, 'v_high_risk_dashboard_episode_v1' table_name, column_name, expected_type
  FROM UNNEST([
    STRUCT('pregnancy_episode_id' AS column_name, 'STRING' AS expected_type),
    ('nama_ibu','STRING'), ('nik_clean','STRING'), ('faskes_anc','STRING'), ('desakel','STRING'),
    ('hpht','DATE'), ('hpl','DATE'), ('last_anc_date','DATE'), ('outcome_status','STRING'),
    ('dashboard_monitoring_group','STRING'), ('dashboard_pregnancy_status','STRING'),
    ('v3_integrated_status','STRING'), ('v3_combined_specific_evidence','BOOL'),
    ('v3_has_specific_diagnosis','BOOL'), ('v3_has_suspect_coding','BOOL'),
    ('v3_review_required_final','BOOL'), ('v3_review_reason_codes','ARRAY<STRING>'),
    ('v3_review_priority_group','STRING'), ('ever_high_risk_evidence','BOOL'),
    ('latest_high_risk_evidence','BOOL'), ('ever_critical_screening_signal','BOOL'),
    ('has_latest_evidence_conflict','BOOL'), ('recorded_anc_dates','INT64'),
    ('linked_anc_source_encounters','INT64'), ('ever_risk_factors','ARRAY<STRING>'),
    ('latest_supported_risk_factors','ARRAY<STRING>'), ('v3_specific_diagnoses','ARRAY<STRING>'),
    ('dashboard_as_of_date','DATE'), ('published_at','TIMESTAMP')
  ])
  UNION ALL
  SELECT 'maternal_12t', 't_visit_clinical', column_name, expected_type
  FROM UNNEST([
    STRUCT('linked_episode_key' AS column_name, 'STRING' AS expected_type),
    ('visit_record_key','STRING'), ('visit_date','DATE'), ('is_auto_linked','BOOL'),
    ('Sumber_Data','STRING'), ('puskesmas_name','STRING'), ('linkage_status','STRING'),
    ('height_cm','FLOAT64'), ('lila_cm','FLOAT64'), ('sbp_mmhg','FLOAT64'), ('dbp_mmhg','FLOAT64'),
    ('hb_anc_g_dl','FLOAT64'), ('hb_lab_g_dl','FLOAT64'), ('bp_status','STRING'),
    ('lila_status','STRING'), ('hb_status','STRING'), ('hiv_status','STRING'),
    ('hepb_status','STRING'), ('sifilis_status','STRING')
  ])
), actual AS (
  SELECT 'maternal_high_risk' dataset_name, table_name, column_name, data_type
  FROM `stellar-orb-451904-d9.maternal_high_risk.INFORMATION_SCHEMA.COLUMNS`
  WHERE table_name='v_high_risk_dashboard_episode_v1'
  UNION ALL
  SELECT 'maternal_12t', table_name, column_name, data_type
  FROM `stellar-orb-451904-d9.maternal_12t.INFORMATION_SCHEMA.COLUMNS`
  WHERE table_name='t_visit_clinical'
)
SELECT e.*, a.data_type AS actual_type,
  IF(a.column_name IS NULL, 'MISSING', IF(a.data_type != e.expected_type, 'TYPE_MISMATCH', 'PASS')) AS audit_status
FROM expected e
LEFT JOIN actual a USING(dataset_name, table_name, column_name)
WHERE a.column_name IS NULL OR a.data_type != e.expected_type
ORDER BY dataset_name, table_name, column_name;

