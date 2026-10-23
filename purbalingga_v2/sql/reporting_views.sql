-- MATNEO Purbalingga: reporting layer.
-- Safe to re-run. These views never mutate High-Risk V3 or maternal_12t.
-- Standard SQL; run in project stellar-orb-451904-d9.

CREATE SCHEMA IF NOT EXISTS `stellar-orb-451904-d9.maternal_high_risk`
OPTIONS(description='Purbalingga maternal high-risk monitoring and review');

CREATE OR REPLACE VIEW `stellar-orb-451904-d9.maternal_high_risk.v_hr_dashboard_kpi_v1` AS
SELECT
  pregnancy_episode_id,
  faskes_anc AS facility_name,
  desakel AS village_name,
  hpht,
  hpl,
  last_anc_date,
  dashboard_monitoring_group,
  dashboard_pregnancy_status,
  v3_integrated_status,
  v3_combined_specific_evidence,
  latest_high_risk_evidence,
  v3_has_specific_diagnosis,
  v3_review_required_final,
  ever_critical_screening_signal,
  v3_no_linked_anc_data_gap,
  v3_has_suspect_coding,
  has_latest_evidence_conflict,
  risk_monitoring_candidate,
  critical_history_monitoring_candidate,
  outcome_status,
  dashboard_as_of_date,
  published_at
FROM `stellar-orb-451904-d9.maternal_high_risk.v_high_risk_dashboard_episode_v1`;

CREATE OR REPLACE VIEW `stellar-orb-451904-d9.maternal_high_risk.v_hr_dashboard_facility_v1` AS
SELECT
  COALESCE(NULLIF(TRIM(faskes_anc), ''), 'Fasilitas belum tercatat') AS facility_name,
  COUNT(*) AS episode_count,
  COUNTIF(dashboard_monitoring_group = '01_POTENTIAL_ONGOING') AS potential_ongoing_count,
  COUNTIF(v3_combined_specific_evidence) AS high_risk_evidence_count,
  SAFE_DIVIDE(COUNTIF(v3_combined_specific_evidence), COUNT(*)) AS high_risk_evidence_rate,
  COUNTIF(latest_high_risk_evidence) AS latest_screening_risk_count,
  COUNTIF(ever_critical_screening_signal) AS critical_history_count,
  COUNTIF(v3_review_required_final) AS review_required_count,
  COUNTIF(v3_no_linked_anc_data_gap) AS no_linked_anc_count,
  COUNTIF(dashboard_monitoring_group IN (
    '02_RECENTLY_PAST_HPL', '03_LONG_OVERDUE_OUTCOME_MISSING'
  )) AS outcome_confirmation_count,
  MAX(published_at) AS source_published_at
FROM `stellar-orb-451904-d9.maternal_high_risk.v_high_risk_dashboard_episode_v1`
GROUP BY facility_name;

CREATE OR REPLACE VIEW `stellar-orb-451904-d9.maternal_high_risk.v_hr_dashboard_village_v1` AS
SELECT
  COALESCE(NULLIF(TRIM(faskes_anc), ''), 'Fasilitas belum tercatat') AS facility_name,
  COALESCE(NULLIF(TRIM(desakel), ''), 'Desa/kelurahan belum tercatat') AS village_name,
  COUNT(*) AS episode_count,
  COUNTIF(dashboard_monitoring_group = '01_POTENTIAL_ONGOING') AS potential_ongoing_count,
  COUNTIF(v3_combined_specific_evidence) AS high_risk_evidence_count,
  SAFE_DIVIDE(COUNTIF(v3_combined_specific_evidence), COUNT(*)) AS high_risk_evidence_rate,
  COUNTIF(latest_high_risk_evidence) AS latest_screening_risk_count,
  COUNTIF(ever_critical_screening_signal) AS critical_history_count,
  COUNTIF(v3_review_required_final) AS review_required_count,
  COUNTIF(v3_no_linked_anc_data_gap) AS no_linked_anc_count,
  COUNTIF(dashboard_monitoring_group IN (
    '02_RECENTLY_PAST_HPL', '03_LONG_OVERDUE_OUTCOME_MISSING'
  )) AS outcome_confirmation_count,
  MAX(published_at) AS source_published_at
FROM `stellar-orb-451904-d9.maternal_high_risk.v_high_risk_dashboard_episode_v1`
GROUP BY facility_name, village_name;

