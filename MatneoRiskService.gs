/** BNBA and evidence-based high-risk read endpoints over the canonical V2 table. */

function normalizeMatneoRiskRequest_(rawRequest) {
  const input = rawRequest || {};
  const factorCode = String(input.factorCode || '').trim().toUpperCase();
  const evidenceMode = String(input.evidenceMode || 'LATEST').trim().toUpperCase();
  const sort = String(input.sort || 'RISK').trim().toUpperCase();
  if (factorCode && MATNEO_RISK_FACTOR_CODES_.indexOf(factorCode) === -1) {
    throw matneoClientError_('Faktor risiko tidak valid.', 'INVALID_RISK_FACTOR');
  }
  if (['LATEST', 'EVER'].indexOf(evidenceMode) === -1) {
    throw matneoClientError_('Mode evidence tidak valid.', 'INVALID_EVIDENCE_MODE');
  }
  if (['RISK', 'NAME', 'HPL', 'ANC'].indexOf(sort) === -1) {
    throw matneoClientError_('Urutan BNBA tidak valid.', 'INVALID_SORT');
  }
  return {
    filters: normalizeMatneoCommonFilters_(input.filters),
    factorCode: factorCode || null,
    evidenceMode: evidenceMode,
    latestConflictOnly: input.latestConflictOnly === true,
    criticalSignalOnly: input.criticalSignalOnly === true,
    sort: sort,
    page: matneoPageRequest_(input.page, input.pageSize)
  };
}

function matneoRiskSortSql_(sort) {
  if (sort === 'NAME') return 'r.nama_ibu, r.hpht DESC, r.pregnancy_episode_id';
  if (sort === 'HPL') return 'r.hpl IS NULL, r.hpl, r.nama_ibu';
  if (sort === 'ANC') return 'r.last_anc_date DESC NULLS LAST, r.nama_ibu';
  return [
    "CASE r.risk_summary_status WHEN 'HIGH_RISK_EVIDENCE' THEN 1",
    "  WHEN 'HISTORY_OF_RISK_OR_UNRESOLVED_CURRENT' THEN 2",
    "  WHEN 'INSUFFICIENT_ANC_EVIDENCE' THEN 3 WHEN 'NOT_ASSESSABLE' THEN 4 ELSE 5 END,",
    'r.latest_risk_factor_count DESC, r.last_anc_date DESC NULLS LAST, r.nama_ibu'
  ].join('\n');
}

