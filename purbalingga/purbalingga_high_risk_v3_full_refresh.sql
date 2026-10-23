-- ===========================================================================
-- PURBALINGGA | MATERNAL HIGH-RISK V3 FULL REFRESH
-- Version: PURBALINGGA_HIGH_RISK_V3_FULL_REFRESH_1
-- Logic: ANC screening V2 + diagnosis V3 + corrected review flags
--
-- DIRECT INPUTS (fresh maternal_12t tables):
--   stellar-orb-451904-d9.maternal_12t.t_episode_summary
--   stellar-orb-451904-d9.maternal_12t.t_visit_clinical
-- PERMANENT OUTPUT ONLY:
--   stellar-orb-451904-d9.maternal_high_risk.t_pregnancy_high_risk_bnba_v3
--
-- No re-linking, mutation of clinical values, or inference of diagnosis date.
-- Only auto-linked ANC contributes to pregnancy-level screening evidence.
-- The legacy diagnosis is episode-level evidence without a verified timestamp.
-- Publish after all ASSERT guards. Not a diagnosis or active-pregnancy alert.
-- Schedule strictly AFTER successful maternal_12t upstream refresh.
-- BigQuery scheduled-query destination field MUST be blank (DDL in query).
-- ===========================================================================

CREATE SCHEMA IF NOT EXISTS `stellar-orb-451904-d9.maternal_high_risk`
OPTIONS(description='Purbalingga maternal high-risk pregnancy analytical screening');

-- 1. Base cohort. Keep all episodes, including unresolved and no-ANC.
CREATE TEMP TABLE _anchor AS
WITH b AS (
  SELECT e.*,
    CASE
      WHEN maternal_birth_date IS NOT NULL AND hpht IS NOT NULL
           AND maternal_birth_date <= hpht
        THEN DATE_DIFF(hpht,maternal_birth_date,YEAR)
         - IF(FORMAT_DATE('%m%d',hpht) < FORMAT_DATE('%m%d',maternal_birth_date),1,0)
      ELSE NULL
    END AS age_raw
  FROM `stellar-orb-451904-d9.maternal_12t.t_episode_summary` e
)
SELECT
  episode_key AS pregnancy_episode_id,
  nik_clean, nik, nama_ibu, phone_number,
  faskes_anc, desakel, hpht, hpl, outcome_status, birth_outcome_date,
  episode_resolution_status, maternal_birth_date,
  IF(age_raw BETWEEN 10 AND 55,age_raw,NULL) AS age_at_hpht_years,
  anc_visit_records AS anc_records_12t,
  high_risk AS legacy_high_risk,
  risk_diagnoses AS legacy_risk_diagnoses,
  risk_categories AS legacy_risk_categories
FROM b;

ASSERT (
  SELECT COUNT(*) > 0
    AND COUNT(*)=COUNT(DISTINCT pregnancy_episode_id)
    AND COUNTIF(pregnancy_episode_id IS NULL)=0
  FROM _anchor
) AS 'ANCHOR_FAIL: no rows / duplicated / missing episode id';

-- 2. Use the existing trusted 12T source encounter linkage.
CREATE TEMP TABLE _anc AS
SELECT
  linked_episode_key AS pregnancy_episode_id,
  visit_record_key, visit_date AS anc_date,
  COALESCE(NULLIF(TRIM(Sumber_Data),''),'UNKNOWN') AS source_system,
  puskesmas_name AS facility_name,
  linkage_status,
  height_cm, lila_cm, sbp_mmhg, dbp_mmhg,
  hb_anc_g_dl, hb_lab_g_dl,
  bp_status, lila_status, hb_status,
  hiv_status, hepb_status, sifilis_status,
  lab_date_diff_days
FROM `stellar-orb-451904-d9.maternal_12t.t_visit_clinical`
WHERE is_auto_linked IS TRUE
  AND linked_episode_key IS NOT NULL
  AND visit_date IS NOT NULL;

ASSERT (
  (SELECT COUNT(*) FROM _anc)=
  (SELECT COUNTIF(is_auto_linked IS TRUE)
   FROM `stellar-orb-451904-d9.maternal_12t.t_visit_clinical`)
) AS 'ANC_FAIL: auto-linked record absent, missing key, or missing date';
ASSERT (
  SELECT COUNT(*)=COUNT(DISTINCT visit_record_key)
    AND COUNTIF(visit_record_key IS NULL)=0
  FROM _anc
) AS 'ANC_FAIL: duplicated or missing source visit record key';
ASSERT (
  SELECT COUNT(*)=0
  FROM _anc a LEFT JOIN _anchor p USING(pregnancy_episode_id)
  WHERE p.pregnancy_episode_id IS NULL
) AS 'ANC_FAIL: orphan linked ANC';

