-- RESTI G2.2 evidence display revision (development candidate only)
-- BigQuery location: asia-southeast2. Run after a successful G2.1 refresh.
-- Only replaces the existing development READ VIEW after QA; no production
-- clinical table, scheduler, clinical risk rules, scopes or colors are changed.
-- All display sources are current-run matched data. Missing dates stay NULL.
-- Run the ENTIRE script first. If an ASSERT fails, do not change Apps Script.
-- No BNBA/NIK is returned by this script; aggregate QA only.
CREATE TEMP TABLE _before AS
SELECT candidate_run_id, pregnancy_episode_id, factor_code, baseline_scope, status_kehamilan, hpht, hpl, last_anc_date, first_positive_date, last_positive_date, last_negative_date, last_evidence_date, baseline_last_positive_date, baseline_last_negative_date, first_evidence_count, latest_evidence_count, candidate_factor_status, evidence_direction, evidence_quality_status, quality_label, evidence_presentation_color, original_safety_color, original_episode_display_status, explicit_history_loss, episode_or_date_hold, factor_evidence_conflict, latest_source_review_required, source_review_positive_highlight, review_required, publication_status, release_review_status, observed_cohort_release_status
FROM `spheres-lombok-barat.matneo_matching.v_anc_resti_progress_dashboard_candidate_g22`;