CREATE OR REPLACE VIEW `stellar-orb-451904-d9.maternal_high_risk.v_hr_dashboard_risk_factors_v1` AS
SELECT
  e.pregnancy_episode_id,
  e.faskes_anc AS facility_name,
  e.desakel AS village_name,
  e.hpht,
  e.last_anc_date,
  e.dashboard_monitoring_group,
  IF(factor_code = 'KEK_ANC', 'KEK', factor_code) AS factor_code,
  IF(factor_code = 'KEK_ANC', 'KEK', factor_code) IN UNNEST(e.latest_supported_risk_factors) AS is_latest_supported,
  factor_code IN UNNEST(e.ever_risk_factors) AS is_ever_recorded,
  e.dashboard_as_of_date,
  e.published_at
FROM `stellar-orb-451904-d9.maternal_high_risk.v_high_risk_dashboard_episode_v1` e
CROSS JOIN UNNEST(ARRAY(
  SELECT DISTINCT factor
  FROM UNNEST(ARRAY_CONCAT(e.ever_risk_factors, e.latest_supported_risk_factors)) factor
)) AS factor_code;

CREATE OR REPLACE VIEW `stellar-orb-451904-d9.maternal_high_risk.v_hr_dashboard_review_v1` AS
SELECT
  e.pregnancy_episode_id,
  e.faskes_anc AS facility_name,
  e.desakel AS village_name,
  e.hpht,
  e.hpl,
  e.last_anc_date,
  e.dashboard_monitoring_group,
  e.v3_review_priority_group,
  review_reason_code,
  e.ever_critical_screening_signal,
  e.has_latest_evidence_conflict,
  e.v3_has_specific_diagnosis,
  e.v3_has_suspect_coding,
  e.v3_no_linked_anc_data_gap,
  e.dashboard_as_of_date,
  e.published_at
FROM `stellar-orb-451904-d9.maternal_high_risk.v_high_risk_dashboard_episode_v1` e
CROSS JOIN UNNEST(ARRAY_CONCAT(
  e.v3_review_reason_codes,
  IF(e.v3_no_linked_anc_data_gap, ['ANC_DATA_GAP'], ARRAY<STRING>[])
)) AS review_reason_code
WHERE e.v3_review_required_final OR e.v3_no_linked_anc_data_gap;

CREATE OR REPLACE VIEW `stellar-orb-451904-d9.maternal_high_risk.v_hr_dashboard_outcome_v1` AS
SELECT
  pregnancy_episode_id,
  faskes_anc AS facility_name,
  desakel AS village_name,
  hpht,
  hpl,
  outcome_status,
  birth_outcome_date,
  dashboard_monitoring_group,
  dashboard_pregnancy_status,
  dashboard_monitoring_group IN (
    '02_RECENTLY_PAST_HPL', '03_LONG_OVERDUE_OUTCOME_MISSING'
  ) AS outcome_confirmation_required,
  dashboard_as_of_date,
  published_at
FROM `stellar-orb-451904-d9.maternal_high_risk.v_high_risk_dashboard_episode_v1`;

CREATE OR REPLACE VIEW `stellar-orb-451904-d9.maternal_high_risk.v_hr_dashboard_bnba_v1` AS
SELECT
  pregnancy_episode_id,
  nama_ibu AS maternal_name,
  nik_clean,
  phone_number,
  faskes_anc AS facility_name,
  desakel AS village_name,
  hpht,
  hpl,
  outcome_status,
  birth_outcome_date,
  dashboard_monitoring_group,
  dashboard_pregnancy_status,
  age_at_hpht_years,
  last_anc_date,
  recorded_anc_dates,
  linked_anc_source_encounters,
  v3_integrated_status,
  ever_risk_factors,
  latest_supported_risk_factors,
  v3_specific_diagnoses,
  v3_all_recorded_diagnoses,
  ever_critical_screening_signal,
  has_latest_evidence_conflict,
  v3_review_required_final,
  v3_review_reason_codes,
  v3_review_priority_group,
  v3_has_suspect_coding,
  v3_no_linked_anc_data_gap,
  dashboard_as_of_date,
  published_at
FROM `stellar-orb-451904-d9.maternal_high_risk.v_high_risk_dashboard_episode_v1`;