-- 3. Clinical source flags, preserving original V2 mapping semantics.
CREATE TEMP TABLE _flags AS
SELECT a.*,
  COALESCE(height_cm BETWEEN 100 AND 220 AND height_cm < 145,FALSE)
    AS short_stature_pos,
  (COALESCE(lila_cm BETWEEN 10 AND 60 AND lila_cm < 23.5,FALSE)
   OR lila_status IN ('KEK_BY_LILA','SOURCE_KEK','SOURCE_RISK_KEK'))
    AS kek_pos,
  (COALESCE(lila_cm BETWEEN 10 AND 60 AND lila_cm >= 23.5,FALSE)
   OR lila_status IN ('NON_KEK_BY_LILA','SOURCE_NON_KEK'))
    AS kek_neg,
  (COALESCE(sbp_mmhg >= 140,FALSE) OR COALESCE(dbp_mmhg >= 90,FALSE)
   OR bp_status='SOURCE_HYPERTENSION')
    AS hypertension_pos,
  (COALESCE(sbp_mmhg < 140 AND dbp_mmhg < 90,FALSE)
   OR bp_status='SOURCE_NORMAL')
    AS hypertension_neg,
  (COALESCE(hb_anc_g_dl < 11,FALSE) OR COALESCE(hb_lab_g_dl < 11,FALSE)
   OR hb_status IN ('SOURCE_MILD_ANEMIA','SOURCE_MODERATE_ANEMIA','SOURCE_SEVERE_ANEMIA'))
    AS anemia_pos,
  (COALESCE(hb_anc_g_dl >= 11,FALSE) OR COALESCE(hb_lab_g_dl >= 11,FALSE)
   OR hb_status='SOURCE_NO_ANEMIA')
    AS anemia_neg,
  hiv_status='REACTIVE' AS hiv_reactive,
  hepb_status='REACTIVE' AS hepatitis_reactive,
  sifilis_status='REACTIVE' AS syphilis_reactive,
  (COALESCE(sbp_mmhg >= 160,FALSE) OR COALESCE(dbp_mmhg >= 110,FALSE)
   OR COALESCE(hb_anc_g_dl < 7,FALSE)
   OR COALESCE(hb_lab_g_dl < 7,FALSE)) AS critical_screening_signal
FROM _anc a;

CREATE TEMP TABLE _anc_risk AS
SELECT *,
  ARRAY_CONCAT(
    IF(short_stature_pos IS TRUE,['SHORT_STATURE'],ARRAY<STRING>[]),
    IF(kek_pos IS TRUE,['KEK'],ARRAY<STRING>[]),
    IF(hypertension_pos IS TRUE,['HYPERTENSION'],ARRAY<STRING>[]),
    IF(anemia_pos IS TRUE,['ANEMIA'],ARRAY<STRING>[]),
    IF(hiv_reactive IS TRUE,['HIV_REACTIVE'],ARRAY<STRING>[]),
    IF(hepatitis_reactive IS TRUE,['HEPATITIS_REPORTED_POSITIVE'],ARRAY<STRING>[]),
    IF(syphilis_reactive IS TRUE,['SYPHILIS_POSITIVE'],ARRAY<STRING>[])
  ) AS risk_factors_in_encounter
FROM _flags;