CREATE TEMP TABLE _after AS
WITH last_run AS (
  SELECT candidate_run_id,qa_completed_at,candidate_latest_anc,
    publication_status,release_review_status,observed_cohort_release_status,
    anchor_episodes,factor_history_losses,all_source_rows
  FROM `spheres-lombok-barat.matneo_matching.t_anc_resti_refresh_history_hr04_candidate_v1`
  WHERE candidate_version='HR04G2_CANDIDATE_LONGITUDINAL_V1'
    AND publication_status='CANDIDATE_ONLY_NOT_PUBLISHED'
  ORDER BY qa_completed_at DESC,candidate_run_id DESC LIMIT 1
),
factor_current AS (
  SELECT f.* FROM `spheres-lombok-barat.matneo_matching.t_high_risk_maternal_longitudinal_hr04_candidate_v1` f
  JOIN last_run r USING(candidate_run_id)
),
episode_current AS (
  SELECT e.* FROM `spheres-lombok-barat.matneo_matching.t_high_risk_maternal_episode_display_hr04_candidate_v1` e
  JOIN last_run r USING(candidate_run_id)
),
loss_current AS (
  SELECT l.* FROM `spheres-lombok-barat.matneo_matching.t_anc_factor_loss_hr04_candidate_v1` l
  JOIN last_run r USING(candidate_run_id)
),
snapshot_integrity AS (
  SELECT r.candidate_run_id
  FROM last_run r
  CROSS JOIN (SELECT COUNT(*) AS n, COUNT(DISTINCT pregnancy_episode_id) AS unique_n FROM episode_current) e
  CROSS JOIN (SELECT COUNT(*) AS n, COUNT(DISTINCT TO_JSON_STRING(STRUCT(pregnancy_episode_id,factor_code))) AS unique_n FROM loss_current) l
  CROSS JOIN (SELECT COUNT(*) AS n, COUNT(DISTINCT TO_JSON_STRING(STRUCT(pregnancy_episode_id,factor_code))) AS unique_n FROM factor_current) f
  CROSS JOIN (SELECT COUNT(*) AS n FROM factor_current f LEFT JOIN episode_current e USING(pregnancy_episode_id)
    WHERE e.pregnancy_episode_id IS NULL) orphan_factors
  CROSS JOIN (SELECT COUNT(*) AS n FROM loss_current l LEFT JOIN factor_current f
    ON l.pregnancy_episode_id=f.pregnancy_episode_id AND l.factor_code=f.factor_code
    WHERE f.pregnancy_episode_id IS NULL) orphan_losses
  WHERE e.n=r.anchor_episodes AND e.n=e.unique_n
    AND l.n=r.factor_history_losses AND l.n=l.unique_n
    AND f.n>0 AND f.n=f.unique_n AND orphan_factors.n=0 AND orphan_losses.n=0
),
factor_flags AS (
SELECT
 f.*,
 e.block_automatic_green AS overall_block_automatic_green,
 e.overall_display_status AS original_episode_display_status,
 f.factor_code IN ('ANEMIA','HYPERTENSION','KEK_ANC','NON_CEPHALIC_36W_PLUS_RECORDED')
   AS dynamic_factor,
 l.pregnancy_episode_id IS NOT NULL
   OR (f.baseline_ever_factor IS TRUE AND f.candidate_ever_factor IS NOT TRUE)
   AS explicit_history_loss,
 (f.candidate_factor_status='CONFLICTING_LATEST_DATE' OR f.latest_within_encounter_conflict IS TRUE)
   AS factor_evidence_conflict,
 (f.block_automatic_green IS TRUE OR e.block_automatic_green IS TRUE OR f.evidence_date_regression IS TRUE)
   AS episode_or_date_hold,
 (f.candidate_factor_status IN ('LATEST_POSITIVE','LATEST_NON_CEPHALIC_36W_PLUS')
   AND f.last_positive_date IS NOT NULL
   AND f.last_evidence_date=f.last_positive_date
   AND (f.last_negative_date IS NULL OR f.last_negative_date<f.last_positive_date))
   AS unambiguous_latest_positive_date,
 (f.candidate_factor_status IN ('LATEST_NEGATIVE','LATEST_CEPHALIC_36W_PLUS')
   AND f.last_positive_date IS NOT NULL
   AND f.last_negative_date IS NOT NULL
   AND f.last_negative_date>f.last_positive_date
   AND f.last_evidence_date=f.last_negative_date)
   AS unambiguous_newer_negative_date
FROM factor_current f
JOIN episode_current e USING(pregnancy_episode_id)
LEFT JOIN loss_current l ON l.pregnancy_episode_id=f.pregnancy_episode_id AND l.factor_code=f.factor_code
),
factor_classified AS (
SELECT *,
  CASE
    WHEN explicit_history_loss THEN 'HISTORY_LOSS'
    WHEN episode_or_date_hold THEN 'EPISODE_OR_DATE_HOLD'
    WHEN factor_evidence_conflict THEN 'FACTOR_EVIDENCE_CONFLICT'
    WHEN latest_source_review_required IS TRUE THEN 'SOURCE_REVIEW_ONLY'
    WHEN display_color='YELLOW' THEN 'HISTORY_CONTEXT_OR_INSUFFICIENT_EVIDENCE'
    ELSE 'NO_REVIEW_FLAG'
  END AS evidence_quality_status,
  CASE
    WHEN explicit_history_loss THEN 'HISTORICAL_POSITIVE_EVIDENCE_REVIEW'
    WHEN factor_evidence_conflict THEN 'CONFLICTING_EVIDENCE'
    WHEN dynamic_factor AND unambiguous_latest_positive_date IS TRUE THEN 'LATEST_RECORDED_POSITIVE'
    WHEN dynamic_factor AND unambiguous_newer_negative_date IS TRUE THEN 'NEWER_RECORDED_NEGATIVE'
    WHEN dynamic_factor THEN 'CURRENT_EVIDENCE_UNCERTAIN'
    WHEN tracking_status='HISTORY_OR_CONTEXT_RISK_SUPPORTED' THEN 'HISTORY_OR_CONTEXT_SUPPORTED'
    ELSE 'HISTORICAL_OR_CONTEXT_FACTOR'
  END AS evidence_direction
FROM factor_flags
),
presentation AS (
SELECT *,
  -- Positive evidence is highlighted, not cleared, if its ONLY remaining
  -- review flag is at the source level. The quality badge MUST be shown.
  (display_color='YELLOW' AND dynamic_factor
    AND candidate_ever_factor IS TRUE
    AND evidence_quality_status='SOURCE_REVIEW_ONLY'
    AND unambiguous_latest_positive_date IS TRUE) AS source_review_positive_highlight,

  -- No green upgrades. All other colors follow G2.1 exactly.
  CASE WHEN display_color='YELLOW' AND dynamic_factor
         AND candidate_ever_factor IS TRUE
         AND evidence_quality_status='SOURCE_REVIEW_ONLY'
         AND unambiguous_latest_positive_date IS TRUE
       THEN 'RED'
       ELSE display_color
  END AS evidence_presentation_color,

  CASE evidence_quality_status
    WHEN 'HISTORY_LOSS' THEN 'Riwayat faktor risiko perlu direkonsiliasi'
    WHEN 'EPISODE_OR_DATE_HOLD' THEN 'Integritas episode atau tanggal perlu review'
    WHEN 'FACTOR_EVIDENCE_CONFLICT' THEN 'Bukti pemeriksaan bertentangan'
    WHEN 'SOURCE_REVIEW_ONLY' THEN 'Kualitas sumber belum terverifikasi'
    WHEN 'HISTORY_CONTEXT_OR_INSUFFICIENT_EVIDENCE' THEN 'Bukti historis/konteks atau belum memadai'
    ELSE 'Tidak ada flag review pada aturan kandidat'
  END AS quality_label
FROM factor_classified
),
core AS (
SELECT
  p.candidate_run_id,r.qa_completed_at AS snapshot_qa_completed_at,
  r.candidate_latest_anc,r.publication_status,r.release_review_status,
  r.observed_cohort_release_status,
  p.pregnancy_episode_id,p.factor_code,p.baseline_scope,p.status_kehamilan,
  p.hpht,p.hpl,p.last_anc_date,
  p.first_positive_date,p.last_positive_date,p.last_negative_date,p.last_evidence_date,
  p.baseline_last_positive_date,p.baseline_last_negative_date,
  p.registration_lila_cm,p.registration_lila_status,
  ARRAY_LENGTH(p.first_positive_evidence) AS first_evidence_count,
  ARRAY_LENGTH(p.latest_evidence) AS latest_evidence_count,
  ARRAY(
    SELECT AS STRUCT
      CASE WHEN x.source_system IN ('EPUS','SIGIZI','KOBO','SIMRS_PPP','SIMRS_RSAM')
           THEN x.source_system ELSE 'SUMBER_LAIN' END AS source_system,
      x.positive,x.negative,x.within_encounter_conflict,x.source_review_required,
      CASE p.factor_code
      WHEN 'ANEMIA' THEN NULLIF(ARRAY_TO_STRING([
        IF(SAFE_CAST(JSON_VALUE(x.value_json,'$.hb_g_dl') AS FLOAT64) IS NOT NULL,
          CONCAT('Hb ',CAST(SAFE_CAST(JSON_VALUE(x.value_json,'$.hb_g_dl') AS FLOAT64) AS STRING),' g/dL'),NULL),
        CASE JSON_VALUE(x.value_json,'$.hb_category')
          WHEN 'ANEMIA_RINGAN' THEN 'Anemia ringan'
          WHEN 'ANEMIA_SEDANG' THEN 'Anemia sedang'
          WHEN 'ANEMIA_BERAT' THEN 'Anemia berat'
          WHEN 'TIDAK_ANEMIA' THEN 'Tidak anemia'
          WHEN 'TIDAK_DIPERIKSA' THEN 'Hb tidak diperiksa' END
      ],' · '),'')
      WHEN 'HYPERTENSION' THEN NULLIF(ARRAY_TO_STRING([
        IF(SAFE_CAST(JSON_VALUE(x.value_json,'$.sbp_mmhg') AS FLOAT64) IS NOT NULL
          OR SAFE_CAST(JSON_VALUE(x.value_json,'$.dbp_mmhg') AS FLOAT64) IS NOT NULL,
          CONCAT('TD ',COALESCE(CAST(SAFE_CAST(JSON_VALUE(x.value_json,'$.sbp_mmhg') AS FLOAT64) AS STRING),'—'),
            '/',COALESCE(CAST(SAFE_CAST(JSON_VALUE(x.value_json,'$.dbp_mmhg') AS FLOAT64) AS STRING),'—'),' mmHg'),NULL),
        CASE JSON_VALUE(x.value_json,'$.bp_category')
          WHEN 'HIPERTENSI' THEN 'Kategori TD: Hipertensi'
          WHEN 'NORMAL' THEN 'Kategori TD: Normal'
          WHEN 'TIDAK_DIPERIKSA' THEN 'TD tidak diperiksa' END,
        CASE JSON_VALUE(x.value_json,'$.preeclampsia_status')
          WHEN 'HIPERTENSI_DALAM_KEHAMILAN' THEN 'Status: Hipertensi dalam kehamilan'
          WHEN 'PREEKLAMPSIA' THEN 'Status: Preeklampsia'
          WHEN 'EKLAMPSIA' THEN 'Status: Eklampsia' END
      ],' · '),'')
      WHEN 'KEK_ANC' THEN NULLIF(ARRAY_TO_STRING([
        IF(SAFE_CAST(JSON_VALUE(x.value_json,'$.lila_cm') AS FLOAT64) IS NOT NULL,
          CONCAT('LiLA ',CAST(SAFE_CAST(JSON_VALUE(x.value_json,'$.lila_cm') AS FLOAT64) AS STRING),' cm'),NULL),
        CASE JSON_VALUE(x.value_json,'$.kek_status')
          WHEN 'KEK' THEN 'Kategori: KEK'
          WHEN 'RISIKO_KEK' THEN 'Kategori: Risiko KEK'
          WHEN 'TIDAK_KEK' THEN 'Kategori: Tidak KEK' END
      ],' · '),'')
      WHEN 'NON_CEPHALIC_36W_PLUS_RECORDED' THEN CASE JSON_VALUE(x.value_json,'$.fetal_presentation')
        WHEN 'LETAK_BOKONG_LINTANG' THEN 'Letak bokong/lintang'
        WHEN 'KEPALA' THEN 'Letak kepala'
        ELSE CASE WHEN x.within_encounter_conflict OR (x.positive AND x.negative) THEN 'Bukti bertentangan' END END
      ELSE NULL END AS value_text
    FROM UNNEST(p.first_positive_evidence) x
    ORDER BY x.source_system,x.source_encounter_key LIMIT 8
  ) AS first_positive_values,
  ARRAY(
    SELECT AS STRUCT
      CASE WHEN x.source_system IN ('EPUS','SIGIZI','KOBO','SIMRS_PPP','SIMRS_RSAM')
           THEN x.source_system ELSE 'SUMBER_LAIN' END AS source_system,
      x.positive,x.negative,x.within_encounter_conflict,x.source_review_required,
      CASE p.factor_code
      WHEN 'ANEMIA' THEN NULLIF(ARRAY_TO_STRING([
        IF(SAFE_CAST(JSON_VALUE(x.value_json,'$.hb_g_dl') AS FLOAT64) IS NOT NULL,
          CONCAT('Hb ',CAST(SAFE_CAST(JSON_VALUE(x.value_json,'$.hb_g_dl') AS FLOAT64) AS STRING),' g/dL'),NULL),
        CASE JSON_VALUE(x.value_json,'$.hb_category')
          WHEN 'ANEMIA_RINGAN' THEN 'Anemia ringan'
          WHEN 'ANEMIA_SEDANG' THEN 'Anemia sedang'
          WHEN 'ANEMIA_BERAT' THEN 'Anemia berat'
          WHEN 'TIDAK_ANEMIA' THEN 'Tidak anemia'
          WHEN 'TIDAK_DIPERIKSA' THEN 'Hb tidak diperiksa' END
      ],' · '),'')
      WHEN 'HYPERTENSION' THEN NULLIF(ARRAY_TO_STRING([
        IF(SAFE_CAST(JSON_VALUE(x.value_json,'$.sbp_mmhg') AS FLOAT64) IS NOT NULL
          OR SAFE_CAST(JSON_VALUE(x.value_json,'$.dbp_mmhg') AS FLOAT64) IS NOT NULL,
          CONCAT('TD ',COALESCE(CAST(SAFE_CAST(JSON_VALUE(x.value_json,'$.sbp_mmhg') AS FLOAT64) AS STRING),'—'),
            '/',COALESCE(CAST(SAFE_CAST(JSON_VALUE(x.value_json,'$.dbp_mmhg') AS FLOAT64) AS STRING),'—'),' mmHg'),NULL),
        CASE JSON_VALUE(x.value_json,'$.bp_category')
          WHEN 'HIPERTENSI' THEN 'Kategori TD: Hipertensi'
          WHEN 'NORMAL' THEN 'Kategori TD: Normal'
          WHEN 'TIDAK_DIPERIKSA' THEN 'TD tidak diperiksa' END,
        CASE JSON_VALUE(x.value_json,'$.preeclampsia_status')
          WHEN 'HIPERTENSI_DALAM_KEHAMILAN' THEN 'Status: Hipertensi dalam kehamilan'
          WHEN 'PREEKLAMPSIA' THEN 'Status: Preeklampsia'
          WHEN 'EKLAMPSIA' THEN 'Status: Eklampsia' END
      ],' · '),'')
      WHEN 'KEK_ANC' THEN NULLIF(ARRAY_TO_STRING([
        IF(SAFE_CAST(JSON_VALUE(x.value_json,'$.lila_cm') AS FLOAT64) IS NOT NULL,
          CONCAT('LiLA ',CAST(SAFE_CAST(JSON_VALUE(x.value_json,'$.lila_cm') AS FLOAT64) AS STRING),' cm'),NULL),
        CASE JSON_VALUE(x.value_json,'$.kek_status')
          WHEN 'KEK' THEN 'Kategori: KEK'
          WHEN 'RISIKO_KEK' THEN 'Kategori: Risiko KEK'
          WHEN 'TIDAK_KEK' THEN 'Kategori: Tidak KEK' END
      ],' · '),'')
      WHEN 'NON_CEPHALIC_36W_PLUS_RECORDED' THEN CASE JSON_VALUE(x.value_json,'$.fetal_presentation')
        WHEN 'LETAK_BOKONG_LINTANG' THEN 'Letak bokong/lintang'
        WHEN 'KEPALA' THEN 'Letak kepala'
        ELSE CASE WHEN x.within_encounter_conflict OR (x.positive AND x.negative) THEN 'Bukti bertentangan' END END
      ELSE NULL END AS value_text
    FROM UNNEST(p.latest_evidence) x
    ORDER BY x.source_system,x.source_encounter_key LIMIT 8
  ) AS latest_values,
  p.candidate_factor_status,p.evidence_direction,
  p.evidence_quality_status,p.quality_label,p.evidence_presentation_color,
  p.display_color AS original_safety_color,p.original_episode_display_status,
  p.explicit_history_loss,p.episode_or_date_hold,p.factor_evidence_conflict,
  p.latest_source_review_required,p.source_review_positive_highlight,
  (p.display_color='YELLOW' OR p.evidence_quality_status!='NO_REVIEW_FLAG') AS review_required
FROM presentation p JOIN last_run r USING(candidate_run_id)
JOIN snapshot_integrity i USING(candidate_run_id)
),
-- Exact current-run inputs, never archives or production clinical tables.
source_current AS (
  SELECT a.candidate_run_id,a.pregnancy_episode_id,a.source_system,a.source_encounter_key,
    a.anc_date,a.pregnancy_linkage_status,a.source_review_required,a.height_cm,
    a.clinical_detail_json
  FROM `spheres-lombok-barat.matneo_matching.t_anc_encounter_all_sources_hr04_candidate_v1` a
  JOIN last_run r USING(candidate_run_id)
),
risk_current AS (
  SELECT a.candidate_run_id,a.pregnancy_episode_id,a.age_at_hpht_years,a.para,
    a.sigizi_registration_lila_cm,a.registration_kek_risk_provisional
  FROM `spheres-lombok-barat.matneo_matching.t_pregnancy_high_risk_bnba_hr04_candidate_v1` a
  JOIN last_run r USING(candidate_run_id)
),
context_integrity AS (
  SELECT r.candidate_run_id FROM last_run r
  CROSS JOIN (SELECT COUNT(*) AS n FROM source_current) a
  CROSS JOIN (SELECT COUNT(*) AS n,COUNT(DISTINCT pregnancy_episode_id) AS unique_n FROM risk_current) k
  WHERE a.n=r.all_source_rows AND k.n=r.anchor_episodes AND k.n=k.unique_n
),
historical_anc AS (
  SELECT a.candidate_run_id,a.pregnancy_episode_id,a.source_encounter_key,a.anc_date,
    CASE WHEN a.source_system IN ('EPUS','SIGIZI','KOBO','SIMRS_PPP','SIMRS_RSAM')
      THEN a.source_system ELSE 'SUMBER_LAIN' END AS source_system,
    a.source_review_required,a.height_cm,
    IF(a.source_system='SIGIZI',SAFE_CAST(JSON_VALUE(a.clinical_detail_json,'$.prepregnancy_bmi') AS FLOAT64),NULL) AS bmi,
    IF(a.source_system='SIGIZI',UPPER(JSON_VALUE(a.clinical_detail_json,'$.hiv')),NULL) AS hiv,
    IF(a.source_system='SIGIZI',UPPER(JSON_VALUE(a.clinical_detail_json,'$.sifilis')),NULL) AS sifilis,
    IF(a.source_system='SIGIZI',UPPER(JSON_VALUE(a.clinical_detail_json,'$.hepatitis')),NULL) AS hepatitis,
    IF(a.source_system='SIGIZI',UPPER(JSON_VALUE(a.clinical_detail_json,'$.preeclampsia_status')),NULL) AS preeclampsia_status,
    IF(a.source_system='SIGIZI',UPPER(JSON_VALUE(a.clinical_detail_json,'$.fetal_presentation')),NULL) AS fetal_presentation
  FROM source_current a
  WHERE a.pregnancy_linkage_status='DIRECT_LINKED'
    AND a.pregnancy_episode_id IS NOT NULL AND a.anc_date IS NOT NULL
),
-- Exact same positive predicates as HR04G2 original stage 5.
-- These are positive HISTORICAL observations, not a new longitudinal status,
-- negative test, clearance, or new factor membership. Only already-known
-- candidate factors can receive this supplemental source evidence.
historical_events AS (
  SELECT a.candidate_run_id,a.pregnancy_episode_id,f.factor_code,a.anc_date,
    a.source_system,a.source_encounter_key,a.source_review_required,
    CONCAT(f.value_text,' (bukti positif historis)') AS value_text
  FROM historical_anc a
  CROSS JOIN UNNEST([
    STRUCT('SHORT_STATURE' AS factor_code,
      (a.height_cm BETWEEN 100 AND 220 AND a.height_cm<145) AS is_positive,
      CONCAT('Tinggi badan ',CAST(a.height_cm AS STRING),' cm') AS value_text),
    STRUCT('UNDERWEIGHT_PREPREG_BMI',(a.bmi BETWEEN 10 AND 80 AND a.bmi<18.5),
      CONCAT('IMT sebelum hamil ',CAST(a.bmi AS STRING),' kg/m²')),
    STRUCT('HIV_REACTIVE',a.hiv='REAKTIF','Skrining HIV reaktif'),
    STRUCT('SYPHILIS_POSITIVE',a.sifilis='POSITIF','Sifilis positif'),
    STRUCT('HEPATITIS_REPORTED_POSITIVE',a.hepatitis='POSITIF','Hepatitis dilaporkan positif'),
    STRUCT('PREECLAMPSIA',a.preeclampsia_status='PREEKLAMPSIA','Status: Preeklampsia'),
    STRUCT('ECLAMPSIA',a.preeclampsia_status='EKLAMPSIA','Status: Eklampsia'),
    STRUCT('NON_CEPHALIC_PRESENTATION',a.fetal_presentation='LETAK_BOKONG_LINTANG','Letak bokong/lintang')
  ]) f
  JOIN factor_current c ON c.candidate_run_id=a.candidate_run_id
    AND c.pregnancy_episode_id=a.pregnancy_episode_id AND c.factor_code=f.factor_code
  WHERE f.is_positive IS TRUE AND c.candidate_ever_factor IS TRUE
),
historical_day AS (
  SELECT candidate_run_id,pregnancy_episode_id,factor_code,anc_date,
    COUNT(*) AS evidence_count,
    ARRAY_AGG(STRUCT(source_system,TRUE AS positive,FALSE AS negative,
      FALSE AS within_encounter_conflict,source_review_required,value_text)
      ORDER BY source_system,source_encounter_key LIMIT 8) AS evidence_values
  FROM historical_events GROUP BY 1,2,3,4
),
historical_bounds AS (
  SELECT candidate_run_id,pregnancy_episode_id,factor_code,
    MIN(anc_date) AS first_date,MAX(anc_date) AS latest_date
  FROM historical_day GROUP BY 1,2,3
),
-- Context facts from the same materialized cohort/risk snapshot; no fake
-- ANC date or original platform for integrated anchor age/parity.
undated_context AS (
  SELECT c.candidate_run_id,c.pregnancy_episode_id,c.factor_code,
    IF(c.factor_code='KEK_REGISTRATION_PROVISIONAL','SIGIZI','KOHORT_KEHAMILAN') AS source_system,
    CASE
      WHEN c.factor_code='AGE_LT20' AND k.age_at_hpht_years<20
        THEN CONCAT('Usia saat HPHT ',CAST(k.age_at_hpht_years AS STRING),' tahun (konteks kohort)')
      WHEN c.factor_code='AGE_GT35' AND k.age_at_hpht_years>35
        THEN CONCAT('Usia saat HPHT ',CAST(k.age_at_hpht_years AS STRING),' tahun (konteks kohort)')
      WHEN c.factor_code='HIGH_PARITY' AND k.para>=4
        THEN CONCAT('Paritas ',CAST(k.para AS STRING),' (konteks kohort)')
      WHEN c.factor_code='KEK_REGISTRATION_PROVISIONAL' AND k.registration_kek_risk_provisional IS TRUE
        THEN IF(k.sigizi_registration_lila_cm IS NOT NULL,
          CONCAT('LiLA ',CAST(k.sigizi_registration_lila_cm AS STRING),' cm (pendaftaran; perlu konfirmasi)'),
          'Risiko KEK tercatat dari pendaftaran (perlu konfirmasi)')
    END AS value_text
  FROM factor_current c JOIN risk_current k USING(candidate_run_id,pregnancy_episode_id)
  WHERE c.candidate_ever_factor IS TRUE AND c.factor_code IN
    ('AGE_LT20','AGE_GT35','HIGH_PARITY','KEK_REGISTRATION_PROVISIONAL')
),
display_input AS (
  SELECT c.*, b.first_date AS history_first_date,b.latest_date AS history_latest_date,
    h1.evidence_values AS history_first_values,h1.evidence_count AS history_first_count,
    h2.evidence_values AS history_latest_values,h2.evidence_count AS history_latest_count,
    IF(u.value_text IS NULL,[],[STRUCT(u.source_system AS source_system,TRUE AS positive,
      FALSE AS negative,FALSE AS within_encounter_conflict,
      c.factor_code='KEK_REGISTRATION_PROVISIONAL' AS source_review_required,u.value_text AS value_text)]) AS undated_values
  FROM core c JOIN context_integrity i USING(candidate_run_id)
  LEFT JOIN historical_bounds b USING(candidate_run_id,pregnancy_episode_id,factor_code)
  LEFT JOIN historical_day h1 ON h1.candidate_run_id=c.candidate_run_id
    AND h1.pregnancy_episode_id=c.pregnancy_episode_id AND h1.factor_code=c.factor_code
    AND h1.anc_date=b.first_date
  LEFT JOIN historical_day h2 ON h2.candidate_run_id=c.candidate_run_id
    AND h2.pregnancy_episode_id=c.pregnancy_episode_id AND h2.factor_code=c.factor_code
    AND h2.anc_date=b.latest_date
  LEFT JOIN undated_context u ON u.candidate_run_id=c.candidate_run_id
    AND u.pregnancy_episode_id=c.pregnancy_episode_id AND u.factor_code=c.factor_code
)
SELECT d.* EXCEPT(history_first_date,history_latest_date,history_first_values,history_first_count,
  history_latest_values,history_latest_count,undated_values),
  COALESCE(first_positive_date,history_first_date) AS display_first_date,
  COALESCE(last_evidence_date,history_latest_date) AS display_latest_date,
  IF(first_evidence_count>0,first_positive_values,COALESCE(history_first_values,undated_values)) AS display_first_values,
  IF(latest_evidence_count>0,latest_values,COALESCE(history_latest_values,[])) AS display_latest_values,
  IF(first_evidence_count>0,first_evidence_count,COALESCE(history_first_count,ARRAY_LENGTH(undated_values))) AS display_first_count,
  IF(latest_evidence_count>0,latest_evidence_count,COALESCE(history_latest_count,0)) AS display_latest_count
