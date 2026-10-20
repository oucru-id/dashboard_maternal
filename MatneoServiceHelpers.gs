/** Shared validation and SQL helpers for MATNEO 2.0 services. */

const MATNEO_SOURCE_SYSTEMS_ = Object.freeze(['SIGIZI', 'EPUS', 'SIMRS_PPP', 'SIMRS_RSAM']);
const MATNEO_RISK_STATUSES_ = Object.freeze([
  'HIGH_RISK_EVIDENCE',
  'HISTORY_OF_RISK_OR_UNRESOLVED_CURRENT',
  'NO_HIGH_RISK_DETECTED_IN_AVAILABLE_EVIDENCE',
  'INSUFFICIENT_ANC_EVIDENCE',
  'NOT_ASSESSABLE'
]);
const MATNEO_RISK_FACTOR_CODES_ = Object.freeze([
  'AGE_LT20', 'AGE_GT35', 'HIGH_PARITY', 'SHORT_STATURE',
  'UNDERWEIGHT_PREPREG_BMI', 'KEK_ANC', 'KEK_REGISTRATION_PROVISIONAL',
  'KEK', 'HYPERTENSION', 'ANEMIA', 'HIV_REACTIVE', 'SYPHILIS_POSITIVE',
  'HEPATITIS_REPORTED_POSITIVE', 'PREECLAMPSIA', 'ECLAMPSIA',
  'NON_CEPHALIC_PRESENTATION', 'NON_CEPHALIC_36W_PLUS_RECORDED'
]);

function normalizeMatneoText_(value, label, maxLength) {
  const output = String(value || '').trim();
  const limit = maxLength || 200;
  if (output.length > limit) {
    throw matneoClientError_((label || 'Input') + ' terlalu panjang.', 'INVALID_INPUT');
  }
  return output || null;
}

function normalizeMatneoDate_(value, label) {
  const output = normalizeMatneoText_(value, label || 'Tanggal', 10);
  if (!output) return null;
  const parsed = new Date(output + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(output) || isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== output) {
    throw matneoClientError_((label || 'Tanggal') + ' tidak valid.', 'INVALID_DATE');
  }
  return output;
}

function validateMatneoEpisodeId_(value) {
  const id = normalizeMatneoText_(value, 'Pregnancy episode ID', 200);
  if (!id) throw matneoClientError_('Pregnancy episode ID wajib diisi.', 'EPISODE_ID_REQUIRED');
  return id;
}

function normalizeMatneoCommonFilters_(rawFilters) {
  const input = rawFilters || {};
  const sourceSystem = String(input.sourceSystem || '').trim().toUpperCase();
  const riskStatus = String(input.riskStatus || '').trim().toUpperCase();
  const dateStart = normalizeMatneoDate_(input.dateStart, 'Tanggal ANC mulai');
  const dateEnd = normalizeMatneoDate_(input.dateEnd, 'Tanggal ANC akhir');
  if (sourceSystem && MATNEO_SOURCE_SYSTEMS_.indexOf(sourceSystem) === -1) {
    throw matneoClientError_('Sumber ANC tidak valid.', 'INVALID_SOURCE');
  }
  if (riskStatus && MATNEO_RISK_STATUSES_.indexOf(riskStatus) === -1) {
    throw matneoClientError_('Status risiko tidak valid.', 'INVALID_RISK_STATUS');
  }
  if (dateStart && dateEnd && dateStart > dateEnd) {
    throw matneoClientError_('Tanggal ANC mulai tidak boleh setelah tanggal akhir.', 'INVALID_DATE_RANGE');
  }
  return {
    puskesmas: normalizeMatneoText_(input.puskesmas, 'Puskesmas', 200),
    desa: normalizeMatneoText_(input.desa, 'Desa', 200),
    pregnancyStatus: normalizeMatneoText_(input.pregnancyStatus, 'Status kehamilan', 100),
    sourceSystem: sourceSystem || null,
    riskStatus: riskStatus || null,
    dateStart: dateStart,
    dateEnd: dateEnd
  };
}