-- 4. Aggregate evidence per episode. Same-day contradictory values retained.
CREATE TEMP TABLE _rollup AS
SELECT
  pregnancy_episode_id,
  COUNT(*) AS linked_anc_source_encounters,
  COUNT(DISTINCT anc_date) AS recorded_anc_dates,
  MIN(anc_date) AS first_anc_date,
  MAX(anc_date) AS last_anc_date,
  ARRAY_AGG(DISTINCT source_system ORDER BY source_system) AS anc_source_systems,
  COUNTIF(
    height_cm IS NOT NULL OR lila_cm IS NOT NULL
    OR sbp_mmhg IS NOT NULL OR dbp_mmhg IS NOT NULL
    OR hb_anc_g_dl IS NOT NULL OR hb_lab_g_dl IS NOT NULL
    OR bp_status IN ('SOURCE_NORMAL','SOURCE_HYPERTENSION')
    OR lila_status IN ('SOURCE_KEK','SOURCE_RISK_KEK','SOURCE_NON_KEK')
    OR hb_status IN ('SOURCE_NO_ANEMIA','SOURCE_MILD_ANEMIA',
                     'SOURCE_MODERATE_ANEMIA','SOURCE_SEVERE_ANEMIA')
    OR hiv_status IN ('REACTIVE','NON_REACTIVE')
    OR hepb_status IN ('REACTIVE','NON_REACTIVE')
    OR sifilis_status IN ('REACTIVE','NON_REACTIVE')
  ) AS encounters_with_screening_fields,
  MIN(height_cm) AS min_recorded_height_cm,
  MIN(lila_cm) AS min_recorded_lila_cm,
  MIN(COALESCE(hb_lab_g_dl,hb_anc_g_dl)) AS min_recorded_hb_g_dl,
  MAX(sbp_mmhg) AS max_recorded_sbp,
  MAX(dbp_mmhg) AS max_recorded_dbp,
  COUNTIF(short_stature_pos)>0 AS ever_short_stature,
  COUNTIF(kek_pos)>0 AS ever_kek,
  COUNTIF(hypertension_pos)>0 AS ever_hypertension,
  COUNTIF(anemia_pos)>0 AS ever_anemia,
  COUNTIF(hiv_reactive)>0 AS ever_hiv_reactive,
  COUNTIF(hepatitis_reactive)>0 AS ever_hepatitis_positive,
  COUNTIF(syphilis_reactive)>0 AS ever_syphilis_positive,
  COUNTIF(critical_screening_signal)>0 AS ever_critical_screening_signal,
  MAX(IF(kek_pos IS TRUE,anc_date,NULL)) AS kek_last_positive_date,
  MAX(IF(kek_neg IS TRUE,anc_date,NULL)) AS kek_last_negative_date,
  MAX(IF(hypertension_pos IS TRUE,anc_date,NULL)) AS hypertension_last_positive_date,
  MAX(IF(hypertension_neg IS TRUE,anc_date,NULL)) AS hypertension_last_negative_date,
  MAX(IF(anemia_pos IS TRUE,anc_date,NULL)) AS anemia_last_positive_date,
  MAX(IF(anemia_neg IS TRUE,anc_date,NULL)) AS anemia_last_negative_date,
  COUNTIF(hb_lab_g_dl IS NOT NULL AND lab_date_diff_days IS NOT NULL
          AND ABS(lab_date_diff_days)>7) AS lab_date_alignment_review_rows,
  ARRAY_AGG(
    IF(ARRAY_LENGTH(risk_factors_in_encounter)>0,
       STRUCT(anc_date,source_system,visit_record_key,facility_name,
              risk_factors_in_encounter),NULL)
    IGNORE NULLS ORDER BY anc_date DESC,visit_record_key LIMIT 25
  ) AS risk_evidence_sample
FROM _anc_risk
GROUP BY pregnancy_episode_id;

CREATE TEMP TABLE _assembled AS
SELECT
  p.*,
  COALESCE(r.linked_anc_source_encounters,0) AS linked_anc_source_encounters,
  COALESCE(r.recorded_anc_dates,0) AS recorded_anc_dates,
  r.first_anc_date,r.last_anc_date,
  IFNULL(r.anc_source_systems,ARRAY<STRING>[]) AS anc_source_systems,
  COALESCE(r.encounters_with_screening_fields,0)
    AS encounters_with_screening_fields,
  r.min_recorded_height_cm,r.min_recorded_lila_cm,
  r.min_recorded_hb_g_dl,r.max_recorded_sbp,r.max_recorded_dbp,
  COALESCE(r.ever_short_stature,FALSE) AS ever_short_stature,
  COALESCE(r.ever_kek,FALSE) AS ever_kek,
  COALESCE(r.ever_hypertension,FALSE) AS ever_hypertension,
  COALESCE(r.ever_anemia,FALSE) AS ever_anemia,
  COALESCE(r.ever_hiv_reactive,FALSE) AS ever_hiv_reactive,
  COALESCE(r.ever_hepatitis_positive,FALSE) AS ever_hepatitis_positive,
  COALESCE(r.ever_syphilis_positive,FALSE) AS ever_syphilis_positive,
  COALESCE(r.ever_critical_screening_signal,FALSE)
    AS ever_critical_screening_signal,
  r.kek_last_positive_date,r.kek_last_negative_date,
  r.hypertension_last_positive_date,r.hypertension_last_negative_date,
  r.anemia_last_positive_date,r.anemia_last_negative_date,
  COALESCE(r.lab_date_alignment_review_rows,0)
    AS lab_date_alignment_review_rows,
  IFNULL(r.risk_evidence_sample,[]) AS risk_evidence_sample
FROM _anchor p LEFT JOIN _rollup r USING(pregnancy_episode_id);