FROM display_input d
;
ASSERT (SELECT COUNT(*)>0 AND COUNT(DISTINCT candidate_run_id)=1
  AND COUNT(*)=COUNT(DISTINCT TO_JSON_STRING(STRUCT(pregnancy_episode_id,factor_code))) FROM _after)
  AS 'STOP: candidate display empty, mixed run, or duplicate';
ASSERT ((SELECT COUNT(*) FROM _before)=(SELECT COUNT(*) FROM _after)
  AND (SELECT ANY_VALUE(candidate_run_id) FROM _before)=(SELECT ANY_VALUE(candidate_run_id) FROM _after))
  AS 'STOP: run or row membership changed; rerun after refresh';
ASSERT (SELECT COUNT(*)=0 FROM (
  SELECT candidate_run_id, pregnancy_episode_id, factor_code, baseline_scope, status_kehamilan, hpht, hpl, last_anc_date, first_positive_date, last_positive_date, last_negative_date, last_evidence_date, baseline_last_positive_date, baseline_last_negative_date, first_evidence_count, latest_evidence_count, candidate_factor_status, evidence_direction, evidence_quality_status, quality_label, evidence_presentation_color, original_safety_color, original_episode_display_status, explicit_history_loss, episode_or_date_hold, factor_evidence_conflict, latest_source_review_required, source_review_positive_highlight, review_required, publication_status, release_review_status, observed_cohort_release_status FROM _before
  EXCEPT DISTINCT
  SELECT candidate_run_id, pregnancy_episode_id, factor_code, baseline_scope, status_kehamilan, hpht, hpl, last_anc_date, first_positive_date, last_positive_date, last_negative_date, last_evidence_date, baseline_last_positive_date, baseline_last_negative_date, first_evidence_count, latest_evidence_count, candidate_factor_status, evidence_direction, evidence_quality_status, quality_label, evidence_presentation_color, original_safety_color, original_episode_display_status, explicit_history_loss, episode_or_date_hold, factor_evidence_conflict, latest_source_review_required, source_review_positive_highlight, review_required, publication_status, release_review_status, observed_cohort_release_status FROM _after
)) AS 'STOP: original clinical flags, dates, or membership changed';
ASSERT (SELECT COUNTIF(
  ARRAY_LENGTH(display_first_values)>display_first_count OR
  ARRAY_LENGTH(display_latest_values)>display_latest_count OR
  ARRAY_LENGTH(display_first_values)>8 OR ARRAY_LENGTH(display_latest_values)>8 OR
  (display_latest_date IS NOT NULL AND display_first_date IS NOT NULL AND display_latest_date<display_first_date) OR
  (factor_code IN ('ANEMIA','HYPERTENSION','KEK_ANC','NON_CEPHALIC_36W_PLUS_RECORDED')
   AND (display_first_date IS DISTINCT FROM first_positive_date OR display_latest_date IS DISTINCT FROM last_evidence_date)) OR
  (factor_code IN ('AGE_LT20','AGE_GT35','HIGH_PARITY','KEK_REGISTRATION_PROVISIONAL')
   AND (display_first_date IS NOT NULL OR display_latest_date IS NOT NULL))
)=0 FROM _after) AS 'STOP: supplemental evidence display integrity';
ASSERT (SELECT COUNT(*)=0 FROM _after p CROSS JOIN UNNEST(p.display_first_values) x
  WHERE x.source_system IS NULL OR x.source_system NOT IN ('EPUS','SIGIZI','KOBO','SIMRS_PPP','SIMRS_RSAM','SUMBER_LAIN','KOHORT_KEHAMILAN'))
  AS 'STOP: unexpected display source';