function matneoEpisodeFilterSql_(filters, params, anchorAlias, riskAlias) {
  const a = anchorAlias || 'a';
  const r = riskAlias || 'r';
  const where = ['1 = 1'];
  if (filters.puskesmas === '[BELUM TERMAPPING]') {
    where.push(a + ".puskesmas_mapping_status != 'MATCHED_PUSKESMAS_NAME'");
  } else if (filters.puskesmas) {
    where.push(a + '.puskesmas_group_candidate = @filter_puskesmas');
    params.push(toBQParam_('filter_puskesmas', 'STRING', filters.puskesmas));
  }
  if (filters.desa) {
    where.push(a + '.desa = @filter_desa');
    params.push(toBQParam_('filter_desa', 'STRING', filters.desa));
  }
  if (filters.pregnancyStatus) {
    where.push(a + '.status_kehamilan = @filter_pregnancy_status');
    params.push(toBQParam_('filter_pregnancy_status', 'STRING', filters.pregnancyStatus));
  }
  if (filters.riskStatus) {
    where.push(r + '.risk_summary_status = @filter_risk_status');
    params.push(toBQParam_('filter_risk_status', 'STRING', filters.riskStatus));
  }
  if (filters.sourceSystem || filters.dateStart || filters.dateEnd) {
    const encounterWhere = [
      'e.pregnancy_episode_id = ' + a + '.pregnancy_episode_id',
      "e.pregnancy_linkage_status = 'DIRECT_LINKED'"
    ];
    if (filters.sourceSystem) {
      encounterWhere.push('e.source_system = @filter_source_system');
      params.push(toBQParam_('filter_source_system', 'STRING', filters.sourceSystem));
    }
    if (filters.dateStart) {
      encounterWhere.push('e.anc_date >= @filter_date_start');
      params.push(toBQParam_('filter_date_start', 'DATE', filters.dateStart));
    }
    if (filters.dateEnd) {
      encounterWhere.push('e.anc_date <= @filter_date_end');
      params.push(toBQParam_('filter_date_end', 'DATE', filters.dateEnd));
    }
    where.push('EXISTS (SELECT 1 FROM ' + getMatneoTablePath_('ANC_ENCOUNTERS') +
      ' e WHERE ' + encounterWhere.join(' AND ') + ')');
  }
  return where.join('\n    AND ');
}

function matneoMaskedIdentifierSql_(expression) {
  return [
    'CASE WHEN NULLIF(TRIM(CAST(' + expression + ' AS STRING)), \'\') IS NULL THEN NULL',
    '  WHEN LENGTH(CAST(' + expression + ' AS STRING)) >= 12 THEN CONCAT(',
    "    SUBSTR(CAST(" + expression + " AS STRING), 1, 4),",
    "    REPEAT('*', LENGTH(CAST(" + expression + " AS STRING)) - 8),",
    '    SUBSTR(CAST(' + expression + ' AS STRING), -4))',
    "  ELSE REPEAT('*', GREATEST(LENGTH(CAST(" + expression + " AS STRING)), 1)) END"
  ].join('\n');
}

function matneoNikSelectSql_(expression, actor) {
  if (actor.canViewFullNik) {
    return 'CAST(' + expression + ' AS STRING) AS nik_display, FALSE AS nik_is_masked';
  }
  return matneoMaskedIdentifierSql_(expression) + ' AS nik_display, TRUE AS nik_is_masked';
}

function matneoUnlinkedFilterSql_(filters, params, alias) {
  const e = alias || 'e';
  const where = [
    '(' + e + ".pregnancy_linkage_status != 'DIRECT_LINKED' OR " + e + '.pregnancy_episode_id IS NULL)'
  ];
  if (filters.sourceSystem) {
    where.push(e + '.source_system = @unlinked_source_system');
    params.push(toBQParam_('unlinked_source_system', 'STRING', filters.sourceSystem));
  }
  if (filters.dateStart) {
    where.push(e + '.anc_date >= @unlinked_date_start');
    params.push(toBQParam_('unlinked_date_start', 'DATE', filters.dateStart));
  }
  if (filters.dateEnd) {
    where.push(e + '.anc_date <= @unlinked_date_end');
    params.push(toBQParam_('unlinked_date_end', 'DATE', filters.dateEnd));
  }
  return where.join('\n    AND ');
}

function matneoPublicError_(error) {
  if (error && error.clientSafe === true) return error;
  return matneoClientError_('Permintaan MATNEO 2.0 gagal diproses.', 'REQUEST_FAILED');
}