-- 5. Latest dynamic evidence statuses, including same-day conflicts.
CREATE TEMP TABLE _status AS
SELECT *,
  CASE
    WHEN anemia_last_positive_date IS NULL AND anemia_last_negative_date IS NULL
      THEN 'NOT_ASSESSED'
    WHEN anemia_last_positive_date=anemia_last_negative_date
      THEN 'CONFLICTING_LATEST_DATE'
    WHEN anemia_last_negative_date IS NULL
      OR anemia_last_positive_date>anemia_last_negative_date
      THEN 'LATEST_POSITIVE'
    ELSE 'LATEST_NEGATIVE'
  END AS anemia_latest_status,
  CASE
    WHEN hypertension_last_positive_date IS NULL
     AND hypertension_last_negative_date IS NULL
      THEN 'NOT_ASSESSED'
    WHEN hypertension_last_positive_date=hypertension_last_negative_date
      THEN 'CONFLICTING_LATEST_DATE'
    WHEN hypertension_last_negative_date IS NULL
      OR hypertension_last_positive_date>hypertension_last_negative_date
      THEN 'LATEST_POSITIVE'
    ELSE 'LATEST_NEGATIVE'
  END AS hypertension_latest_status,
  CASE
    WHEN kek_last_positive_date IS NULL AND kek_last_negative_date IS NULL
      THEN 'NOT_ASSESSED'
    WHEN kek_last_positive_date=kek_last_negative_date
      THEN 'CONFLICTING_LATEST_DATE'
    WHEN kek_last_negative_date IS NULL
      OR kek_last_positive_date>kek_last_negative_date
      THEN 'LATEST_POSITIVE'
    ELSE 'LATEST_NEGATIVE'
  END AS kek_latest_status
FROM _assembled;

CREATE TEMP TABLE _factors AS
SELECT *,
  (anemia_latest_status='CONFLICTING_LATEST_DATE'
   OR hypertension_latest_status='CONFLICTING_LATEST_DATE'
   OR kek_latest_status='CONFLICTING_LATEST_DATE')
     AS has_latest_evidence_conflict,
  ARRAY_CONCAT(
    IF(anemia_latest_status='CONFLICTING_LATEST_DATE',
       ['ANEMIA'],ARRAY<STRING>[]),
    IF(hypertension_latest_status='CONFLICTING_LATEST_DATE',
       ['HYPERTENSION'],ARRAY<STRING>[]),
    IF(kek_latest_status='CONFLICTING_LATEST_DATE',
       ['KEK'],ARRAY<STRING>[])
  ) AS latest_conflicting_factor_codes,
  CASE
    WHEN recorded_anc_dates=0 THEN 'NO_LINKED_ANC'
    WHEN encounters_with_screening_fields=0
      THEN 'LINKED_ANC_NO_SCREENING_FIELDS'
    ELSE 'LINKED_ANC_WITH_SCREENING_FIELDS'
  END AS risk_evidence_coverage_status,
  ARRAY_CONCAT(
    IF(age_at_hpht_years<20,['AGE_LT20'],ARRAY<STRING>[]),
    IF(age_at_hpht_years>35,['AGE_GT35'],ARRAY<STRING>[]),
    IF(ever_short_stature,['SHORT_STATURE'],ARRAY<STRING>[]),
    IF(ever_kek,['KEK_ANC'],ARRAY<STRING>[]),
    IF(ever_hypertension,['HYPERTENSION'],ARRAY<STRING>[]),
    IF(ever_anemia,['ANEMIA'],ARRAY<STRING>[]),
    IF(ever_hiv_reactive,['HIV_REACTIVE'],ARRAY<STRING>[]),
    IF(ever_hepatitis_positive,
       ['HEPATITIS_REPORTED_POSITIVE'],ARRAY<STRING>[]),
    IF(ever_syphilis_positive,['SYPHILIS_POSITIVE'],ARRAY<STRING>[])
  ) AS ever_risk_factors,
  ARRAY_CONCAT(
    IF(age_at_hpht_years<20,['AGE_LT20'],ARRAY<STRING>[]),
    IF(age_at_hpht_years>35,['AGE_GT35'],ARRAY<STRING>[]),
    IF(ever_short_stature,['SHORT_STATURE'],ARRAY<STRING>[]),
    IF(kek_latest_status='LATEST_POSITIVE',['KEK'],ARRAY<STRING>[]),
    IF(hypertension_latest_status='LATEST_POSITIVE',
       ['HYPERTENSION'],ARRAY<STRING>[]),
    IF(anemia_latest_status='LATEST_POSITIVE',['ANEMIA'],ARRAY<STRING>[]),
    IF(ever_hiv_reactive,['HIV_REACTIVE'],ARRAY<STRING>[]),
    IF(ever_hepatitis_positive,
       ['HEPATITIS_REPORTED_POSITIVE'],ARRAY<STRING>[]),
    IF(ever_syphilis_positive,['SYPHILIS_POSITIVE'],ARRAY<STRING>[])
  ) AS latest_supported_risk_factors,
  ARRAY<STRING>[
    'HIGH_PARITY','SHORT_INTERVAL','UNDERWEIGHT_PREPREG_BMI',
    'MULTIPLE_PREGNANCY','PLACENTA_PREVIA','PREECLAMPSIA',
    'ECLAMPSIA','NON_CEPHALIC_PRESENTATION'
  ] AS catalog_factors_not_assessed_v1
