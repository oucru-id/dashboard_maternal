function getFacilityData(filters) {
  const requestId = newRequestId_();
  const user = requireAuthorizedUser_([]);
  const where = buildEpisodeWhere_(filters, user, 'e');
  const base = appTable_(MATNEO_CONFIG.BASE_VIEW);
  const groupExpression = where.normalized.facility
    ? "COALESCE(NULLIF(TRIM(desakel),''),'Desa/kelurahan belum tercatat')"
    : "COALESCE(NULLIF(TRIM(faskes_anc),''),'Fasilitas belum tercatat')";
  const summarySql = 'SELECT ' + groupExpression + ' location_name, COUNT(*) total_episodes, ' +
    "COUNTIF(dashboard_monitoring_group='01_POTENTIAL_ONGOING') potential_ongoing, " +
    'COUNTIF(v3_combined_specific_evidence) high_risk_evidence, SAFE_DIVIDE(COUNTIF(v3_combined_specific_evidence),COUNT(*)) risk_rate, ' +
    'COUNTIF(latest_high_risk_evidence) latest_screening_risk, COUNTIF(ever_critical_screening_signal) critical_history, ' +
    'COUNTIF(v3_review_required_final) review_required, COUNTIF(v3_no_linked_anc_data_gap) no_linked_anc, ' +
    "COUNTIF(dashboard_monitoring_group IN ('02_RECENTLY_PAST_HPL','03_LONG_OVERDUE_OUTCOME_MISSING')) outcome_confirmation_required " +
    'FROM ' + base + ' e WHERE ' + where.sql + ' GROUP BY location_name ORDER BY high_risk_evidence DESC';
  const statusSql = 'SELECT ' + groupExpression + ' location_name, v3_integrated_status status_code, COUNT(*) episode_count ' +
    'FROM ' + base + ' e WHERE ' + where.sql + ' GROUP BY location_name,status_code ORDER BY location_name,episode_count DESC';
  const heatmapSql = "SELECT " + groupExpression + " location_name, IF(raw_factor='KEK_ANC','KEK',raw_factor) factor_code, COUNT(DISTINCT pregnancy_episode_id) episode_count " +
    'FROM ' + base + ' e, UNNEST(e.ever_risk_factors) raw_factor WHERE ' + where.sql +
    ' GROUP BY location_name,factor_code ORDER BY episode_count DESC LIMIT 500';
  const prefix = 'facility:' + user.email + ':' + JSON.stringify(where.normalized);
  const data = {
    level: where.normalized.facility ? 'DESA' : 'PUSKESMAS',
    summary: cachedQueryRows_(prefix + ':summary', summarySql, where.params, { requestId: requestId, maxResults: 500 }),
    statuses: cachedQueryRows_(prefix + ':status', statusSql, where.params, { requestId: requestId, maxResults: 1000 }),
    heatmap: cachedQueryRows_(prefix + ':heatmap', heatmapSql, where.params, { requestId: requestId, maxResults: 500 })
  };
  auditAccess_(user, 'VIEW_FACILITY_MONITORING', 'AGGREGATE', '', data.summary.length, requestId, { filters: where.normalized });
  return response_(data, requestId);
}
