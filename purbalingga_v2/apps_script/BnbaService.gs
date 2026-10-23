function getBnbaPage(filters, pageOptions) {
  const requestId = newRequestId_();
  const user = requireAuthorizedUser_([]);
  const where = buildEpisodeWhere_(filters, user, 'e');
  const options = pageOptions || {};
  const pageSize = Math.max(1, Math.min(Number(options.pageSize || MATNEO_CONFIG.DEFAULT_PAGE_SIZE), MATNEO_CONFIG.MAX_PAGE_SIZE));
  const page = Math.max(1, Number(options.page || 1));
  const offset = (page - 1) * pageSize;
  const search = cleanText_(options.search, 100);
  if (search) {
    if (canViewFullNik_(user) && /^\d{8,16}$/.test(search.replace(/\D/g, ''))) {
      where.sql += ' AND e.nik_clean=@bnba_nik';
      where.params.push(bqScalarParam_('bnba_nik', 'STRING', search.replace(/\D/g, '')));
    } else {
      where.sql += ' AND (LOWER(e.nama_ibu) LIKE @bnba_search OR e.pregnancy_episode_id=@bnba_episode)';
      where.params.push(bqScalarParam_('bnba_search', 'STRING', '%' + search.toLowerCase() + '%'));
      where.params.push(bqScalarParam_('bnba_episode', 'STRING', search));
    }
  }
  const sortMap = {
    maternal_name: 'e.nama_ibu', facility_name: 'e.faskes_anc', village_name: 'e.desakel',
    hpl: 'e.hpl', last_anc_date: 'e.last_anc_date', monitoring_group: 'e.dashboard_monitoring_group'
  };
  const sortField = sortMap[options.sortField] || 'e.last_anc_date';
  const sortDirection = String(options.sortDirection || '').toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
  where.params.push(bqScalarParam_('bnba_limit', 'INT64', pageSize));
  where.params.push(bqScalarParam_('bnba_offset', 'INT64', offset));
  const latestReview = '(SELECT * FROM ' + appTable_(MATNEO_CONFIG.REVIEW_TABLE) +
    ' QUALIFY ROW_NUMBER() OVER(PARTITION BY pregnancy_episode_id ORDER BY review_timestamp DESC,updated_at DESC)=1)';
  const sql = 'SELECT e.pregnancy_episode_id, e.nama_ibu maternal_name, e.nik_clean, e.faskes_anc facility_name, e.desakel village_name, ' +
    'e.hpht,e.hpl,e.outcome_status,e.dashboard_monitoring_group,e.age_at_hpht_years,e.last_anc_date,e.v3_integrated_status,' +
    'e.ever_risk_factors,e.v3_specific_diagnoses,e.ever_critical_screening_signal,e.v3_review_reason_codes,' +
    "COALESCE(r.review_status,'PENDING') workflow_status, COUNT(*) OVER() total_rows FROM " +
    appTable_(MATNEO_CONFIG.BASE_VIEW) + ' e LEFT JOIN ' + latestReview + ' r USING(pregnancy_episode_id) WHERE ' + where.sql +
    ' ORDER BY ' + sortField + ' ' + sortDirection + ' NULLS LAST LIMIT @bnba_limit OFFSET @bnba_offset';
  const rows = queryRows_(sql, where.params, { requestId: requestId, maxResults: pageSize });
  const totalRows = rows.length ? Number(rows[0].total_rows || 0) : 0;
  rows.forEach(function(row) {
    row.nik = canViewFullNik_(user) ? row.nik_clean : maskNik_(row.nik_clean);
    delete row.nik_clean;
    delete row.total_rows;
  });
  auditAccess_(user, 'VIEW_BNBA_PAGE', 'PREGNANCY_LIST', '', rows.length, requestId, { filters: where.normalized, page: page });
  return response_({ rows: rows, page: page, pageSize: pageSize, totalRows: totalRows }, requestId);
}