FROM _status;

CREATE TEMP TABLE _v2 AS
WITH classified AS (
  SELECT *,
    ARRAY_LENGTH(ever_risk_factors)>0 AS ever_high_risk_evidence,
    ARRAY_LENGTH(latest_supported_risk_factors)>0
      AS latest_high_risk_evidence,
    ARRAY_LENGTH(ever_risk_factors) AS ever_risk_factor_count,
    ARRAY_LENGTH(latest_supported_risk_factors) AS latest_risk_factor_count,
    CASE
      WHEN ARRAY_LENGTH(latest_supported_risk_factors)>0
        THEN 'HIGH_RISK_EVIDENCE'
      WHEN ARRAY_LENGTH(ever_risk_factors)>0
        THEN 'HISTORY_OF_RISK_OR_UNRESOLVED_CURRENT'
      WHEN recorded_anc_dates=0 AND age_at_hpht_years IS NULL
        THEN 'NOT_ASSESSABLE'
      WHEN recorded_anc_dates=0 THEN 'INSUFFICIENT_ANC_EVIDENCE'
      WHEN encounters_with_screening_fields=0
       AND age_at_hpht_years IS NULL THEN 'NOT_ASSESSABLE'
      ELSE 'NO_HIGH_RISK_DETECTED_IN_AVAILABLE_EVIDENCE'
    END AS risk_summary_status
  FROM _factors
)
SELECT *,
  (legacy_high_risk IS TRUE AND ever_high_risk_evidence IS FALSE)
    AS requires_legacy_risk_review,
  CURRENT_TIMESTAMP() AS assessed_at,
  'PURBALINGGA_MATNEO_HIGH_RISK_V2_ADAPTER_1' AS logic_version,
  'PROVISIONAL_SCREENING_NOT_CLINICAL_DIAGNOSIS'
    AS risk_assessment_level
FROM classified;

ASSERT (
  (SELECT COUNT(*) FROM _v2)=(SELECT COUNT(*) FROM _anchor)
  AND (SELECT COUNT(*)=COUNT(DISTINCT pregnancy_episode_id) FROM _v2)
  AND (SELECT COALESCE(SUM(linked_anc_source_encounters),0) FROM _v2)
       =(SELECT COUNT(*) FROM _anc)
) AS 'V2_FAIL: pregnancy or ANC source membership';
ASSERT (
  SELECT COUNTIF(risk_summary_status=
      'NO_HIGH_RISK_DETECTED_IN_AVAILABLE_EVIDENCE'
      AND recorded_anc_dates=0)=0
    AND COUNTIF(has_latest_evidence_conflict !=
      (ARRAY_LENGTH(latest_conflicting_factor_codes)>0))=0
    AND COUNTIF(risk_summary_status='HIGH_RISK_EVIDENCE'
      AND latest_high_risk_evidence IS NOT TRUE)=0
  FROM _v2
) AS 'V2_FAIL: classification or conflict inconsistency';

