function getReviewQueue(filters, pageOptions) {
  const requestId = newRequestId_();
  const user = requireAuthorizedUser_([]);
  const where = buildEpisodeWhere_(filters, user, 'e');
  const options = pageOptions || {};
  const pageSize = Math.max(1, Math.min(Number(options.pageSize || MATNEO_CONFIG.DEFAULT_PAGE_SIZE), MATNEO_CONFIG.MAX_PAGE_SIZE));
  const page = Math.max(1, Number(options.page || 1));
  const offset = (page - 1) * pageSize;
  const params = where.params.concat([
    bqScalarParam_('review_limit', 'INT64', pageSize),
    bqScalarParam_('review_offset', 'INT64', offset)
  ]);
  const latest = '(SELECT * FROM ' + appTable_(MATNEO_CONFIG.REVIEW_TABLE) +
    ' QUALIFY ROW_NUMBER() OVER(PARTITION BY pregnancy_episode_id ORDER BY review_timestamp DESC, updated_at DESC)=1)';
  const sql = 'SELECT e.pregnancy_episode_id, e.nama_ibu maternal_name, e.faskes_anc facility_name, e.desakel village_name, ' +
    'e.dashboard_monitoring_group, e.v3_review_priority_group, e.v3_review_reason_codes, e.ever_critical_screening_signal, ' +
    'e.has_latest_evidence_conflict, e.v3_has_suspect_coding, e.last_anc_date, COALESCE(r.review_status,\'PENDING\') workflow_status, ' +
    'r.reviewer_email, r.review_timestamp, COUNT(*) OVER() total_rows FROM ' + appTable_(MATNEO_CONFIG.BASE_VIEW) + ' e ' +
    'LEFT JOIN ' + latest + ' r USING(pregnancy_episode_id) WHERE ' + where.sql +
    ' AND (e.v3_review_required_final OR e.v3_no_linked_anc_data_gap) ORDER BY ' +
    "CASE COALESCE(r.review_status,'PENDING') WHEN 'PENDING' THEN 1 WHEN 'IN_REVIEW' THEN 2 ELSE 3 END, " +
    'e.ever_critical_screening_signal DESC, e.last_anc_date DESC LIMIT @review_limit OFFSET @review_offset';
  const rows = queryRows_(sql, params, { requestId: requestId, maxResults: pageSize });
  const totalRows = rows.length ? Number(rows[0].total_rows || 0) : 0;
  rows.forEach(function(row) { delete row.total_rows; });
  auditAccess_(user, 'VIEW_REVIEW_QUEUE', 'REVIEW_QUEUE', '', rows.length, requestId, { filters: where.normalized, page: page });
  return response_({ rows: rows, page: page, pageSize: pageSize, totalRows: totalRows }, requestId);
}

function getReviewSummary(filters) {
  const requestId = newRequestId_();
  const user = requireAuthorizedUser_([]);
  const where = buildEpisodeWhere_(filters, user, 'e');
  const base = appTable_(MATNEO_CONFIG.BASE_VIEW);
  const reasonSql = 'SELECT reason_code, COUNT(DISTINCT pregnancy_episode_id) episode_count FROM ' + base +
    ' e, UNNEST(ARRAY_CONCAT(e.v3_review_reason_codes,IF(e.v3_no_linked_anc_data_gap,[\'ANC_DATA_GAP\'],ARRAY<STRING>[]))) reason_code ' +
    'WHERE ' + where.sql + ' GROUP BY reason_code ORDER BY episode_count DESC';
  const facilitySql = 'SELECT COALESCE(NULLIF(TRIM(faskes_anc),\'\'),\'Fasilitas belum tercatat\') facility_name, ' +
    'COUNTIF(v3_review_required_final OR v3_no_linked_anc_data_gap) review_count, COUNT(*) denominator, ' +
    'SAFE_DIVIDE(COUNTIF(v3_review_required_final OR v3_no_linked_anc_data_gap),COUNT(*)) review_rate FROM ' + base +
    ' e WHERE ' + where.sql + ' GROUP BY facility_name ORDER BY review_count DESC';
  const kpiSql = 'SELECT COUNTIF(v3_review_required_final OR v3_no_linked_anc_data_gap) review_queue, ' +
    'COUNTIF(ever_critical_screening_signal) critical_history, COUNTIF(has_latest_evidence_conflict) evidence_conflict, ' +
    'COUNTIF(v3_has_specific_diagnosis) specific_diagnosis, COUNTIF(v3_has_suspect_coding) suspect_coding, ' +
    'COUNTIF(v3_no_linked_anc_data_gap) anc_data_gap FROM ' + base + ' e WHERE ' + where.sql;
  const prefix = 'review-summary:' + user.email + ':' + JSON.stringify(where.normalized);
  const data = {
    kpis: (cachedQueryRows_(prefix + ':kpis', kpiSql, where.params, { requestId: requestId, maxResults: 1 })[0] || {}),
    reasons: cachedQueryRows_(prefix + ':reasons', reasonSql, where.params, { requestId: requestId, maxResults: 30 }),
    facilities: cachedQueryRows_(prefix + ':facilities', facilitySql, where.params, { requestId: requestId, maxResults: 100 })
  };
  auditAccess_(user, 'VIEW_REVIEW_SUMMARY', 'AGGREGATE', '', data.reasons.length, requestId, { filters: where.normalized });
  return response_(data, requestId);
}

