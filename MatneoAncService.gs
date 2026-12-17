/** On-demand ANC history and encounter provenance for one pregnancy episode. */

function getMatneoAncTimeline(pregnancyEpisodeId) {
  return runMatneoOperation_('getMatneoAncTimeline', function() {
    const actor = requireMatneoActor_(MATNEO_PERMISSIONS_.VIEW_CLINICAL_DETAIL);
    assertMatneoGeographicScope_(actor);
    requireMatneoClinicalDetail_(actor);
    const episodeId = validateMatneoEpisodeId_(pregnancyEpisodeId);
    const rows = queryMatneoObjects_([
      'WITH encounter_rows AS (',
      '  SELECT pregnancy_episode_id, anc_date, source_encounter_key, source_system,',
      '    k_visit_reported, k_visit_mapping_status, facility_name,',
      '    weight_kg, height_cm, lila_cm_recorded, sbp_mmhg, dbp_mmhg,',
      '    hb_g_dl, djj_bpm, bp_category, hb_category, djj_category, usg_category,',
      '    lila_12t_verified, source_review_required, facility_review_required,',
      '    possible_duplicate, encounter_overlap_status, logic_version, built_at',
      '  FROM ' + getMatneoTablePath_('ANC_ENCOUNTERS'),
      '  WHERE pregnancy_episode_id = @pregnancy_episode_id',
      "    AND pregnancy_linkage_status = 'DIRECT_LINKED'",
      '), dated AS (',
      '  SELECT anc_date, COUNT(*) AS source_encounter_count,',
      '    ARRAY_AGG(STRUCT(source_encounter_key, source_system, k_visit_reported,',
      '      k_visit_mapping_status, facility_name, weight_kg, height_cm,',
      '      lila_cm_recorded, sbp_mmhg, dbp_mmhg, hb_g_dl, djj_bpm,',
      '      bp_category, hb_category, djj_category, usg_category,',
      '      lila_12t_verified, source_review_required, facility_review_required,',
      '      possible_duplicate, encounter_overlap_status, logic_version, built_at)',
      '      ORDER BY source_system, source_encounter_key) AS anc_encounters',
      '  FROM encounter_rows GROUP BY anc_date',
      ')',
      'SELECT @pregnancy_episode_id AS pregnancy_episode_id,',
      '  COUNT(*) AS recorded_anc_dates, SUM(source_encounter_count) AS linked_anc_source_encounters,',
      '  ARRAY_AGG(STRUCT(anc_date, source_encounter_count, anc_encounters)',
      '    ORDER BY anc_date) AS anc_history',
      'FROM dated'
    ].join('\n'), [toBQParam_('pregnancy_episode_id', 'STRING', episodeId)], { maxRows: 1 });
    const result = rows.length ? rows[0] : null;
    if (result) {
      result.recorded_anc_dates = Number(result.recorded_anc_dates || 0);
      result.linked_anc_source_encounters = Number(result.linked_anc_source_encounters || 0);
      if (!result.anc_history) result.anc_history = [];
    }
    logMatneoAccess_(actor, 'OPEN_ANC_TIMELINE', 'PREGNANCY', episodeId, {
      resultCount: result && result.anc_history ? result.anc_history.length : 0
    });
    return result;
  });
}

function getMatneoAncEncounterDetail(pregnancyEpisodeId, sourceEncounterKey) {
  return runMatneoOperation_('getMatneoAncEncounterDetail', function() {
    const actor = requireMatneoActor_(MATNEO_PERMISSIONS_.VIEW_CLINICAL_DETAIL);
    assertMatneoGeographicScope_(actor);
    requireMatneoClinicalDetail_(actor);
    const episodeId = validateMatneoEpisodeId_(pregnancyEpisodeId);
    const encounterKey = normalizeMatneoText_(sourceEncounterKey, 'Source encounter key', 300);
    if (!encounterKey) {
      throw matneoClientError_('Source encounter key wajib diisi.', 'ENCOUNTER_KEY_REQUIRED');
    }
    const rows = queryMatneoObjects_([
      'SELECT source_encounter_key, pregnancy_episode_id, source_system, anc_date,',
      '  k_visit_reported, k_visit_mapping_status, facility_name, facility_recorded_id,',
      '  service_facility_label, weight_kg, height_cm, lila_cm_recorded,',
      '  sbp_mmhg, dbp_mmhg, hb_g_dl, djj_bpm, bp_category, hb_category,',
      '  djj_category, usg_category, lila_12t_verified, source_review_required,',
      '  facility_review_required, possible_duplicate, encounter_overlap_status,',
      '  ' + (actor.canViewFullNik
        ? 'clinical_detail_json, source_evidence_json, FALSE AS raw_evidence_redacted,'
        : 'CAST(NULL AS STRING) AS clinical_detail_json, CAST(NULL AS STRING) AS source_evidence_json, TRUE AS raw_evidence_redacted,'),
      '  logic_version, built_at',
      'FROM ' + getMatneoTablePath_('ANC_ENCOUNTERS'),
      'WHERE pregnancy_episode_id = @pregnancy_episode_id',
      '  AND source_encounter_key = @source_encounter_key',
      "  AND pregnancy_linkage_status = 'DIRECT_LINKED'",
      'LIMIT 1'
    ].join('\n'), [
      toBQParam_('pregnancy_episode_id', 'STRING', episodeId),
      toBQParam_('source_encounter_key', 'STRING', encounterKey)
    ], { maxRows: 1 });
    const result = rows.length ? rows[0] : null;
    logMatneoAccess_(actor, 'OPEN_ANC_ENCOUNTER', 'ANC_ENCOUNTER', encounterKey, {
      resultCount: result ? 1 : 0
    });
    return result;
  });
}