-- 6. Diagnosis V3: free-text labels are historical recorded evidence only.
-- Keep existing mapping *unchanged* for reproducibility with V3 snapshot.
CREATE TEMP TABLE _dx AS
WITH exploded AS (
  SELECT DISTINCT
    p.pregnancy_episode_id,
    UPPER(REGEXP_REPLACE(TRIM(dx),r'\s+',' ')) AS diagnosis
  FROM _v2 p
  CROSS JOIN UNNEST(SPLIT(COALESCE(p.legacy_risk_diagnoses,''),';')) dx
  WHERE TRIM(dx)!=''
)
SELECT *,
  CASE
    WHEN diagnosis='ABDOMINAL PREGNANCY' THEN 'SUSPECT_CODING'
    WHEN REGEXP_CONTAINS(diagnosis,
         r'^SUPERVISION OF (OTHER )?HIGH[- ]RISK PREGNANC')
      THEN 'GENERIC_SUPERVISION'
    WHEN REGEXP_CONTAINS(diagnosis,r'PRE-?ECLAMPSIA|ECLAMPSIA')
      THEN 'SPECIFIC_PREECLAMPSIA'
    WHEN REGEXP_CONTAINS(diagnosis,r'HYPERTENSION|HYPERTENSIVE')
      THEN 'SPECIFIC_HYPERTENSION'
    WHEN REGEXP_CONTAINS(diagnosis,r'ANA?EMIA')
      THEN 'SPECIFIC_ANEMIA'
    WHEN REGEXP_CONTAINS(diagnosis,
         r'PLACENTA PRAEVIA|PLACENTA PREVIA|TWIN PREGNANCY|OLIGOHYDRAMNIOS|POOR FETAL GROWTH')
      THEN 'SPECIFIC_OBSTETRIC'
    WHEN REGEXP_CONTAINS(diagnosis,
         r'BREECH PRESENTATION|TRANSVERSE AND OBLIQUE LIE|MALPRESENTATION')
      THEN 'PRESENTATION_REVIEW'
    WHEN REGEXP_CONTAINS(diagnosis,
         r'HAEMORRHAGE|HEMORRHAGE|THREATENED ABORTION|PREMATURE RUPTURE|PRETERM LABOUR|PROLONGED PREGNANCY|INTRAUTERINE DEATH')
      THEN 'TIMING_REVIEW'
    WHEN REGEXP_CONTAINS(diagnosis,
         r'UTERINE SCAR|HISTORY OF ABORTIVE OUTCOME|GRAND MULTIPARITY|POOR REPRODUCTIVE OR OBSTETRIC HISTORY')
      THEN 'OBSTETRIC_HISTORY'
    WHEN REGEXP_CONTAINS(diagnosis,
         r'DIABETES MELLITUS|MALNUTRITION|TUBERCULOSIS|HUMAN IMMUNODEFICIENCY VIRUS|HEART FAILURE|THYROTOXICOSIS')
      THEN 'OTHER_SPECIFIC'
    ELSE 'UNMAPPED_REVIEW'
  END AS mapping_group
FROM exploded;

CREATE TEMP TABLE _dx_agg AS
SELECT
  pregnancy_episode_id,
  ARRAY_AGG(STRUCT(diagnosis,mapping_group) ORDER BY diagnosis)
    AS all_recorded_diagnoses,
  ARRAY_AGG(IF(mapping_group IN (
       'SPECIFIC_PREECLAMPSIA','SPECIFIC_HYPERTENSION',
       'SPECIFIC_ANEMIA','SPECIFIC_OBSTETRIC','OTHER_SPECIFIC'),
       diagnosis,NULL) IGNORE NULLS ORDER BY diagnosis)
    AS specific_diagnoses,
  ARRAY_AGG(IF(mapping_group='OBSTETRIC_HISTORY',diagnosis,NULL)
       IGNORE NULLS ORDER BY diagnosis) AS history_diagnoses,
  ARRAY_AGG(IF(mapping_group IN ('TIMING_REVIEW','PRESENTATION_REVIEW'),
       diagnosis,NULL) IGNORE NULLS ORDER BY diagnosis)
    AS timing_review_diagnoses,
  ARRAY_AGG(IF(mapping_group='GENERIC_SUPERVISION',diagnosis,NULL)
       IGNORE NULLS ORDER BY diagnosis) AS generic_diagnoses,
  ARRAY_AGG(IF(mapping_group='SUSPECT_CODING',diagnosis,NULL)
       IGNORE NULLS ORDER BY diagnosis) AS suspect_coding_diagnoses,
  ARRAY_AGG(IF(mapping_group='UNMAPPED_REVIEW',diagnosis,NULL)
       IGNORE NULLS ORDER BY diagnosis) AS unmapped_diagnoses
FROM _dx GROUP BY pregnancy_episode_id;

CREATE TEMP TABLE _v3_base AS
SELECT
  p.*,
  IFNULL(d.all_recorded_diagnoses,[]) AS v3_all_recorded_diagnoses,
  IFNULL(d.specific_diagnoses,[]) AS v3_specific_diagnoses,
  IFNULL(d.history_diagnoses,[]) AS v3_history_diagnoses,
  IFNULL(d.timing_review_diagnoses,[]) AS v3_timing_review_diagnoses,
  IFNULL(d.generic_diagnoses,[]) AS v3_generic_diagnoses,
  IFNULL(d.suspect_coding_diagnoses,[]) AS v3_suspect_coding_diagnoses,
  IFNULL(d.unmapped_diagnoses,[]) AS v3_unmapped_diagnoses
FROM _v2 p LEFT JOIN _dx_agg d USING(pregnancy_episode_id);

