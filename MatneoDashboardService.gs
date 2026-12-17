/** Episode-grain MATNEO 2.0 dashboard. No clinical classification is recomputed here. */

function getMatneoDashboardFilters() {
  return runMatneoOperation_('getMatneoDashboardFilters', function() {
    const actor = requireMatneoActor_(MATNEO_PERMISSIONS_.VIEW_DASHBOARD);
    assertMatneoGeographicScope_(actor);
    const rows = queryMatneoObjects_([
      'SELECT',
      '  ARRAY(SELECT DISTINCT COALESCE(puskesmas_group_candidate, \'[BELUM TERMAPPING]\')',
      '    FROM ' + getMatneoTablePath_('ANC_APP_VIEW'),
      '    ORDER BY 1) AS puskesmas,',
      '  ARRAY(SELECT DISTINCT desa FROM ' + getMatneoTablePath_('ANC_APP_VIEW'),
      "    WHERE NULLIF(TRIM(desa), '') IS NOT NULL ORDER BY 1) AS desa,",
      '  ARRAY(SELECT DISTINCT status_kehamilan FROM ' + getMatneoTablePath_('ANC_APP_VIEW'),
      "    WHERE NULLIF(TRIM(status_kehamilan), '') IS NOT NULL ORDER BY 1) AS pregnancy_statuses,",
      '  ARRAY(SELECT DISTINCT source_system FROM ' + getMatneoTablePath_('ANC_ENCOUNTERS'),
      '    ORDER BY 1) AS source_systems,',
      '  ARRAY(SELECT DISTINCT risk_summary_status FROM ' + getMatneoTablePath_('HIGH_RISK'),
      '    ORDER BY 1) AS risk_statuses'
    ].join('\n'), [], { maxRows: 1 });
    return rows.length ? rows[0] : {};
  });
}