-- All preceding assertions passed; publish ONLY the candidate display view.
CREATE OR REPLACE VIEW `spheres-lombok-barat.matneo_matching.v_anc_resti_progress_dashboard_candidate_g22`
OPTIONS(description='G2.2 candidate-only readable evidence; same original status and dates; supplemental historical/context display.')
AS
WITH last_run AS (
  SELECT candidate_run_id,qa_completed_at,candidate_latest_anc,
    publication_status,release_review_status,observed_cohort_release_status,
    anchor_episodes,factor_history_losses,all_source_rows
  FROM `spheres-lombok-barat.matneo_matching.t_anc_resti_refresh_history_hr04_candidate_v1`
  WHERE candidate_version='HR04G2_CANDIDATE_LONGITUDINAL_V1'
    AND publication_status='CANDIDATE_ONLY_NOT_PUBLISHED'
  ORDER BY qa_completed_at DESC,candidate_run_id DESC LIMIT 1
),
factor_current AS (
  SELECT f.* FROM `spheres-lombok-barat.matneo_matching.t_high_risk_maternal_longitudinal_hr04_candidate_v1` f
  JOIN last_run r USING(candidate_run_id)
),
episode_current AS (
  SELECT e.* FROM `spheres-lombok-barat.matneo_matching.t_high_risk_maternal_episode_display_hr04_candidate_v1` e
  JOIN last_run r USING(candidate_run_id)
),
loss_current AS (
  SELECT l.* FROM `spheres-lombok-barat.matneo_matching.t_anc_factor_loss_hr04_candidate_v1` l
  JOIN last_run r USING(candidate_run_id)
),
snapshot_integrity AS (
  SELECT r.candidate_run_id
  FROM last_run r
  CROSS JOIN (SELECT COUNT(*) AS n, COUNT(DISTINCT pregnancy_episode_id) AS unique_n FROM episode_current) e
  CROSS JOIN (SELECT COUNT(*) AS n, COUNT(DISTINCT TO_JSON_STRING(STRUCT(pregnancy_episode_id,factor_code))) AS unique_n FROM loss_current) l
  CROSS JOIN (SELECT COUNT(*) AS n, COUNT(DISTINCT TO_JSON_STRING(STRUCT(pregnancy_episode_id,factor_code))) AS unique_n FROM factor_current) f
  CROSS JOIN (SELECT COUNT(*) AS n FROM factor_current f LEFT JOIN episode_current e USING(pregnancy_episode_id)
    WHERE e.pregnancy_episode_id IS NULL) orphan_factors
  CROSS JOIN (SELECT COUNT(*) AS n FROM loss_current l LEFT JOIN factor_current f
    ON l.pregnancy_episode_id=f.pregnancy_episode_id AND l.factor_code=f.factor_code
    WHERE f.pregnancy_episode_id IS NULL) orphan_losses
  WHERE e.n=r.anchor_episodes AND e.n=e.unique_n
    AND l.n=r.factor_history_losses AND l.n=l.unique_n
    AND f.n>0 AND f.n=f.unique_n AND orphan_factors.n=0 AND orphan_losses.n=0
),
factor_flags AS (
SELECT
 f.*,
 e.block_automatic_green AS overall_block_automatic_green,
 e.overall_display_status AS original_episode_display_status,
 f.factor_code IN ('ANEMIA','HYPERTENSION','KEK_ANC','NON_CEPHALIC_36W_PLUS_RECORDED')
   AS dynamic_factor,
 l.pregnancy_episode_id IS NOT NULL
   OR (f.baseline_ever_factor IS TRUE AND f.candidate_ever_factor IS NOT TRUE)
   AS explicit_history_loss,
 (f.candidate_factor_status='CONFLICTING_LATEST_DATE' OR f.latest_within_encounter_conflict IS TRUE)
   AS factor_evidence_conflict,
 (f.block_automatic_green IS TRUE OR e.block_automatic_green IS TRUE OR f.evidence_date_regression IS TRUE)
   AS episode_or_date_hold,
 (f.candidate_factor_status IN ('LATEST_POSITIVE','LATEST_NON_CEPHALIC_36W_PLUS')
   AND f.last_positive_date IS NOT NULL
   AND f.last_evidence_date=f.last_positive_date
   AND (f.last_negative_date IS NULL OR f.last_negative_date<f.last_positive_date))
   AS unambiguous_latest_positive_date,
 (f.candidate_factor_status IN ('LATEST_NEGATIVE','LATEST_CEPHALIC_36W_PLUS')
   AND f.last_positive_date IS NOT NULL
   AND f.last_negative_date IS NOT NULL
   AND f.last_negative_date>f.last_positive_date
   AND f.last_evidence_date=f.last_negative_date)
   AS unambiguous_newer_negative_date
FROM factor_current f
JOIN episode_current e USING(pregnancy_episode_id)
LEFT JOIN loss_current l ON l.pregnancy_episode_id=f.pregnancy_episode_id AND l.factor_code=f.factor_code
),
factor_classified AS (
SELECT *,
  CASE
    WHEN explicit_history_loss THEN 'HISTORY_LOSS'
    WHEN episode_or_date_hold THEN 'EPISODE_OR_DATE_HOLD'
    WHEN factor_evidence_conflict THEN 'FACTOR_EVIDENCE_CONFLICT'
    WHEN latest_source_review_required IS TRUE THEN 'SOURCE_REVIEW_ONLY'
    WHEN display_color='YELLOW' THEN 'HISTORY_CONTEXT_OR_INSUFFICIENT_EVIDENCE'
    ELSE 'NO_REVIEW_FLAG'
  END AS evidence_quality_status,
  CASE
    WHEN explicit_history_loss THEN 'HISTORICAL_POSITIVE_EVIDENCE_REVIEW'
    WHEN factor_evidence_conflict THEN 'CONFLICTING_EVIDENCE'
    WHEN dynamic_factor AND unambiguous_latest_positive_date IS TRUE THEN 'LATEST_RECORDED_POSITIVE'
    WHEN dynamic_factor AND unambiguous_newer_negative_date IS TRUE THEN 'NEWER_RECORDED_NEGATIVE'
    WHEN dynamic_factor THEN 'CURRENT_EVIDENCE_UNCERTAIN'
    WHEN tracking_status='HISTORY_OR_CONTEXT_RISK_SUPPORTED' THEN 'HISTORY_OR_CONTEXT_SUPPORTED'
    ELSE 'HISTORICAL_OR_CONTEXT_FACTOR'
  END AS evidence_direction
FROM factor_flags
),
presentation AS (
SELECT *,
  -- Positive evidence is highlighted, not cleared, if its ONLY remaining
  -- review flag is at the source level. The quality badge MUST be shown.
  (display_color='YELLOW' AND dynamic_factor
    AND candidate_ever_factor IS TRUE
    AND evidence_quality_status='SOURCE_REVIEW_ONLY'
    AND unambiguous_latest_positive_date IS TRUE) AS source_review_positive_highlight,

  -- No green upgrades. All other colors follow G2.1 exactly.
  CASE WHEN display_color='YELLOW' AND dynamic_factor
         AND candidate_ever_factor IS TRUE
         AND evidence_quality_status='SOURCE_REVIEW_ONLY'
         AND unambiguous_latest_positive_date IS TRUE
       THEN 'RED'
       ELSE display_color
  END AS evidence_presentation_color,

  CASE evidence_quality_status
    WHEN 'HISTORY_LOSS' THEN 'Riwayat faktor risiko perlu direkonsiliasi'
    WHEN 'EPISODE_OR_DATE_HOLD' THEN 'Integritas episode atau tanggal perlu review'
    WHEN 'FACTOR_EVIDENCE_CONFLICT' THEN 'Bukti pemeriksaan bertentangan'
    WHEN 'SOURCE_REVIEW_ONLY' THEN 'Kualitas sumber belum terverifikasi'
    WHEN 'HISTORY_CONTEXT_OR_INSUFFICIENT_EVIDENCE' THEN 'Bukti historis/konteks atau belum memadai'
    ELSE 'Tidak ada flag review pada aturan kandidat'
  END AS quality_label
FROM factor_classified
),
core AS (
SELECT
  p.candidate_run_id,r.qa_completed_at AS snapshot_qa_completed_at,
  r.candidate_latest_anc,r.publication_status,r.release_review_status,
  r.observed_cohort_release_status,
  p.pregnancy_episode_id,p.factor_code,p.baseline_scope,p.status_kehamilan,
  p.hpht,p.hpl,p.last_anc_date,
  p.first_positive_date,p.last_positive_date,p.last_negative_date,p.last_evidence_date,
  p.baseline_last_positive_date,p.baseline_last_negative_date,
  p.registration_lila_cm,p.registration_lila_status,
  ARRAY_LENGTH(p.first_positive_evidence) AS first_evidence_count,
  ARRAY_LENGTH(p.latest_evidence) AS latest_evidence_count,
  ARRAY(
    SELECT AS STRUCT
      CASE WHEN x.source_system IN ('EPUS','SIGIZI','KOBO','SIMRS_PPP','SIMRS_RSAM')
           THEN x.source_system ELSE 'SUMBER_LAIN' END AS source_system,
      x.positive,x.negative,x.within_encounter_conflict,x.source_review_required,
      CASE p.factor_code
      WHEN 'ANEMIA' THEN NULLIF(ARRAY_TO_STRING([
        IF(SAFE_CAST(JSON_VALUE(x.value_json,'$.hb_g_dl') AS FLOAT64) IS NOT NULL,
          CONCAT('Hb ',CAST(SAFE_CAST(JSON_VALUE(x.value_json,'$.hb_g_dl') AS FLOAT64) AS STRING),' g/dL'),NULL),
        CASE JSON_VALUE(x.value_json,'$.hb_category')
          WHEN 'ANEMIA_RINGAN' THEN 'Anemia ringan'
          WHEN 'ANEMIA_SEDANG' THEN 'Anemia sedang'
          WHEN 'ANEMIA_BERAT' THEN 'Anemia berat'
          WHEN 'TIDAK_ANEMIA' THEN 'Tidak anemia'
          WHEN 'TIDAK_DIPERIKSA' THEN 'Hb tidak diperiksa' END
      ],' · '),'')
      WHEN 'HYPERTENSION' THEN NULLIF(ARRAY_TO_STRING([
        IF(SAFE_CAST(JSON_VALUE(x.value_json,'$.sbp_mmhg') AS FLOAT64) IS NOT NULL
          OR SAFE_CAST(JSON_VALUE(x.value_json,'$.dbp_mmhg') AS FLOAT64) IS NOT NULL,
          CONCAT('TD ',COALESCE(CAST(SAFE_CAST(JSON_VALUE(x.value_json,'$.sbp_mmhg') AS FLOAT64) AS STRING),'—'),
            '/',COALESCE(CAST(SAFE_CAST(JSON_VALUE(x.value_json,'$.dbp_mmhg') AS FLOAT64) AS STRING),'—'),' mmHg'),NULL),
        CASE JSON_VALUE(x.value_json,'$.bp_category')
          WHEN 'HIPERTENSI' THEN 'Kategori TD: Hipertensi'
          WHEN 'NORMAL' THEN 'Kategori TD: Normal'
          WHEN 'TIDAK_DIPERIKSA' THEN 'TD tidak diperiksa' END,
        CASE JSON_VALUE(x.value_json,'$.preeclampsia_status')
          WHEN 'HIPERTENSI_DALAM_KEHAMILAN' THEN 'Status: Hipertensi dalam kehamilan'
          WHEN 'PREEKLAMPSIA' THEN 'Status: Preeklampsia'
          WHEN 'EKLAMPSIA' THEN 'Status: Eklampsia' END
      ],' · '),'')
      WHEN 'KEK_ANC' THEN NULLIF(ARRAY_TO_STRING([
        IF(SAFE_CAST(JSON_VALUE(x.value_json,'$.lila_cm') AS FLOAT64) IS NOT NULL,
          CONCAT('LiLA ',CAST(SAFE_CAST(JSON_VALUE(x.value_json,'$.lila_cm') AS FLOAT64) AS STRING),' cm'),NULL),
        CASE JSON_VALUE(x.value_json,'$.kek_status')
          WHEN 'KEK' THEN 'Kategori: KEK'
          WHEN 'RISIKO_KEK' THEN 'Kategori: Risiko KEK'
          WHEN 'TIDAK_KEK' THEN 'Kategori: Tidak KEK' END
      ],' · '),'')
      WHEN 'NON_CEPHALIC_36W_PLUS_RECORDED' THEN CASE JSON_VALUE(x.value_json,'$.fetal_presentation')
        WHEN 'LETAK_BOKONG_LINTANG' THEN 'Letak bokong/lintang'
        WHEN 'KEPALA' THEN 'Letak kepala'
        ELSE CASE WHEN x.within_encounter_conflict OR (x.positive AND x.negative) THEN 'Bukti bertentangan' END END
      ELSE NULL END AS value_text
    FROM UNNEST(p.first_positive_evidence) x
    ORDER BY x.source_system,x.source_encounter_key LIMIT 8
  ) AS first_positive_values,
  ARRAY(
    SELECT AS STRUCT
      CASE WHEN x.source_system IN ('EPUS','SIGIZI','KOBO','SIMRS_PPP','SIMRS_RSAM')
           THEN x.source_system ELSE 'SUMBER_LAIN' END AS source_system,
      x.positive,x.negative,x.within_encounter_conflict,x.source_review_required,
      CASE p.factor_code
      WHEN 'ANEMIA' THEN NULLIF(ARRAY_TO_STRING([
        IF(SAFE_CAST(JSON_VALUE(x.value_json,'$.hb_g_dl') AS FLOAT64) IS NOT NULL,
          CONCAT('Hb ',CAST(SAFE_CAST(JSON_VALUE(x.value_json,'$.hb_g_dl') AS FLOAT64) AS STRING),' g/dL'),NULL),
        CASE JSON_VALUE(x.value_json,'$.hb_category')
          WHEN 'ANEMIA_RINGAN' THEN 'Anemia ringan'
          WHEN 'ANEMIA_SEDANG' THEN 'Anemia sedang'
          WHEN 'ANEMIA_BERAT' THEN 'Anemia berat'
          WHEN 'TIDAK_ANEMIA' THEN 'Tidak anemia'
          WHEN 'TIDAK_DIPERIKSA' THEN 'Hb tidak diperiksa' END
      ],' · '),'')
      WHEN 'HYPERTENSION' THEN NULLIF(ARRAY_TO_STRING([
        IF(SAFE_CAST(JSON_VALUE(x.value_json,'$.sbp_mmhg') AS FLOAT64) IS NOT NULL
          OR SAFE_CAST(JSON_VALUE(x.value_json,'$.dbp_mmhg') AS FLOAT64) IS NOT NULL,
          CONCAT('TD ',COALESCE(CAST(SAFE_CAST(JSON_VALUE(x.value_json,'$.sbp_mmhg') AS FLOAT64) AS STRING),'—'),
            '/',COALESCE(CAST(SAFE_CAST(JSON_VALUE(x.value_json,'$.dbp_mmhg') AS FLOAT64) AS STRING),'—'),' mmHg'),NULL),
        CASE JSON_VALUE(x.value_json,'$.bp_category')
          WHEN 'HIPERTENSI' THEN 'Kategori TD: Hipertensi'
          WHEN 'NORMAL' THEN 'Kategori TD: Normal'
          WHEN 'TIDAK_DIPERIKSA' THEN 'TD tidak diperiksa' END,
        CASE JSON_VALUE(x.value_json,'$.preeclampsia_status')
          WHEN 'HIPERTENSI_DALAM_KEHAMILAN' THEN 'Status: Hipertensi dalam kehamilan'
          WHEN 'PREEKLAMPSIA' THEN 'Status: Preeklampsia'
          WHEN 'EKLAMPSIA' THEN 'Status: Eklampsia' END
      ],' · '),'')
      WHEN 'KEK_ANC' THEN NULLIF(ARRAY_TO_STRING([
        IF(SAFE_CAST(JSON_VALUE(x.value_json,'$.lila_cm') AS FLOAT64) IS NOT NULL,
          CONCAT('LiLA ',CAST(SAFE_CAST(JSON_VALUE(x.value_json,'$.lila_cm') AS FLOAT64) AS STRING),' cm'),NULL),
        CASE JSON_VALUE(x.value_json,'$.kek_status')
          WHEN 'KEK' THEN 'Kategori: KEK'
          WHEN 'RISIKO_KEK' THEN 'Kategori: Risiko KEK'
          WHEN 'TIDAK_KEK' THEN 'Kategori: Tidak KEK' END
      ],' · '),'')
      WHEN 'NON_CEPHALIC_36W_PLUS_RECORDED' THEN CASE JSON_VALUE(x.value_json,'$.fetal_presentation')
        WHEN 'LETAK_BOKONG_LINTANG' THEN 'Letak bokong/lintang'
        WHEN 'KEPALA' THEN 'Letak kepala'
        ELSE CASE WHEN x.within_encounter_conflict OR (x.positive AND x.negative) THEN 'Bukti bertentangan' END END
      ELSE NULL END AS value_text
    FROM UNNEST(p.latest_evidence) x
    ORDER BY x.source_system,x.source_encounter_key LIMIT 8
  ) AS latest_values,
  p.candidate_factor_status,p.evidence_direction,
  p.evidence_quality_status,p.quality_label,p.evidence_presentation_color,
  p.display_color AS original_safety_color,p.original_episode_display_status,
  p.explicit_history_loss,p.episode_or_date_hold,p.factor_evidence_conflict,
  p.latest_source_review_required,p.source_review_positive_highlight,
  (p.display_color='YELLOW' OR p.evidence_quality_status!='NO_REVIEW_FLAG') AS review_required
FROM presentation p JOIN last_run r USING(candidate_run_id)
JOIN snapshot_integrity i USING(candidate_run_id)
),
-- Exact current-run inputs, never archives or production clinical tables.
source_current AS (
  SELECT a.candidate_run_id,a.pregnancy_episode_id,a.source_system,a.source_encounter_key,
    a.anc_date,a.pregnancy_linkage_status,a.source_review_required,a.height_cm,
    a.clinical_detail_json
  FROM `spheres-lombok-barat.matneo_matching.t_anc_encounter_all_sources_hr04_candidate_v1` a
  JOIN last_run r USING(candidate_run_id)
),
risk_current AS (
  SELECT a.candidate_run_id,a.pregnancy_episode_id,a.age_at_hpht_years,a.para,
    a.sigizi_registration_lila_cm,a.registration_kek_risk_provisional
  FROM `spheres-lombok-barat.matneo_matching.t_pregnancy_high_risk_bnba_hr04_candidate_v1` a
  JOIN last_run r USING(candidate_run_id)
),
context_integrity AS (
  SELECT r.candidate_run_id FROM last_run r
  CROSS JOIN (SELECT COUNT(*) AS n FROM source_current) a
  CROSS JOIN (SELECT COUNT(*) AS n,COUNT(DISTINCT pregnancy_episode_id) AS unique_n FROM risk_current) k
  WHERE a.n=r.all_source_rows AND k.n=r.anchor_episodes AND k.n=k.unique_n
),
historical_anc AS (
  SELECT a.candidate_run_id,a.pregnancy_episode_id,a.source_encounter_key,a.anc_date,
    CASE WHEN a.source_system IN ('EPUS','SIGIZI','KOBO','SIMRS_PPP','SIMRS_RSAM')
      THEN a.source_system ELSE 'SUMBER_LAIN' END AS source_system,
    a.source_review_required,a.height_cm,
    IF(a.source_system='SIGIZI',SAFE_CAST(JSON_VALUE(a.clinical_detail_json,'$.prepregnancy_bmi') AS FLOAT64),NULL) AS bmi,
    IF(a.source_system='SIGIZI',UPPER(JSON_VALUE(a.clinical_detail_json,'$.hiv')),NULL) AS hiv,
    IF(a.source_system='SIGIZI',UPPER(JSON_VALUE(a.clinical_detail_json,'$.sifilis')),NULL) AS sifilis,
    IF(a.source_system='SIGIZI',UPPER(JSON_VALUE(a.clinical_detail_json,'$.hepatitis')),NULL) AS hepatitis,
    IF(a.source_system='SIGIZI',UPPER(JSON_VALUE(a.clinical_detail_json,'$.preeclampsia_status')),NULL) AS preeclampsia_status,
    IF(a.source_system='SIGIZI',UPPER(JSON_VALUE(a.clinical_detail_json,'$.fetal_presentation')),NULL) AS fetal_presentation
  FROM source_current a
  WHERE a.pregnancy_linkage_status='DIRECT_LINKED'
    AND a.pregnancy_episode_id IS NOT NULL AND a.anc_date IS NOT NULL
),
-- Exact same positive predicates as HR04G2 original stage 5.
-- These are positive HISTORICAL observations, not a new longitudinal status,
-- negative test, clearance, or new factor membership. Only already-known
-- candidate factors can receive this supplemental source evidence.
historical_events AS (
  SELECT a.candidate_run_id,a.pregnancy_episode_id,f.factor_code,a.anc_date,
    a.source_system,a.source_encounter_key,a.source_review_required,
    CONCAT(f.value_text,' (bukti positif historis)') AS value_text
  FROM historical_anc a
  CROSS JOIN UNNEST([
    STRUCT('SHORT_STATURE' AS factor_code,
      (a.height_cm BETWEEN 100 AND 220 AND a.height_cm<145) AS is_positive,
      CONCAT('Tinggi badan ',CAST(a.height_cm AS STRING),' cm') AS value_text),
    STRUCT('UNDERWEIGHT_PREPREG_BMI',(a.bmi BETWEEN 10 AND 80 AND a.bmi<18.5),
      CONCAT('IMT sebelum hamil ',CAST(a.bmi AS STRING),' kg/m²')),
    STRUCT('HIV_REACTIVE',a.hiv='REAKTIF','Skrining HIV reaktif'),
    STRUCT('SYPHILIS_POSITIVE',a.sifilis='POSITIF','Sifilis positif'),
    STRUCT('HEPATITIS_REPORTED_POSITIVE',a.hepatitis='POSITIF','Hepatitis dilaporkan positif'),
    STRUCT('PREECLAMPSIA',a.preeclampsia_status='PREEKLAMPSIA','Status: Preeklampsia'),
    STRUCT('ECLAMPSIA',a.preeclampsia_status='EKLAMPSIA','Status: Eklampsia'),
    STRUCT('NON_CEPHALIC_PRESENTATION',a.fetal_presentation='LETAK_BOKONG_LINTANG','Letak bokong/lintang')
  ]) f
  JOIN factor_current c ON c.candidate_run_id=a.candidate_run_id
    AND c.pregnancy_episode_id=a.pregnancy_episode_id AND c.factor_code=f.factor_code
  WHERE f.is_positive IS TRUE AND c.candidate_ever_factor IS TRUE
),
historical_day AS (
  SELECT candidate_run_id,pregnancy_episode_id,factor_code,anc_date,
    COUNT(*) AS evidence_count,
    ARRAY_AGG(STRUCT(source_system,TRUE AS positive,FALSE AS negative,
      FALSE AS within_encounter_conflict,source_review_required,value_text)
      ORDER BY source_system,source_encounter_key LIMIT 8) AS evidence_values
  FROM historical_events GROUP BY 1,2,3,4
),
historical_bounds AS (
  SELECT candidate_run_id,pregnancy_episode_id,factor_code,
    MIN(anc_date) AS first_date,MAX(anc_date) AS latest_date
  FROM historical_day GROUP BY 1,2,3
),
-- Context facts from the same materialized cohort/risk snapshot; no fake
-- ANC date or original platform for integrated anchor age/parity.
undated_context AS (
  SELECT c.candidate_run_id,c.pregnancy_episode_id,c.factor_code,
    IF(c.factor_code='KEK_REGISTRATION_PROVISIONAL','SIGIZI','KOHORT_KEHAMILAN') AS source_system,
    CASE
      WHEN c.factor_code='AGE_LT20' AND k.age_at_hpht_years<20
        THEN CONCAT('Usia saat HPHT ',CAST(k.age_at_hpht_years AS STRING),' tahun (konteks kohort)')
      WHEN c.factor_code='AGE_GT35' AND k.age_at_hpht_years>35
        THEN CONCAT('Usia saat HPHT ',CAST(k.age_at_hpht_years AS STRING),' tahun (konteks kohort)')
      WHEN c.factor_code='HIGH_PARITY' AND k.para>=4
        THEN CONCAT('Paritas ',CAST(k.para AS STRING),' (konteks kohort)')
      WHEN c.factor_code='KEK_REGISTRATION_PROVISIONAL' AND k.registration_kek_risk_provisional IS TRUE
        THEN IF(k.sigizi_registration_lila_cm IS NOT NULL,
          CONCAT('LiLA ',CAST(k.sigizi_registration_lila_cm AS STRING),' cm (pendaftaran; perlu konfirmasi)'),
          'Risiko KEK tercatat dari pendaftaran (perlu konfirmasi)')
    END AS value_text
  FROM factor_current c JOIN risk_current k USING(candidate_run_id,pregnancy_episode_id)
  WHERE c.candidate_ever_factor IS TRUE AND c.factor_code IN
    ('AGE_LT20','AGE_GT35','HIGH_PARITY','KEK_REGISTRATION_PROVISIONAL')
),
display_input AS (
  SELECT c.*, b.first_date AS history_first_date,b.latest_date AS history_latest_date,
    h1.evidence_values AS history_first_values,h1.evidence_count AS history_first_count,
    h2.evidence_values AS history_latest_values,h2.evidence_count AS history_latest_count,
    IF(u.value_text IS NULL,[],[STRUCT(u.source_system AS source_system,TRUE AS positive,
      FALSE AS negative,FALSE AS within_encounter_conflict,
      c.factor_code='KEK_REGISTRATION_PROVISIONAL' AS source_review_required,u.value_text AS value_text)]) AS undated_values
  FROM core c JOIN context_integrity i USING(candidate_run_id)
  LEFT JOIN historical_bounds b USING(candidate_run_id,pregnancy_episode_id,factor_code)
  LEFT JOIN historical_day h1 ON h1.candidate_run_id=c.candidate_run_id
    AND h1.pregnancy_episode_id=c.pregnancy_episode_id AND h1.factor_code=c.factor_code
    AND h1.anc_date=b.first_date
  LEFT JOIN historical_day h2 ON h2.candidate_run_id=c.candidate_run_id
    AND h2.pregnancy_episode_id=c.pregnancy_episode_id AND h2.factor_code=c.factor_code
    AND h2.anc_date=b.latest_date
  LEFT JOIN undated_context u ON u.candidate_run_id=c.candidate_run_id
    AND u.pregnancy_episode_id=c.pregnancy_episode_id AND u.factor_code=c.factor_code
)
SELECT d.* EXCEPT(history_first_date,history_latest_date,history_first_values,history_first_count,
  history_latest_values,history_latest_count,undated_values),
  COALESCE(first_positive_date,history_first_date) AS display_first_date,
  COALESCE(last_evidence_date,history_latest_date) AS display_latest_date,
  IF(first_evidence_count>0,first_positive_values,COALESCE(history_first_values,undated_values)) AS display_first_values,
  IF(latest_evidence_count>0,latest_values,COALESCE(history_latest_values,[])) AS display_latest_values,
  IF(first_evidence_count>0,first_evidence_count,COALESCE(history_first_count,ARRAY_LENGTH(undated_values))) AS display_first_count,
  IF(latest_evidence_count>0,latest_evidence_count,COALESCE(history_latest_count,0)) AS display_latest_count