CREATE TEMP TABLE _v3 AS
SELECT *,
  ARRAY_LENGTH(v3_specific_diagnoses)>0 AS v3_has_specific_diagnosis,
  (ever_high_risk_evidence IS TRUE
   OR ARRAY_LENGTH(v3_specific_diagnoses)>0) AS v3_combined_specific_evidence,
  ARRAY_LENGTH(v3_suspect_coding_diagnoses)>0 AS v3_has_suspect_coding,
  ARRAY_LENGTH(v3_all_recorded_diagnoses)>0
    AS v3_recorded_diagnosis_requires_verification,
  (has_latest_evidence_conflict IS TRUE
   OR ARRAY_LENGTH(v3_suspect_coding_diagnoses)>0
   OR ARRAY_LENGTH(v3_generic_diagnoses)>0
   OR ARRAY_LENGTH(v3_timing_review_diagnoses)>0
   OR ARRAY_LENGTH(v3_unmapped_diagnoses)>0) AS v3_review_required,
  (recorded_anc_dates=0 AND ARRAY_LENGTH(v3_all_recorded_diagnoses)>0)
    AS v3_no_anc_with_recorded_diagnosis,
  CASE
    WHEN latest_high_risk_evidence IS TRUE
      THEN 'LATEST_SCREENING_RISK_EVIDENCE'
    WHEN ever_high_risk_evidence IS TRUE
      THEN 'HISTORICAL_OR_UNRESOLVED_SCREENING_RISK'
    WHEN ARRAY_LENGTH(v3_specific_diagnoses)>0
      THEN 'RECORDED_SPECIFIC_DIAGNOSIS_ONLY'
    WHEN ARRAY_LENGTH(v3_all_recorded_diagnoses)>0
      THEN 'DIAGNOSIS_REVIEW_NO_SPECIFIC_EVIDENCE'
    ELSE risk_summary_status
  END AS v3_integrated_status,
  CURRENT_TIMESTAMP() AS v3_assessed_at,
  'PURBALINGGA_HIGH_RISK_V3_CANDIDATE_1' AS v3_logic_version
FROM _v3_base;

-- 7. Corrected review flags, retaining all reasons and independent data gaps.
CREATE TEMP TABLE _final AS
SELECT p.*,
  COALESCE(p.ever_critical_screening_signal,FALSE)
    AS v3_critical_signal_review_required,
  COALESCE(p.v3_has_specific_diagnosis,FALSE)
    AS v3_specific_diagnosis_review_required,
  (COALESCE(p.v3_has_suspect_coding,FALSE)
   OR ARRAY_LENGTH(p.v3_unmapped_diagnoses)>0)
    AS v3_diagnosis_quality_review_required,
  p.recorded_anc_dates=0 AS v3_no_linked_anc_data_gap,
  (COALESCE(p.v3_review_required,FALSE)
   OR COALESCE(p.ever_critical_screening_signal,FALSE)
   OR COALESCE(p.v3_has_specific_diagnosis,FALSE))
    AS v3_review_required_final,
  ARRAY_CONCAT(
    IF(p.ever_critical_screening_signal IS TRUE,
      ['CRITICAL_SCREENING_SIGNAL_RECORDED'],ARRAY<STRING>[]),
    IF(p.has_latest_evidence_conflict IS TRUE,
      ['LATEST_CLINICAL_EVIDENCE_CONFLICT'],ARRAY<STRING>[]),
    IF(p.v3_has_specific_diagnosis IS TRUE,
      ['SPECIFIC_DIAGNOSIS_VERIFICATION'],ARRAY<STRING>[]),
    IF(p.v3_has_suspect_coding IS TRUE,
      ['SUSPECT_DIAGNOSIS_CODING'],ARRAY<STRING>[]),
    IF(ARRAY_LENGTH(p.v3_generic_diagnoses)>0,
      ['GENERIC_HIGH_RISK_SUPERVISION'],ARRAY<STRING>[]),
    IF(ARRAY_LENGTH(p.v3_timing_review_diagnoses)>0,
      ['DIAGNOSIS_TIMING_REVIEW'],ARRAY<STRING>[]),
    IF(ARRAY_LENGTH(p.v3_unmapped_diagnoses)>0,
      ['UNMAPPED_DIAGNOSIS_REVIEW'],ARRAY<STRING>[])
  ) AS v3_review_reason_codes,
  CASE
    WHEN p.ever_critical_screening_signal IS TRUE
      THEN 'RECORDED_CRITICAL_SIGNAL_REVIEW'
    WHEN p.has_latest_evidence_conflict IS TRUE
      THEN 'CLINICAL_EVIDENCE_CONFLICT_REVIEW'
    WHEN p.v3_has_specific_diagnosis IS TRUE
      THEN 'SPECIFIC_DIAGNOSIS_VERIFICATION'
    WHEN p.v3_review_required IS TRUE
      THEN 'OTHER_DIAGNOSIS_OR_DATA_REVIEW'
    ELSE 'NO_REVIEW_FLAG'
  END AS v3_review_priority_group,
  'V3_REVIEW_RULES_2' AS v3_review_rules_version
