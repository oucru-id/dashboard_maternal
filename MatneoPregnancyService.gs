/** Pregnancy-episode search, mother episode list, and overview for MATNEO 2.0. */

function normalizeMatneoSearchRequest_(rawRequest) {
  const input = rawRequest || {};
  const searchType = String(input.searchType || 'NAME').trim().toUpperCase();
  if (['NAME', 'NIK', 'EPISODE_ID', 'PUSKESMAS', 'DESA'].indexOf(searchType) === -1) {
    throw matneoClientError_('Jenis pencarian tidak valid.', 'INVALID_SEARCH_TYPE');
  }
  const query = normalizeMatneoText_(input.query, 'Kata pencarian', 200);
  if (!query) {
    throw matneoClientError_('Kata pencarian wajib diisi.', 'SEARCH_QUERY_REQUIRED');
  }
  if (searchType === 'NAME' && query.length < 2) {
    throw matneoClientError_('Masukkan minimal 2 karakter untuk pencarian nama.', 'SEARCH_QUERY_REQUIRED');
  }
  if (searchType === 'NIK' && !/^\d{16}$/.test(query.replace(/\D/g, ''))) {
    throw matneoClientError_('NIK harus terdiri dari 16 digit.', 'INVALID_NIK');
  }
  const filters = normalizeMatneoCommonFilters_(input.filters);
  if (searchType === 'PUSKESMAS') filters.puskesmas = query;
  if (searchType === 'DESA') filters.desa = query;
  return {
    searchType: searchType,
    query: searchType === 'NIK' ? query.replace(/\D/g, '') : query,
    filters: filters,
    page: matneoPageRequest_(input.page, input.pageSize)
  };
}

function matneoSearchPredicate_(request, params, alias) {
  const a = alias || 'a';
  if (request.searchType === 'PUSKESMAS' || request.searchType === 'DESA') return '1 = 1';
  if (request.searchType === 'NIK') {
    params.push(toBQParam_('search_nik', 'STRING', request.query));
    return "REGEXP_REPLACE(CAST(" + a + ".nik AS STRING), r'[^0-9]', '') = @search_nik";
  }
  if (request.searchType === 'EPISODE_ID') {
    params.push(toBQParam_('search_episode_id', 'STRING', request.query));
    return a + '.pregnancy_episode_id = @search_episode_id';
  }
  params.push(toBQParam_('search_name', 'STRING', request.query));
  return 'CONTAINS_SUBSTR(NORMALIZE_AND_CASEFOLD(' + a + '.nama_ibu), NORMALIZE_AND_CASEFOLD(@search_name))';
}

function matneoEpisodeListSelect_(actor, alias, riskAlias) {
  const a = alias || 'a';
  const r = riskAlias || 'r';
  return [
    a + '.pregnancy_episode_id, ' + a + '.nama_ibu,',
    matneoNikSelectSql_(a + '.nik', actor) + ',',
    a + '.desa, ' + a + '.puskesmas_registry_raw, ' + a + '.puskesmas_group_candidate,',
    a + '.puskesmas_mapping_status, ' + a + '.hpht, ' + a + '.hpl,',
    a + '.status_kehamilan, ' + a + '.tanggal_persalinan, ' + a + '.tanggal_abortus,',
    a + '.recorded_anc_dates, ' + a + '.linked_anc_source_encounters, ' + a + '.has_linked_anc,',
    r + '.risk_summary_status, ' + r + '.ever_risk_factors,',
    r + '.latest_supported_risk_factors, ' + r + '.has_latest_evidence_conflict'
  ].join('\n    ');
}

function searchMatneoPregnancyEpisodes(rawRequest) {
  return runMatneoOperation_('searchMatneoPregnancyEpisodes', function() {
    const actor = requireMatneoActor_(MATNEO_PERMISSIONS_.SEARCH_EPISODES);
    assertMatneoGeographicScope_(actor);
    const request = normalizeMatneoSearchRequest_(rawRequest);
    const params = [];
    const searchPredicate = matneoSearchPredicate_(request, params, 'a');
    const filterPredicate = matneoEpisodeFilterSql_(request.filters, params, 'a', 'r');
    params.push(toBQParam_('page_size', 'INT64', request.page.pageSize));
    params.push(toBQParam_('page_offset', 'INT64', request.page.offset));
    const rows = queryMatneoObjects_([
      'SELECT ' + matneoEpisodeListSelect_(actor, 'a', 'r') + ',',
      '  COUNT(*) OVER() AS total_count',
      'FROM ' + getMatneoTablePath_('ANC_APP_VIEW') + ' a',
      'LEFT JOIN ' + getMatneoTablePath_('HIGH_RISK') + ' r USING (pregnancy_episode_id)',
      'WHERE (' + searchPredicate + ')',
      '  AND ' + filterPredicate,
      'ORDER BY a.nama_ibu, a.hpht DESC, a.pregnancy_episode_id',
      'LIMIT @page_size OFFSET @page_offset'
    ].join('\n'), params, { maxRows: request.page.pageSize });
    const total = rows.length ? Number(rows[0].total_count || 0) : 0;
    rows.forEach(function(row) { delete row.total_count; });
    logMatneoAccess_(actor, 'SEARCH_EPISODES', 'SEARCH', null, { resultCount: rows.length });
    return {
      rows: rows,
      page: request.page.page,
      pageSize: request.page.pageSize,
      total: total,
      hasNext: request.page.offset + rows.length < total
    };
  });
}

