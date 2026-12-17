/** Read-only data-quality indicators and reviewer queue for MATNEO 2.0. */

function getMatneoDataQualitySummary(rawFilters) {
  return runMatneoOperation_('getMatneoDataQualitySummary', function() {
    const actor = requireMatneoActor_(MATNEO_PERMISSIONS_.VIEW_DATA_QUALITY);
    assertMatneoGeographicScope_(actor);
    const filters = normalizeMatneoCommonFilters_(rawFilters);
    const params = [];
    const episodeFilter = matneoEpisodeFilterSql_(filters, params, 'a', 'r');
    const unlinkedFilter = matneoUnlinkedFilterSql_(filters, params, 'e');
    const rows = queryMatneoObjects_([
      'WITH scoped AS (',
      '  SELECT a.pregnancy_episode_id, a.has_linked_anc, a.puskesmas_mapping_status,',
      '    r.has_latest_evidence_conflict, r.risk_evidence_coverage_status',
      '  FROM ' + getMatneoTablePath_('ANC_APP_VIEW') + ' a',
      '  LEFT JOIN ' + getMatneoTablePath_('HIGH_RISK') + ' r USING (pregnancy_episode_id)',
      '  WHERE ' + episodeFilter,
      ')',
      'SELECT',
      '  (SELECT COUNT(*) FROM scoped) AS pregnancy_episodes,',
      '  (SELECT COUNTIF(NOT has_linked_anc) FROM scoped) AS episodes_without_linked_anc,',
      "  (SELECT COUNTIF(puskesmas_mapping_status != 'MATCHED_PUSKESMAS_NAME') FROM scoped)",
      '    AS puskesmas_unmapped,',
      '  (SELECT COUNTIF(IFNULL(has_latest_evidence_conflict, FALSE)) FROM scoped)',
      '    AS latest_evidence_conflicts,',
      "  (SELECT COUNTIF(risk_evidence_coverage_status IS NULL OR risk_evidence_coverage_status != 'LINKED_ANC_WITH_SCREENING_FIELDS')",
      '   FROM scoped) AS missing_or_insufficient_risk_evidence,',
      '  (SELECT COUNT(*) FROM ' + getMatneoTablePath_('ANC_ENCOUNTERS') + ' e',
      '   WHERE ' + unlinkedFilter + ') AS unlinked_anc_source_encounters,',
      '  (SELECT COUNT(*) FROM ' + getMatneoTablePath_('ANC_ENCOUNTERS') + ' e',
      '   JOIN scoped s USING (pregnancy_episode_id)',
      "   WHERE e.pregnancy_linkage_status = 'DIRECT_LINKED' AND e.possible_duplicate IS TRUE)",
      '    AS possible_overlap_source_rows,',
      '  (SELECT COUNT(DISTINCT TO_JSON_STRING(STRUCT(e.pregnancy_episode_id, e.anc_date)))',
      '   FROM ' + getMatneoTablePath_('ANC_ENCOUNTERS') + ' e',
      '   JOIN scoped s USING (pregnancy_episode_id)',
      "   WHERE e.pregnancy_linkage_status = 'DIRECT_LINKED' AND e.possible_duplicate IS TRUE)",
      '    AS possible_overlap_episode_dates'
    ].join('\n'), params, { maxRows: 1 });
    const summary = rows.length ? rows[0] : {};
    logMatneoAccess_(actor, 'OPEN_DATA_QUALITY', 'DATA_QUALITY', null, {
      resultCount: summary.pregnancy_episodes || 0
    });
    return {
      filters: filters,
      summary: summary,
      unlinkedAncScopeNote: filters.puskesmas || filters.desa || filters.pregnancyStatus || filters.riskStatus
        ? 'ANC belum tertaut hanya mengikuti filter sumber dan tanggal; filter episode/wilayah tidak diterapkan karena belum memiliki episode definitif.'
        : null,
      generatedAt: new Date().toISOString()
    };
  });
}

function getMatneoUnlinkedAncQueue(rawRequest) {
  return runMatneoOperation_('getMatneoUnlinkedAncQueue', function() {
    const actor = requireMatneoActor_(MATNEO_PERMISSIONS_.VIEW_REVIEW_QUEUE);
    assertMatneoGeographicScope_(actor);
    const input = rawRequest || {};
    const filters = normalizeMatneoCommonFilters_(input.filters);
    const page = matneoPageRequest_(input.page, input.pageSize);
    const params = [];
    const where = matneoUnlinkedFilterSql_(filters, params, 'e');
    params.push(toBQParam_('page_size', 'INT64', page.pageSize));
    params.push(toBQParam_('page_offset', 'INT64', page.offset));
    const rows = queryMatneoObjects_([
      'SELECT e.source_encounter_key, e.source_system, e.anc_date,',
      '  ' + matneoNikSelectSql_('e.maternal_nik', actor) + ',',
      '  e.facility_name, e.facility_recorded_id, e.pregnancy_linkage_status,',
      '  e.source_review_required, e.facility_review_required,',
      '  e.encounter_overlap_status, e.logic_version, e.built_at,',
      '  COUNT(*) OVER() AS total_count',
      'FROM ' + getMatneoTablePath_('ANC_ENCOUNTERS') + ' e',
      'WHERE ' + where,
      'ORDER BY e.anc_date DESC NULLS LAST, e.source_system, e.source_encounter_key',
      'LIMIT @page_size OFFSET @page_offset'
    ].join('\n'), params, { maxRows: page.pageSize });
    const total = rows.length ? Number(rows[0].total_count || 0) : 0;
    rows.forEach(function(row) { delete row.total_count; });
    logMatneoAccess_(actor, 'OPEN_UNLINKED_ANC_QUEUE', 'DATA_QUALITY', null, {
      resultCount: rows.length
    });
    return {
      rows: rows,
      page: page.page,
      pageSize: page.pageSize,
      total: total,
      hasNext: page.offset + rows.length < total
    };
  });
}