function getPregnancyDetail(pregnancyEpisodeId) {
  const requestId = newRequestId_();
  const user = requireAuthorizedUser_([]);
  const episodeId = cleanText_(pregnancyEpisodeId, 200);
  if (!episodeId) throw new Error('ID episode wajib diisi.');
  const clauses = ['e.pregnancy_episode_id=@detail_episode'];
  const params = [bqScalarParam_('detail_episode', 'STRING', episodeId)];
  addAuthorizationScope_(user, 'e', clauses, params);
  const episodeSql = 'SELECT e.pregnancy_episode_id,e.nama_ibu maternal_name,e.nik_clean,e.faskes_anc facility_name,e.desakel village_name,' +
    'e.hpht,e.hpl,e.outcome_status,e.birth_outcome_date,e.dashboard_monitoring_group,e.dashboard_pregnancy_status,e.age_at_hpht_years,' +
    'e.last_anc_date,e.recorded_anc_dates,e.linked_anc_source_encounters,e.v3_integrated_status,e.ever_high_risk_evidence,' +
    'e.latest_high_risk_evidence,e.ever_risk_factors,e.latest_supported_risk_factors,e.v3_all_recorded_diagnoses,' +
    'e.v3_specific_diagnoses,e.has_latest_evidence_conflict,e.v3_review_required_final,e.v3_review_reason_codes,' +
    'e.v3_review_priority_group,e.v3_has_suspect_coding,e.v3_no_linked_anc_data_gap,e.risk_evidence_coverage_status,' +
    'e.dashboard_as_of_date,e.published_at FROM ' + appTable_(MATNEO_CONFIG.BASE_VIEW) + ' e WHERE ' + clauses.join(' AND ') + ' LIMIT 1';
  const episodes = queryRows_(episodeSql, params, { requestId: requestId, maxResults: 1 });
  if (!episodes.length) throw new Error('Episode tidak ditemukan atau berada di luar cakupan akses Anda.');
  const episode = episodes[0];
  episode.nik = canViewFullNik_(user) ? episode.nik_clean : maskNik_(episode.nik_clean);
  delete episode.nik_clean;

  const ancSql = 'SELECT visit_record_key,visit_date,puskesmas_name facility_name,COALESCE(NULLIF(TRIM(Sumber_Data),\'\'),\'Tidak diketahui\') source_system,' +
    'sbp_mmhg,dbp_mmhg,hb_anc_g_dl,hb_lab_g_dl,lila_cm,height_cm,hiv_status,hepb_status,sifilis_status,bp_status,lila_status,hb_status,' +
    'linkage_status,ARRAY_CONCAT(' +
    "IF(COALESCE(sbp_mmhg>=140,FALSE) OR COALESCE(dbp_mmhg>=90,FALSE) OR bp_status='SOURCE_HYPERTENSION',['HYPERTENSION'],ARRAY<STRING>[])," +
    "IF(COALESCE(lila_cm BETWEEN 10 AND 60 AND lila_cm<23.5,FALSE) OR lila_status IN ('KEK_BY_LILA','SOURCE_KEK','SOURCE_RISK_KEK'),['KEK'],ARRAY<STRING>[])," +
    "IF(COALESCE(hb_anc_g_dl<11,FALSE) OR COALESCE(hb_lab_g_dl<11,FALSE) OR STARTS_WITH(hb_status,'SOURCE_') AND hb_status!='SOURCE_NO_ANEMIA',['ANEMIA'],ARRAY<STRING>[])," +
    "IF(hiv_status='REACTIVE',['HIV_REACTIVE'],ARRAY<STRING>[]),IF(hepb_status='REACTIVE',['HEPATITIS_REPORTED_POSITIVE'],ARRAY<STRING>[])," +
    "IF(sifilis_status='REACTIVE',['SYPHILIS_POSITIVE'],ARRAY<STRING>[])) encounter_evidence_codes " +
    'FROM ' + clinicalTable_(MATNEO_CONFIG.ANC_TABLE) +
    ' WHERE is_auto_linked IS TRUE AND linked_episode_key=@detail_episode ORDER BY visit_date DESC,visit_record_key LIMIT 500';
  const timeline = queryRows_(ancSql, [bqScalarParam_('detail_episode', 'STRING', episodeId)], { requestId: requestId, maxResults: 500 });
  const reviewSql = 'SELECT review_id,reviewer_email,review_timestamp,review_type,review_status,review_notes,' +
    'source_evidence_reference,follow_up_status FROM ' + appTable_(MATNEO_CONFIG.REVIEW_TABLE) +
    ' WHERE pregnancy_episode_id=@detail_episode ORDER BY review_timestamp DESC LIMIT 100';
  const reviews = queryRows_(reviewSql, [bqScalarParam_('detail_episode', 'STRING', episodeId)], { requestId: requestId, maxResults: 100 });
  auditAccess_(user, 'VIEW_PREGNANCY_DETAIL', 'PREGNANCY_EPISODE', episodeId, 1, requestId, { ancRows: timeline.length });
  return response_({ episode: episode, ancTimeline: timeline, reviewHistory: reviews }, requestId);
}