function getMatneoMotherEpisodes(pregnancyEpisodeId) {
  return runMatneoOperation_('getMatneoMotherEpisodes', function() {
    const actor = requireMatneoActor_(MATNEO_PERMISSIONS_.VIEW_EPISODE);
    assertMatneoGeographicScope_(actor);
    const episodeId = validateMatneoEpisodeId_(pregnancyEpisodeId);
    const rows = queryMatneoObjects_([
      'WITH selected AS (',
      '  SELECT pregnancy_episode_id, nik',
      '  FROM ' + getMatneoTablePath_('ANC_APP_VIEW'),
      '  WHERE pregnancy_episode_id = @pregnancy_episode_id',
      '  LIMIT 1',
      ')',
      'SELECT ' + matneoEpisodeListSelect_(actor, 'a', 'r'),
      'FROM ' + getMatneoTablePath_('ANC_APP_VIEW') + ' a',
      'LEFT JOIN ' + getMatneoTablePath_('HIGH_RISK') + ' r USING (pregnancy_episode_id)',
      'CROSS JOIN selected s',
      'WHERE a.pregnancy_episode_id = s.pregnancy_episode_id',
      '   OR (s.nik IS NOT NULL AND a.nik = s.nik)',
      'ORDER BY a.hpht DESC, a.hpl DESC, a.pregnancy_episode_id'
    ].join('\n'), [toBQParam_('pregnancy_episode_id', 'STRING', episodeId)], { maxRows: 100 });
    logMatneoAccess_(actor, 'LIST_MOTHER_EPISODES', 'PREGNANCY', episodeId, {
      resultCount: rows.length
    });
    return rows;
  });
}

function getMatneoPregnancyOverview(pregnancyEpisodeId) {
  return runMatneoOperation_('getMatneoPregnancyOverview', function() {
    const actor = requireMatneoActor_(MATNEO_PERMISSIONS_.VIEW_EPISODE);
    assertMatneoGeographicScope_(actor);
    const episodeId = validateMatneoEpisodeId_(pregnancyEpisodeId);
    const rows = queryMatneoObjects_([
      'SELECT a.pregnancy_episode_id, a.nama_ibu,',
      '  ' + matneoNikSelectSql_('a.nik', actor) + ',',
      '  ' + (actor.canViewFullNik ? 'a.alamat' : 'CAST(NULL AS STRING)') + ' AS alamat,',
      '  a.desa, a.puskesmas_registry_raw, a.puskesmas_group_candidate,',
      '  a.puskesmas_mapping_status, a.hpht, a.hpl, a.status_kehamilan,',
      '  a.tanggal_persalinan, a.tanggal_abortus, a.recorded_anc_dates,',
      '  a.linked_anc_source_encounters, a.first_recorded_anc_date,',
      '  a.last_recorded_anc_date, a.reported_k1_k6, a.anc_12t_documentation,',
      '  a.has_linked_anc, r.risk_summary_status, r.ever_risk_factors,',
      '  r.latest_supported_risk_factors, r.has_latest_evidence_conflict,',
      '  r.latest_conflicting_factor_codes, r.risk_evidence_coverage_status,',
      '  r.ever_critical_screening_signal, r.logic_version AS risk_logic_version,',
      '  r.assessed_at AS risk_assessed_at',
      'FROM ' + getMatneoTablePath_('ANC_APP_VIEW') + ' a',
      'LEFT JOIN ' + getMatneoTablePath_('HIGH_RISK') + ' r USING (pregnancy_episode_id)',
      'WHERE a.pregnancy_episode_id = @pregnancy_episode_id',
      'LIMIT 1'
    ].join('\n'), [toBQParam_('pregnancy_episode_id', 'STRING', episodeId)], { maxRows: 1 });
    const result = rows.length ? rows[0] : null;
    logMatneoAccess_(actor, 'OPEN_EPISODE_OVERVIEW', 'PREGNANCY', episodeId, {
      resultCount: result ? 1 : 0
    });
    return result;
  });
}
