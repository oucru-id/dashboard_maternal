function getOverviewData(filters) {
  const requestId = newRequestId_();
  const user = requireAuthorizedUser_([]);
  const where = buildEpisodeWhere_(filters, user, 'e');
  const base = appTable_(MATNEO_CONFIG.BASE_VIEW);
  const cachePrefix = 'overview:' + user.email + ':' + JSON.stringify(where.normalized);

  const kpiSql = 'SELECT COUNT(*) total_episodes, ' +
    'COUNTIF(v3_combined_specific_evidence) high_risk_evidence, ' +
    'SAFE_DIVIDE(COUNTIF(v3_combined_specific_evidence),COUNT(*)) high_risk_rate, ' +
    'COUNTIF(latest_high_risk_evidence) latest_screening_risk, ' +
    'COUNTIF(v3_has_specific_diagnosis) recorded_specific_diagnosis, ' +
    'COUNTIF(v3_review_required_final) review_required, ' +
    'COUNTIF(ever_critical_screening_signal) critical_history, ' +
    'COUNTIF(v3_no_linked_anc_data_gap) no_linked_anc, ' +
    'COUNTIF(v3_has_suspect_coding) suspect_coding, ' +
    "COUNTIF(dashboard_monitoring_group IN ('02_RECENTLY_PAST_HPL','03_LONG_OVERDUE_OUTCOME_MISSING')) outcome_confirmation_required, " +
    'MAX(published_at) published_at, MAX(dashboard_as_of_date) dashboard_as_of_date ' +
    'FROM ' + base + ' e WHERE ' + where.sql;
  const groupSql = 'SELECT v3_integrated_status code, COUNT(*) episode_count FROM ' + base + ' e WHERE ' + where.sql + ' GROUP BY code ORDER BY episode_count DESC';
  const monitoringSql = 'SELECT dashboard_monitoring_group code, COUNT(*) episode_count, COUNTIF(v3_combined_specific_evidence) risk_count, ' +
    'COUNTIF(v3_review_required_final) review_count FROM ' + base + ' e WHERE ' + where.sql + ' GROUP BY code ORDER BY code';
  const factorSql = "SELECT IF(raw_factor='KEK_ANC','KEK',raw_factor) factor_code, COUNT(DISTINCT pregnancy_episode_id) episode_count FROM " + base + ' e, ' +
    'UNNEST(e.ever_risk_factors) raw_factor WHERE ' + where.sql + ' GROUP BY factor_code ORDER BY episode_count DESC LIMIT 15';
  const facilitySql = 'SELECT COALESCE(NULLIF(TRIM(faskes_anc),\'\'),\'Fasilitas belum tercatat\') facility_name, COUNT(*) episode_count, ' +
    'COUNTIF(v3_combined_specific_evidence) risk_count, SAFE_DIVIDE(COUNTIF(v3_combined_specific_evidence),COUNT(*)) risk_rate ' +
    'FROM ' + base + ' e WHERE ' + where.sql + ' GROUP BY facility_name ORDER BY risk_count DESC LIMIT 15';
  const qualitySql = 'SELECT COUNTIF(v3_review_required_final) review_required, COUNTIF(v3_has_suspect_coding) suspect_coding, ' +
    'COUNTIF(has_latest_evidence_conflict) evidence_conflict, COUNTIF(v3_no_linked_anc_data_gap) no_linked_anc ' +
    'FROM ' + base + ' e WHERE ' + where.sql;

  const data = {
    kpis: (cachedQueryRows_(cachePrefix + ':kpi', kpiSql, where.params, { requestId: requestId, maxResults: 1 })[0] || {}),
    evidenceStatuses: cachedQueryRows_(cachePrefix + ':status', groupSql, where.params, { requestId: requestId, maxResults: 20 }),
    monitoringGroups: cachedQueryRows_(cachePrefix + ':monitoring', monitoringSql, where.params, { requestId: requestId, maxResults: 10 }),
    riskFactors: cachedQueryRows_(cachePrefix + ':factors', factorSql, where.params, { requestId: requestId, maxResults: 15 }),
    facilities: cachedQueryRows_(cachePrefix + ':facilities', facilitySql, where.params, { requestId: requestId, maxResults: 15 }),
    dataQuality: (cachedQueryRows_(cachePrefix + ':quality', qualitySql, where.params, { requestId: requestId, maxResults: 1 })[0] || {}),
    trend: getTrendData_(where.normalized, user, requestId)
  };
  auditAccess_(user, 'VIEW_OVERVIEW', 'AGGREGATE', '', Number(data.kpis.total_episodes || 0), requestId, { filters: where.normalized });
  return response_(data, requestId);
}

function getTrendData_(filters, user, requestId) {
  const unsupported = filters.hphtFrom || filters.hphtTo || filters.village || filters.integratedStatus ||
    filters.riskFactor || filters.qualityFlag || (filters.reviewState && filters.reviewState !== 'ALL') ||
    (filters.ancAvailability && filters.ancAvailability !== 'ALL') || filters.ancFrom || filters.ancTo;
  if (unsupported) return { rows: [], message: 'Tren belum tersedia untuk kombinasi filter ini karena snapshot tidak menyimpan dimensi tersebut.' };

  const clauses = ['1=1'];
  const params = [];
  if (filters.monitoringGroup) { clauses.push('monitoring_group=@trend_monitoring'); params.push(bqScalarParam_('trend_monitoring', 'STRING', filters.monitoringGroup)); }
  if (filters.facility) { clauses.push('facility_name=@trend_facility'); params.push(bqScalarParam_('trend_facility', 'STRING', filters.facility)); }
  if (user.role === MATNEO_ROLES.PUSKESMAS || (user.role === MATNEO_ROLES.REVIEWER && user.facility_scopes.length)) {
    clauses.push('facility_name IN UNNEST(@trend_authorized_facilities)');
    params.push(bqArrayParam_('trend_authorized_facilities', 'STRING', user.facility_scopes));
  }
  const sql = 'SELECT snapshot_date, SUM(episode_count) episode_count, SUM(high_risk_evidence_count) high_risk_evidence_count, ' +
    'SUM(review_required_count) review_required_count FROM ' + appTable_(MATNEO_CONFIG.SNAPSHOT_TABLE) +
    ' WHERE ' + clauses.join(' AND ') + ' GROUP BY snapshot_date ORDER BY snapshot_date DESC LIMIT 90';
  try {
    const rows = cachedQueryRows_('trend:' + user.email + ':' + JSON.stringify(filters), sql, params, { requestId: requestId, maxResults: 90 }).reverse();
    return { rows: rows, message: rows.length ? '' : 'Snapshot harian belum terkumpul.' };
  } catch (error) {
    return { rows: [], message: 'Snapshot harian belum tersedia. Jalankan daily_snapshot.sql setelah refresh V3.' };
  }
}