function savePregnancyReview(payload) {
  const requestId = newRequestId_();
  const user = requireAuthorizedUser_(['WRITE_REVIEW']);
  const input = payload || {};
  const episodeId = cleanText_(input.pregnancyEpisodeId, 200);
  const status = allowedOrBlank_(input.status, REVIEW_STATUSES);
  if (!episodeId || !status) throw new Error('Episode dan status review wajib diisi.');
  const reviewType = cleanText_(input.reviewType || 'VERIFIKASI_DATA', 80);
  const notes = cleanText_(input.notes, 3000);
  const sourceReference = cleanText_(input.sourceEvidenceReference, 500);
  const followUp = cleanText_(input.followUpStatus, 200);

  const accessClauses = ['e.pregnancy_episode_id=@episode_id'];
  const accessParams = [bqScalarParam_('episode_id', 'STRING', episodeId)];
  addAuthorizationScope_(user, 'e', accessClauses, accessParams);
  const accessible = queryRows_('SELECT e.pregnancy_episode_id, e.faskes_anc FROM ' + appTable_(MATNEO_CONFIG.BASE_VIEW) +
    ' e WHERE ' + accessClauses.join(' AND ') + ' LIMIT 1', accessParams, { requestId: requestId, maxResults: 1 });
  if (!accessible.length) throw new Error('Episode tidak ditemukan atau berada di luar cakupan akses Anda.');

  const previous = queryRows_('SELECT review_id, review_status FROM ' + appTable_(MATNEO_CONFIG.REVIEW_TABLE) +
    ' WHERE pregnancy_episode_id=@episode_id ORDER BY review_timestamp DESC LIMIT 1',
    [bqScalarParam_('episode_id', 'STRING', episodeId)], { requestId: requestId, maxResults: 1 });
  const reviewId = previous.length ? previous[0].review_id : Utilities.getUuid();
  const sql = 'INSERT INTO ' + appTable_(MATNEO_CONFIG.REVIEW_TABLE) +
    ' (review_id,pregnancy_episode_id,reviewer_email,review_timestamp,review_type,review_status,review_notes,' +
    'source_evidence_reference,follow_up_status,facility_scope,created_at,updated_at,request_id) VALUES ' +
    '(@review_id,@episode_id,@reviewer,CURRENT_TIMESTAMP(),@review_type,@review_status,@notes,@source_ref,@follow_up,' +
    '@facility,CURRENT_TIMESTAMP(),CURRENT_TIMESTAMP(),@request_id)';
  const params = [
    bqScalarParam_('review_id', 'STRING', reviewId), bqScalarParam_('episode_id', 'STRING', episodeId),
    bqScalarParam_('reviewer', 'STRING', user.email), bqScalarParam_('review_type', 'STRING', reviewType),
    bqScalarParam_('review_status', 'STRING', status), bqScalarParam_('notes', 'STRING', notes || null),
    bqScalarParam_('source_ref', 'STRING', sourceReference || null), bqScalarParam_('follow_up', 'STRING', followUp || null),
    bqScalarParam_('facility', 'STRING', accessible[0].faskes_anc || null), bqScalarParam_('request_id', 'STRING', requestId)
  ];
  runBigQuery_(sql, params, { requestId: requestId, useQueryCache: false });
  auditReview_(user, reviewId, episodeId, previous.length ? 'UPDATE_REVIEW' : 'CREATE_REVIEW',
    previous.length ? previous[0].review_status : null, status, requestId, { reviewType: reviewType, hasNotes: Boolean(notes) });
  auditAccess_(user, 'WRITE_REVIEW', 'PREGNANCY_EPISODE', episodeId, 1, requestId, { newStatus: status });
  return response_({ reviewId: reviewId, status: status }, requestId);
}