function getMatneoHighRiskPregnancies(rawRequest) {
  return runMatneoOperation_('getMatneoHighRiskPregnancies', function() {
    const actor = requireMatneoActor_(MATNEO_PERMISSIONS_.VIEW_HIGH_RISK);
    assertMatneoGeographicScope_(actor);
    const request = normalizeMatneoRiskRequest_(rawRequest);
    const params = [];
    const where = [matneoEpisodeFilterSql_(request.filters, params, 'a', 'r')];
    if (request.factorCode) {
      const factorField = request.evidenceMode === 'EVER'
        ? 'r.ever_risk_factors'
        : 'r.latest_supported_risk_factors';
      where.push('@risk_factor IN UNNEST(IFNULL(' + factorField + ', CAST([] AS ARRAY<STRING>)))');
      params.push(toBQParam_('risk_factor', 'STRING', request.factorCode));
    }
    if (request.latestConflictOnly) where.push('r.has_latest_evidence_conflict IS TRUE');
    if (request.criticalSignalOnly) where.push('r.ever_critical_screening_signal IS TRUE');
    params.push(toBQParam_('page_size', 'INT64', request.page.pageSize));
    params.push(toBQParam_('page_offset', 'INT64', request.page.offset));
    const rows = queryMatneoObjects_([
      'SELECT r.pregnancy_episode_id, r.nama_ibu,',
      '  ' + matneoNikSelectSql_('r.nik', actor) + ',',
      '  r.desa, r.puskesmas_registry_raw, r.puskesmas_group_candidate,',
      '  r.puskesmas_mapping_status, r.hpht, r.hpl, r.status_kehamilan,',
      '  r.recorded_anc_dates, r.linked_anc_source_encounters, r.last_anc_date,',
      '  r.risk_summary_status, r.ever_risk_factors, r.latest_supported_risk_factors,',
      '  r.ever_risk_factor_count, r.latest_risk_factor_count,',
      '  r.has_latest_evidence_conflict, r.latest_conflicting_factor_codes,',
      '  r.ever_critical_screening_signal, r.risk_evidence_coverage_status,',
      '  COUNT(*) OVER() AS total_count',
      'FROM ' + getMatneoTablePath_('HIGH_RISK') + ' r',
      'JOIN ' + getMatneoTablePath_('ANC_APP_VIEW') + ' a USING (pregnancy_episode_id)',
      'WHERE ' + where.join('\n  AND '),
      'ORDER BY ' + matneoRiskSortSql_(request.sort),
      'LIMIT @page_size OFFSET @page_offset'
    ].join('\n'), params, { maxRows: request.page.pageSize });
    const total = rows.length ? Number(rows[0].total_count || 0) : 0;
    rows.forEach(function(row) { delete row.total_count; });
    logMatneoAccess_(actor, 'OPEN_HIGH_RISK_BNBA', 'HIGH_RISK', null, {
      resultCount: rows.length
    });
    return {
      rows: rows,
      page: request.page.page,
      pageSize: request.page.pageSize,
      total: total,
      hasNext: request.page.offset + rows.length < total,
      evidenceMode: request.evidenceMode
    };
  });
}

function getMatneoPregnancyRiskDetail(pregnancyEpisodeId) {
  return runMatneoOperation_('getMatneoPregnancyRiskDetail', function() {
    const actor = requireMatneoActor_(MATNEO_PERMISSIONS_.VIEW_HIGH_RISK);
    assertMatneoGeographicScope_(actor);
    const episodeId = validateMatneoEpisodeId_(pregnancyEpisodeId);
    const rows = queryMatneoObjects_([
      'SELECT pregnancy_episode_id, nama_ibu,',
      '  ' + matneoNikSelectSql_('nik', actor) + ',',
      '  desa, puskesmas_registry_raw, puskesmas_group_candidate,',
      '  puskesmas_mapping_status, hpht, hpl, status_kehamilan,',
      '  tanggal_persalinan, tanggal_abortus, age_at_hpht_years, gravida, para,',
      '  linked_anc_source_encounters, recorded_anc_dates, first_anc_date, last_anc_date,',
      '  anc_source_systems, review_source_rows, encounters_with_screening_fields,',
      '  min_recorded_height_cm, min_recorded_lila_cm, min_recorded_hb_g_dl,',
      '  max_recorded_sbp, max_recorded_dbp, anemia_latest_status,',
      '  hypertension_latest_status, kek_latest_status, non_cephalic_36w_latest_status,',
      '  ever_risk_factors, latest_supported_risk_factors,',
      '  has_latest_evidence_conflict, latest_conflicting_factor_codes,',
      '  ever_critical_screening_signal, risk_evidence_coverage_status,',
      '  risk_summary_status, risk_assessment_level, risk_evidence_sample,',
      '  catalog_factors_not_assessed_v1, logic_version, assessed_at',
      'FROM ' + getMatneoTablePath_('HIGH_RISK'),
      'WHERE pregnancy_episode_id = @pregnancy_episode_id',
      'LIMIT 1'
    ].join('\n'), [toBQParam_('pregnancy_episode_id', 'STRING', episodeId)], { maxRows: 1 });
    const result = rows.length ? rows[0] : null;
    logMatneoAccess_(actor, 'OPEN_RISK_DETAIL', 'PREGNANCY', episodeId, {
      resultCount: result ? 1 : 0
    });
    return result;
  });
}