FROM display_input d
;
SELECT 'PASS_EVIDENCE_DISPLAY_CANDIDATE_ONLY' AS qa_status,
  ANY_VALUE(candidate_run_id) AS candidate_run_id,COUNT(*) AS factor_rows,
  COUNT(DISTINCT pregnancy_episode_id) AS tracked_episodes,
  COUNTIF(evidence_presentation_color='GREEN') AS green_factors,
  COUNTIF(evidence_presentation_color='RED') AS red_factors,
  COUNTIF(evidence_presentation_color='YELLOW') AS yellow_factors,
  ARRAY(
    SELECT AS STRUCT factor_code,COUNT(*) AS factor_rows,
      COUNTIF(ARRAY_LENGTH(display_first_values)>0) AS with_initial_or_context_evidence,
      COUNTIF(ARRAY_LENGTH(display_latest_values)>0) AS with_latest_evidence,
      COUNTIF(display_first_date IS NULL AND ARRAY_LENGTH(display_first_values)>0) AS undated_context_rows,
      COUNTIF(EXISTS(SELECT 1 FROM UNNEST(display_first_values) x WHERE x.value_text IS NOT NULL)) AS with_initial_value,
      COUNTIF(EXISTS(SELECT 1 FROM UNNEST(display_latest_values) x WHERE x.value_text IS NOT NULL)) AS with_latest_value
    FROM _after GROUP BY factor_code ORDER BY factor_code
  ) AS by_factor,
  'NO_PRODUCTION_WRITES_OR_CLINICAL_RELEASE' AS scope
FROM _after;
