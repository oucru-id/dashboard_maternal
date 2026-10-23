function getClinicalRiskData(filters) {
  const requestId = newRequestId_();
  const user = requireAuthorizedUser_([]);
  const where = buildEpisodeWhere_(filters, user, 'e');
  const base = appTable_(MATNEO_CONFIG.BASE_VIEW);
  const factorSql = "SELECT IF(raw_factor='KEK_ANC','KEK',raw_factor) factor_code, COUNT(DISTINCT pregnancy_episode_id) episode_count, " +
    "COUNT(DISTINCT IF(IF(raw_factor='KEK_ANC','KEK',raw_factor) IN UNNEST(latest_supported_risk_factors),pregnancy_episode_id,NULL)) latest_count " +
    'FROM ' + base + ' e, UNNEST(e.ever_risk_factors) raw_factor WHERE ' + where.sql + ' GROUP BY factor_code ORDER BY episode_count DESC';
  const distributionSql = 'SELECT ARRAY_LENGTH(ever_risk_factors) factor_count, COUNT(*) episode_count FROM ' + base +
    ' e WHERE ' + where.sql + ' GROUP BY factor_count ORDER BY factor_count';
  const combinationSql = 'SELECT ARRAY_TO_STRING(ARRAY(SELECT factor FROM UNNEST(ever_risk_factors) factor ORDER BY factor), \' + \') combination, ' +
    'COUNT(*) episode_count FROM ' + base + ' e WHERE ' + where.sql + ' AND ARRAY_LENGTH(ever_risk_factors)>0 ' +
    'GROUP BY combination ORDER BY episode_count DESC LIMIT 15';
  const monitoringSql = "SELECT dashboard_monitoring_group monitoring_group, IF(raw_factor='KEK_ANC','KEK',raw_factor) factor_code, COUNT(DISTINCT pregnancy_episode_id) episode_count " +
    'FROM ' + base + ' e, UNNEST(e.ever_risk_factors) raw_factor WHERE ' + where.sql +
    ' GROUP BY monitoring_group,factor_code ORDER BY monitoring_group,episode_count DESC';
  const facilitySql = "SELECT COALESCE(NULLIF(TRIM(faskes_anc),''),'Fasilitas belum tercatat') facility_name, IF(raw_factor='KEK_ANC','KEK',raw_factor) factor_code, " +
    'COUNT(DISTINCT pregnancy_episode_id) episode_count FROM ' + base + ' e, UNNEST(e.ever_risk_factors) raw_factor WHERE ' +
    where.sql + ' GROUP BY facility_name,factor_code ORDER BY episode_count DESC LIMIT 500';
  const diagnosisSql = 'SELECT dx.diagnosis diagnosis_name, dx.mapping_group diagnosis_group, COUNT(DISTINCT e.pregnancy_episode_id) episode_count FROM ' +
    base + ' e, UNNEST(e.v3_all_recorded_diagnoses) dx WHERE ' + where.sql +
    ' GROUP BY diagnosis_name, diagnosis_group ORDER BY episode_count DESC LIMIT 20';
  const numericSql = 'SELECT min_recorded_hb_g_dl min_hb, min_recorded_lila_cm min_lila, min_recorded_height_cm min_height, ' +
    'max_recorded_sbp max_systolic, max_recorded_dbp max_diastolic FROM ' + base + ' e WHERE ' + where.sql +
    ' AND (min_recorded_hb_g_dl IS NOT NULL OR min_recorded_lila_cm IS NOT NULL OR max_recorded_sbp IS NOT NULL) LIMIT 2000';
  const prefix = 'clinical:' + user.email + ':' + JSON.stringify(where.normalized);
  const data = {
    factors: cachedQueryRows_(prefix + ':factors', factorSql, where.params, { requestId: requestId, maxResults: 50 }),
    factorCountDistribution: cachedQueryRows_(prefix + ':distribution', distributionSql, where.params, { requestId: requestId, maxResults: 30 }),
    combinations: cachedQueryRows_(prefix + ':combination', combinationSql, where.params, { requestId: requestId, maxResults: 15 }),
    byMonitoringGroup: cachedQueryRows_(prefix + ':monitoring', monitoringSql, where.params, { requestId: requestId, maxResults: 100 }),
    byFacility: cachedQueryRows_(prefix + ':facility', facilitySql, where.params, { requestId: requestId, maxResults: 500 }),
    diagnoses: cachedQueryRows_(prefix + ':diagnoses', diagnosisSql, where.params, { requestId: requestId, maxResults: 30 }),
    numericEvidence: cachedQueryRows_(prefix + ':numeric', numericSql, where.params, { requestId: requestId, maxResults: 2000 })
  };
  auditAccess_(user, 'VIEW_CLINICAL_PROFILE', 'AGGREGATE', '', data.factors.length, requestId, { filters: where.normalized });
  return response_(data, requestId);
}
