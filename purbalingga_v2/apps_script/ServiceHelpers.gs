function newRequestId_() {
  return Utilities.getUuid();
}

function normalizeFilters_(input) {
  const raw = input || {};
  const filters = {
    hphtFrom: validDateOrBlank_(raw.hphtFrom),
    hphtTo: validDateOrBlank_(raw.hphtTo),
    facility: cleanText_(raw.facility, 150),
    village: cleanText_(raw.village, 150),
    monitoringGroup: allowedOrBlank_(raw.monitoringGroup, MONITORING_GROUPS),
    integratedStatus: allowedOrBlank_(raw.integratedStatus, INTEGRATED_STATUSES),
    riskFactor: allowedOrBlank_(raw.riskFactor, RISK_FACTORS),
    reviewState: allowedOrBlank_(raw.reviewState, ['ALL', 'REQUIRED', 'NOT_REQUIRED']),
    ancAvailability: allowedOrBlank_(raw.ancAvailability, ['ALL', 'AVAILABLE', 'MISSING']),
    qualityFlag: allowedOrBlank_(raw.qualityFlag, ['SUSPECT_CODING', 'EVIDENCE_CONFLICT', 'CRITICAL_HISTORY', 'OUTCOME_CONFIRMATION']),
    ancFrom: validDateOrBlank_(raw.ancFrom),
    ancTo: validDateOrBlank_(raw.ancTo)
  };
  if (!filters.monitoringGroup && raw.monitoringGroup !== 'ALL') filters.monitoringGroup = '01_POTENTIAL_ONGOING';
  return filters;
}

function buildEpisodeWhere_(filters, user, alias) {
  const f = normalizeFilters_(filters);
  const a = alias || 'e';
  const clauses = ['1=1'];
  const params = [];
  addAuthorizationScope_(user, a, clauses, params);
  if (f.hphtFrom) { clauses.push(a + '.hpht >= @hpht_from'); params.push(bqScalarParam_('hpht_from', 'DATE', f.hphtFrom)); }
  if (f.hphtTo) { clauses.push(a + '.hpht <= @hpht_to'); params.push(bqScalarParam_('hpht_to', 'DATE', f.hphtTo)); }
  if (f.facility) { clauses.push('COALESCE(NULLIF(TRIM(' + a + '.faskes_anc),\'\'),\'Fasilitas belum tercatat\') = @facility'); params.push(bqScalarParam_('facility', 'STRING', f.facility)); }
  if (f.village) { clauses.push('COALESCE(NULLIF(TRIM(' + a + '.desakel),\'\'),\'Desa/kelurahan belum tercatat\') = @village'); params.push(bqScalarParam_('village', 'STRING', f.village)); }
  if (f.monitoringGroup) { clauses.push(a + '.dashboard_monitoring_group = @monitoring_group'); params.push(bqScalarParam_('monitoring_group', 'STRING', f.monitoringGroup)); }
  if (f.integratedStatus) { clauses.push(a + '.v3_integrated_status = @integrated_status'); params.push(bqScalarParam_('integrated_status', 'STRING', f.integratedStatus)); }
  if (f.riskFactor) {
    if (f.riskFactor === 'KEK' || f.riskFactor === 'KEK_ANC') {
      clauses.push("(@risk_factor IN ('KEK','KEK_ANC') AND (('KEK' IN UNNEST(" + a + ".ever_risk_factors)) OR ('KEK_ANC' IN UNNEST(" + a + ".ever_risk_factors)) OR ('KEK' IN UNNEST(" + a + ".latest_supported_risk_factors))))");
    } else {
      clauses.push('(@risk_factor IN UNNEST(' + a + '.ever_risk_factors) OR @risk_factor IN UNNEST(' + a + '.latest_supported_risk_factors))');
    }
    params.push(bqScalarParam_('risk_factor', 'STRING', f.riskFactor));
  }
  if (f.reviewState === 'REQUIRED') clauses.push(a + '.v3_review_required_final IS TRUE');
  if (f.reviewState === 'NOT_REQUIRED') clauses.push(a + '.v3_review_required_final IS FALSE');
  if (f.ancAvailability === 'AVAILABLE') clauses.push(a + '.recorded_anc_dates > 0');
  if (f.ancAvailability === 'MISSING') clauses.push(a + '.recorded_anc_dates = 0');
  if (f.qualityFlag === 'SUSPECT_CODING') clauses.push(a + '.v3_has_suspect_coding IS TRUE');
  if (f.qualityFlag === 'EVIDENCE_CONFLICT') clauses.push(a + '.has_latest_evidence_conflict IS TRUE');
  if (f.qualityFlag === 'CRITICAL_HISTORY') clauses.push(a + '.ever_critical_screening_signal IS TRUE');
  if (f.qualityFlag === 'OUTCOME_CONFIRMATION') clauses.push(a + ".dashboard_monitoring_group IN ('02_RECENTLY_PAST_HPL','03_LONG_OVERDUE_OUTCOME_MISSING')");
  if (f.ancFrom) { clauses.push(a + '.last_anc_date >= @anc_from'); params.push(bqScalarParam_('anc_from', 'DATE', f.ancFrom)); }
  if (f.ancTo) { clauses.push(a + '.last_anc_date <= @anc_to'); params.push(bqScalarParam_('anc_to', 'DATE', f.ancTo)); }
  return { sql: clauses.join(' AND '), params: params, normalized: f };
}

function cleanText_(value, maxLength) {
  return String(value || '').trim().replace(/[\u0000-\u001f]/g, '').slice(0, maxLength || 500);
}

function validDateOrBlank_(value) {
  const text = String(value || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : '';
}

function allowedOrBlank_(value, allowed) {
  const text = String(value || '').trim();
  return text && allowed.indexOf(text) >= 0 ? text : '';
}

function jsonSafe_(value) {
  return JSON.parse(JSON.stringify(value));
}

function response_(data, requestId) {
  return jsonSafe_({ success: true, data: data, requestId: requestId });
}