function getMatneoDashboardSummary(rawFilters) {
  return runMatneoOperation_('getMatneoDashboardSummary', function() {
    const actor = requireMatneoActor_(MATNEO_PERMISSIONS_.VIEW_DASHBOARD);
    assertMatneoGeographicScope_(actor);
    const filters = normalizeMatneoCommonFilters_(rawFilters);
    const params = [];
    const filterSql = matneoEpisodeFilterSql_(filters, params, 'a', 'r');
    const sql = [
      'WITH scoped AS (',
      '  SELECT a.pregnancy_episode_id, a.status_kehamilan, a.has_linked_anc,',
      '    a.recorded_anc_dates, a.linked_anc_source_encounters,',
      '    a.reported_k1_k6, a.anc_12t_documentation,',
      '    a.puskesmas_mapping_status, r.risk_summary_status,',
      '    IFNULL(r.has_latest_evidence_conflict, FALSE) AS has_latest_evidence_conflict,',
      '    IFNULL(r.ever_critical_screening_signal, FALSE) AS ever_critical_screening_signal',
      '  FROM ' + getMatneoTablePath_('ANC_APP_VIEW') + ' a',
      '  LEFT JOIN ' + getMatneoTablePath_('HIGH_RISK') + ' r USING (pregnancy_episode_id)',
      '  WHERE ' + filterSql,
      '), source_distribution AS (',
      '  SELECT e.source_system, COUNT(*) AS source_encounters,',
      '    COUNT(DISTINCT e.pregnancy_episode_id) AS pregnancy_episodes',
      '  FROM ' + getMatneoTablePath_('ANC_ENCOUNTERS') + ' e',
      '  JOIN scoped s USING (pregnancy_episode_id)',
      "  WHERE e.pregnancy_linkage_status = 'DIRECT_LINKED'",
      '  GROUP BY e.source_system',
      '), outcome_distribution AS (',
      "  SELECT COALESCE(NULLIF(TRIM(status_kehamilan), ''), 'TIDAK_TERCATAT') AS status_kehamilan,",
      '    COUNT(*) AS pregnancy_episodes',
      '  FROM scoped GROUP BY status_kehamilan',
      ')',
      'SELECT',
      '  (SELECT AS STRUCT',
      '    COUNT(*) AS pregnancy_episodes,',
      '    COUNTIF(has_linked_anc) AS with_linked_anc,',
      '    COUNTIF(NOT has_linked_anc) AS without_linked_anc,',
      '    SUM(recorded_anc_dates) AS recorded_anc_dates,',
      '    SUM(linked_anc_source_encounters) AS linked_anc_source_encounters,',
      "    COUNTIF(risk_summary_status = 'HIGH_RISK_EVIDENCE') AS high_risk_evidence,",
      "    COUNTIF(risk_summary_status = 'HISTORY_OF_RISK_OR_UNRESOLVED_CURRENT') AS historical_or_unresolved_risk,",
      "    COUNTIF(risk_summary_status = 'NO_HIGH_RISK_DETECTED_IN_AVAILABLE_EVIDENCE') AS no_high_risk_detected,",
      "    COUNTIF(risk_summary_status = 'INSUFFICIENT_ANC_EVIDENCE') AS insufficient_anc_evidence,",
      "    COUNTIF(risk_summary_status = 'NOT_ASSESSABLE') AS not_assessable,",
      '    COUNTIF(has_latest_evidence_conflict) AS latest_evidence_conflicts,',
      '    COUNTIF(ever_critical_screening_signal) AS critical_screening_signals,',
      "    COUNTIF(NOT has_linked_anc OR puskesmas_mapping_status != 'MATCHED_PUSKESMAS_NAME'",
      "      OR has_latest_evidence_conflict OR risk_summary_status IN ('INSUFFICIENT_ANC_EVIDENCE', 'NOT_ASSESSABLE'))",
      '      AS review_needed',
      '   FROM scoped) AS summary,',
      '  ARRAY(SELECT AS STRUCT source_system, source_encounters, pregnancy_episodes',
      '    FROM source_distribution ORDER BY source_system) AS source_distribution,',
      '  ARRAY(SELECT AS STRUCT status_kehamilan, pregnancy_episodes',
      '    FROM outcome_distribution ORDER BY pregnancy_episodes DESC, status_kehamilan) AS outcome_distribution,',
      '  (SELECT AS STRUCT',
      '    COUNTIF(IFNULL(reported_k1_k6.k1.date_count, 0) > 0) AS k1_episodes,',
      '    COUNTIF(IFNULL(reported_k1_k6.k2.date_count, 0) > 0) AS k2_episodes,',
      '    COUNTIF(IFNULL(reported_k1_k6.k3.date_count, 0) > 0) AS k3_episodes,',
      '    COUNTIF(IFNULL(reported_k1_k6.k4.date_count, 0) > 0) AS k4_episodes,',
      '    COUNTIF(IFNULL(reported_k1_k6.k5.date_count, 0) > 0) AS k5_episodes,',
      '    COUNTIF(IFNULL(reported_k1_k6.k6.date_count, 0) > 0) AS k6_episodes,',
      '    SUM(IFNULL(reported_k1_k6.k1.date_count, 0)) AS k1_reported_dates,',
      '    SUM(IFNULL(reported_k1_k6.k2.date_count, 0)) AS k2_reported_dates,',
      '    SUM(IFNULL(reported_k1_k6.k3.date_count, 0)) AS k3_reported_dates,',
      '    SUM(IFNULL(reported_k1_k6.k4.date_count, 0)) AS k4_reported_dates,',
      '    SUM(IFNULL(reported_k1_k6.k5.date_count, 0)) AS k5_reported_dates,',
      '    SUM(IFNULL(reported_k1_k6.k6.date_count, 0)) AS k6_reported_dates',
      '   FROM scoped) AS reported_k1_k6,',
      '  (SELECT AS STRUCT',
      '    COUNTIF(anc_12t_documentation.t01_weight_recorded IS TRUE) AS t01_weight_recorded_episodes,',
      '    COUNTIF(anc_12t_documentation.t02_height_recorded IS TRUE) AS t02_height_recorded_episodes,',
      '    COUNTIF(anc_12t_documentation.t03_bp_recorded IS TRUE) AS t03_bp_recorded_episodes,',
      '    COUNTIF(anc_12t_documentation.t04_lila_encounter_evidence IS TRUE) AS t04_lila_evidence_episodes,',
      '    COUNTIF(anc_12t_documentation.t05_tfu_recorded IS TRUE) AS t05_tfu_recorded_episodes,',
      '    COUNTIF(anc_12t_documentation.t06_fetal_assessment_recorded IS TRUE) AS t06_fetal_assessment_episodes,',
      '    COUNTIF(anc_12t_documentation.t07_tt_history_recorded IS TRUE) AS t07_tt_history_episodes,',
      '    COUNTIF(anc_12t_documentation.t08_ttd_count_recorded IS TRUE) AS t08_ttd_count_episodes,',
      '    COUNTIF(anc_12t_documentation.t09_lab_recorded IS TRUE) AS t09_lab_recorded_episodes,',
      '    COUNTIF(anc_12t_documentation.t10_usg_recorded IS TRUE) AS t10_usg_recorded_episodes,',
      '    COUNTIF(anc_12t_documentation.t11_management_note_recorded IS TRUE) AS t11_management_note_episodes,',
      '    COUNTIF(anc_12t_documentation.t12_counseling_note_recorded IS TRUE) AS t12_counseling_note_episodes',
      '   FROM scoped) AS anc_12t_documentation'
    ].join('\n');
    const rows = queryMatneoObjects_(sql, params, { maxRows: 1 });
    const result = rows.length ? rows[0] : { summary: {}, source_distribution: [], outcome_distribution: [] };
    result.filters = filters;
    result.dateFilterBasis = 'Tanggal ANC tercatat';
    result.dateFilterSemantics = 'Memilih episode yang memiliki minimal satu ANC direct-linked pada rentang tersebut; ringkasan episode tetap berasal dari read model longitudinal.';
    result.metricSemantics = {
      reportedK1K6: 'Label K1-K6 yang dilaporkan sumber; bukan kunjungan terverifikasi aplikasi.',
      anc12tDocumentation: 'Ketersediaan dokumentasi per komponen; bukan penilaian kelengkapan atau mutu layanan.'
    };
    result.generatedAt = new Date().toISOString();
    logMatneoAccess_(actor, 'OPEN_DASHBOARD', 'COHORT', null, {
      resultCount: result.summary && result.summary.pregnancy_episodes
    });
    return result;
  });
}