function exportBnbaCsv(filters) {
  const requestId = newRequestId_();
  const user = requireAuthorizedUser_(['EXPORT_BNBA']);
  const where = buildEpisodeWhere_(filters, user, 'e');
  const sql = 'SELECT pregnancy_episode_id,nama_ibu maternal_name,nik_clean,faskes_anc facility_name,desakel village_name,hpht,hpl,' +
    'outcome_status,dashboard_monitoring_group,age_at_hpht_years,last_anc_date,v3_integrated_status,ever_risk_factors,' +
    'v3_specific_diagnoses,v3_review_reason_codes FROM ' + appTable_(MATNEO_CONFIG.BASE_VIEW) +
    ' e WHERE ' + where.sql + ' ORDER BY faskes_anc,desakel,nama_ibu LIMIT 5001';
  const rows = queryRows_(sql, where.params, { requestId: requestId, maxResults: 5001 });
  if (rows.length > 5000) throw new Error('Hasil ekspor melebihi 5.000 baris. Persempit filter terlebih dahulu.');
  const headers = ['ID episode','Nama ibu','NIK','Puskesmas','Desa/kelurahan','HPHT','HPL','Status luaran','Kelompok monitoring','Usia saat HPHT','ANC terakhir','Status evidence','Faktor risiko','Diagnosis tercatat','Alasan review'];
  const csvRows = [headers].concat(rows.map(function(row) {
    return [row.pregnancy_episode_id,row.maternal_name,canViewFullNik_(user)?row.nik_clean:maskNik_(row.nik_clean),row.facility_name,row.village_name,
      row.hpht,row.hpl,row.outcome_status,row.dashboard_monitoring_group,row.age_at_hpht_years,row.last_anc_date,row.v3_integrated_status,
      (row.ever_risk_factors||[]).join('; '),(row.v3_specific_diagnoses||[]).join('; '),(row.v3_review_reason_codes||[]).join('; ')];
  }));
  const csv = csvRows.map(function(row) { return row.map(csvCell_).join(','); }).join('\r\n');
  auditAccess_(user, 'EXPORT_BNBA', 'PREGNANCY_LIST', '', rows.length, requestId, { filters: where.normalized });
  return response_({ fileName: 'matneo-bnba-' + Utilities.formatDate(new Date(), MATNEO_CONFIG.TIME_ZONE, 'yyyyMMdd-HHmm') + '.csv',
    mimeType: 'text/csv;charset=utf-8', base64: Utilities.base64Encode('\uFEFF' + csv) }, requestId);
}

function csvCell_(value) {
  let text = Array.isArray(value) ? value.join('; ') : String(value === null || value === undefined ? '' : value);
  if (/^[=+\-@]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