FROM _v3 p;

-- 8. Technical quality gate BEFORE destructive CREATE OR REPLACE TABLE.
ASSERT (
  (SELECT COUNT(*) FROM _final)=(SELECT COUNT(*) FROM _anchor)
  AND (SELECT COUNT(*)=COUNT(DISTINCT pregnancy_episode_id) FROM _final)
  AND (SELECT COUNT(*) FROM (
    SELECT pregnancy_episode_id FROM _anchor
    EXCEPT DISTINCT
    SELECT pregnancy_episode_id FROM _final
  ))=0
) AS 'V3_FAIL: lost or duplicated pregnancy episode';
ASSERT (
  (SELECT COALESCE(SUM(linked_anc_source_encounters),0) FROM _final)
    =(SELECT COUNT(*) FROM _anc)
) AS 'V3_FAIL: source ANC evidence lost';
ASSERT (
  SELECT COUNTIF(ever_high_risk_evidence IS TRUE
    AND v3_combined_specific_evidence IS FALSE)=0
   AND COUNTIF(v3_review_required_final !=
    (ARRAY_LENGTH(v3_review_reason_codes)>0))=0
   AND COUNTIF(v3_review_required IS TRUE
    AND v3_review_required_final IS NOT TRUE)=0
   AND COUNTIF(ever_critical_screening_signal IS TRUE
    AND v3_review_required_final IS NOT TRUE)=0
   AND COUNTIF(v3_has_specific_diagnosis IS TRUE
    AND v3_review_required_final IS NOT TRUE)=0
   AND COUNTIF(recorded_anc_dates=0 AND
    v3_integrated_status='NO_HIGH_RISK_DETECTED_IN_AVAILABLE_EVIDENCE')=0
  FROM _final
) AS 'V3_FAIL: classification or review safeguards';

-- 9. Publish exactly one refreshed BNBA table.
CREATE OR REPLACE TABLE
  `stellar-orb-451904-d9.maternal_high_risk.t_pregnancy_high_risk_bnba_v3`
CLUSTER BY v3_integrated_status, faskes_anc
OPTIONS(description='Purbalingga V3 refreshed from maternal_12t: clinical screening + recorded diagnosis + review flags. Screening only, not clinician-confirmed diagnosis.')
AS SELECT *,
  CURRENT_TIMESTAMP() AS published_at,
  'PURBALINGGA_HIGH_RISK_V3_FULL_REFRESH_1' AS production_logic_version
FROM _final;

-- 10. Dynamic post-run QA; compare with source in the same execution.
SELECT
  COUNT(*) AS pregnancy_episodes,
  COUNT(DISTINCT pregnancy_episode_id) AS unique_episodes,
  (SELECT COUNT(*) FROM _anchor) AS source_episodes,
  SUM(linked_anc_source_encounters) AS linked_anc_records,
  (SELECT COUNT(*) FROM _anc) AS source_linked_anc_records,
  COUNTIF(v3_combined_specific_evidence) AS combined_specific_evidence,
  COUNTIF(v3_review_required_final) AS review_required,
  COUNTIF(ever_critical_screening_signal) AS critical_screening_signals,
  COUNTIF(v3_no_linked_anc_data_gap) AS no_linked_anc,
  COUNTIF(v3_has_suspect_coding) AS suspect_coding,
  COUNTIF(ever_critical_screening_signal
    AND NOT v3_review_required_final) AS critical_missing_review,
  COUNTIF(v3_has_specific_diagnosis
    AND NOT v3_review_required_final) AS specific_missing_review,
  COUNTIF(v3_review_required_final !=
    (ARRAY_LENGTH(v3_review_reason_codes)>0)) AS review_reason_inconsistency
FROM `stellar-orb-451904-d9.maternal_high_risk.t_pregnancy_high_risk_bnba_v3`;

SELECT v3_integrated_status, COUNT(*) AS episodes,
  COUNTIF(recorded_anc_dates=0) AS without_linked_anc
FROM `stellar-orb-451904-d9.maternal_high_risk.t_pregnancy_high_risk_bnba_v3`
GROUP BY 1 ORDER BY episodes DESC;