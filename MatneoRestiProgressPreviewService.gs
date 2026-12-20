/** G2.2 restricted development preview. Never reads archives or writes data. */
const LBR_RESTI_PROGRESS_CANDIDATE_VIEW_ = 'v_anc_resti_progress_dashboard_candidate_g22';

// Label aliases only for known LBR Puskesmas. This does not assign episodes,
// change verified geography, or authorize any additional user or facility.
// Unexpected source labels remain visible rather than being guessed/matched.
const LBR_RESTI_PROGRESS_PKM_LABELS_ = Object.freeze([
  'BANYUMULEK','DASAN TAPEN','EYAT MAYANG','GERUNG','GUNUNGSARI',
  'JEMBATAN KEMBAR','KEDIRI','KURIPAN','LABUAPI','LINGSAR','MENINTING',
  'NARMADA','PELANGAN','PENIMBUNG','PERAMPUAN','SEDAU','SEKOTONG',
  'SESELA','SIGERONGAN','SURANADI'
]);

function lbrRestiProgressPkmLabel_(value) {
  const raw = normalizeMatneoText_(value, 'Puskesmas', 200) || '';
  const name = raw.toUpperCase().replace(/^PUSKESMAS /, '');
  if (LBR_RESTI_PROGRESS_PKM_LABELS_.indexOf(name) !== -1) return name;
  return raw;
}

function lbrRestiProgressPkmLabelSql_(expr) {
  // Simple CASE on a fixed allowlist; no string from the client becomes SQL.
  const cases = LBR_RESTI_PROGRESS_PKM_LABELS_.map(function(name) {
    return "WHEN '" + name + "' THEN '" + name + "' WHEN 'PUSKESMAS " +
      name + "' THEN '" + name + "'";
  }).join(' ');
  return 'CASE UPPER(' + expr + ') ' + cases + ' ELSE ' + expr + ' END';
}


function lbrRestiProgressAllowed_(actor) {
  // The preview must be explicitly enabled in the isolated development
  // project. Registry and verified scopes, not properties, confer authority.
  if (!actor || !actor.email || typeof PropertiesService === 'undefined') return false;
  const properties = PropertiesService.getScriptProperties();
  if (String(properties.getProperty('LBR_RESTI_PROGRESS_DEV_PREVIEW') || '') !== 'true') return false;
  const emails = String(properties.getProperty('LBR_RESTI_PROGRESS_PREVIEW_EMAILS') || '')
    .split(',').map(function(value) { return value.trim().toLowerCase(); }).filter(Boolean);
  const listed = emails.indexOf(String(actor.email).trim().toLowerCase()) !== -1;
  if (actor.role === MATNEO_V2_ROLES.ADMIN) {
    return actor.canViewClinicalDetail === true && listed;
  }
  // Scope access follows the existing LBR BNBA role contract. For scoped
  // accounts canViewClinicalDetail is a county-wide flag, not an expansion
  // of geographic authority. The separate scoped rollout is opt-in.
  const mode = String(properties.getProperty('LBR_RESTI_PROGRESS_SCOPED_MODE') || '').trim();
  if (mode !== 'ALL_VERIFIED' && !(mode === 'ALLOWLIST' && listed)) return false;
  if (!Array.isArray(actor.scopes)) return false;
  if (actor.role === MATNEO_V2_ROLES.PUSKESMAS) return lbrFacilityScopes_(actor).length > 0;
  if (actor.role === MATNEO_V2_ROLES.BIDAN) return lbrBidanScopes_(actor).length > 0;
  return false;
}

function lbrRestiProgressGeoWhere_(actor, params) {
  const where = lbrScopeWhere_(actor, lbrNormalizeFilters_({}), params);
  if (actor.role !== MATNEO_V2_ROLES.PUSKESMAS) return where;
  // Retain the existing verified multi-bidan fallback only when there is no
  // contradictory definitive Puskesmas. Exact definitive assignments have
  // priority; the canonical presentation labels are never used as authority.
  const keys = lbrFacilityScopes_(actor).map(function(_, index) {
    return '@lbr_facility_' + index;
  });
  if (!keys.length) throw matneoClientError_('Scope Puskesmas terverifikasi tidak tersedia.', 'VERIFIED_SCOPE_REQUIRED');
  return '(' + where + ') AND (d.puskesmas_penanggung_jawab IS NULL OR ' +
    'd.puskesmas_penanggung_jawab IN (' + keys.join(', ') + '))';
}

function getLbrRestiProgressAccess(token) {
  return runMatneoOperation_('getLbrRestiProgressAccess', function() {
    const actor = lbrActor_(token);
    return { allowed: lbrRestiProgressAllowed_(actor) };
  });
}

function lbrRestiProgressFilters_(raw) {
  const f = raw || {};
  const scope = normalizeMatneoText_(f.scope, 'Kelompok baseline kandidat', 80) || '';
  const color = normalizeMatneoText_(f.color, 'Warna perkembangan', 10) || '';
  const review = normalizeMatneoText_(f.review, 'Review bukti', 10) || '';
  const factor = normalizeMatneoText_(f.factor, 'Faktor risiko', 80) || '';
  if (scope && LBR_GROUPS_.indexOf(scope) === -1) throw matneoClientError_('Status pemantauan tidak valid.', 'INVALID_SCOPE');
  if (color && ['RED','GREEN','YELLOW'].indexOf(color) === -1) throw matneoClientError_('Warna tidak valid.', 'INVALID_COLOR');
  if (review && ['YES','NO'].indexOf(review) === -1) throw matneoClientError_('Review tidak valid.', 'INVALID_REVIEW');
  if (factor && !/^[A-Z][A-Z0-9_]*$/.test(factor)) throw matneoClientError_('Faktor tidak valid.', 'INVALID_FACTOR');
  return { scope: scope, color: color, review: review, factor: factor,
    puskesmas: lbrRestiProgressPkmLabel_(f.puskesmas),
    search: normalizeMatneoText_(f.search, 'Nama ibu', 80) || '' };
}

function getLbrRestiProgressPreview(token, rawFilters, page, pageSize) {
  return runMatneoOperation_('getLbrRestiProgressPreview', function() {
    const actor = lbrActor_(token);
    if (!lbrRestiProgressAllowed_(actor)) {
      throw matneoClientError_('Pratinjau RESTI belum diizinkan untuk akun ini.', 'RESTI_PREVIEW_DENIED');
    }
    lbrRequireBnba_(actor);
    const f = lbrRestiProgressFilters_(rawFilters);
    const pagination = matneoPageRequest_(page, pageSize);
    const data = lbrRestiProgressData_(actor, f, pagination, false);
    logMatneoAccess_(actor, data.nikMasked ? 'LBR_RESTI_PROGRESS_PREVIEW' :
      'LBR_RESTI_PROGRESS_PREVIEW_FULL_NIK', 'EPISODE_FACTOR_LIST', null,
      { resultCount: data.rows.length });
    return data;
  });
}

// Private shared query: the export cannot bypass any of the preview scope or
// candidate-integrity checks. Callers must authenticate before entering here.
function lbrRestiProgressData_(actor, f, pagination, forExport) {
    const params = [
      toBQParam_('pr_scope','STRING',f.scope), toBQParam_('pr_color','STRING',f.color),
      toBQParam_('pr_review','STRING',f.review), toBQParam_('pr_factor','STRING',f.factor),
      toBQParam_('pr_pkm','STRING',f.puskesmas), toBQParam_('pr_search','STRING',f.search),
      toBQParam_('pr_limit','INT64',pagination.pageSize), toBQParam_('pr_offset','INT64',pagination.offset)
    ];
    // User filters can only narrow the already authorized episode list.
    // No client-supplied Puskesmas, desa, bidan or label can grant scope.
    const where = lbrRestiProgressGeoWhere_(actor, params);
    const countyPreview = actor.role === MATNEO_V2_ROLES.ADMIN;
    const candidate = '`' + MATNEO_V2_CONFIG.PROJECT_ID + '.' +
      MATNEO_V2_CONFIG.DATASET_ID + '.' + LBR_RESTI_PROGRESS_CANDIDATE_VIEW_ + '`';
    const geoPkmRaw = "COALESCE(NULLIF(TRIM(" + lbrOperationalPuskesmasSql_('d') +
      "),''),'BELUM TERPETAKAN')";
    const geoPkm = lbrRestiProgressPkmLabelSql_(geoPkmRaw);
    const geoDesa = "COALESCE(NULLIF(TRIM(" + lbrOperationalDesaSql_('d') +
      "),''),'BELUM TERPETAKAN')";
    // Single statement snapshot: metadata, facility groups, KPI and paged
    // results agree even if the candidate refresh commits between requests.
    // No patient identity or internal encounter keys come from candidate tables.
    // Global membership checks are identifier-only, internal QA. For a
    // regional user a zero-row scope is legitimate; it must never be
    // replaced by a county-wide result. Global counts never leave the server.
    const sql = 'WITH progress AS (SELECT * FROM ' + candidate + '), ' +
      'geo_membership AS (SELECT pregnancy_episode_id, COUNT(*) AS match_count FROM ' +
      getMatneoTablePath_('HIGH_RISK_DASHBOARD') + ' GROUP BY pregnancy_episode_id), ' +
      'geo AS (SELECT d.pregnancy_episode_id, d.nama_ibu, ' +
      // Full NIK is selected as STRING for registry-authorized accounts.
      // The same server-side geographic scope applies to preview and export.
      (actor.canViewFullNik === true ? 'CAST(d.nik AS STRING)' :
        matneoMaskedIdentifierSql_('d.nik')) + ' AS nik_display, ' +
      geoPkm + ' AS puskesmas, ' + geoDesa + ' AS desa FROM ' +
      getMatneoTablePath_('HIGH_RISK_DASHBOARD') + ' d WHERE ' + where +
      ' QUALIFY COUNT(*) OVER(PARTITION BY d.pregnancy_episode_id)=1), ' +
      'joined AS (SELECT p.*,g.nama_ibu,g.nik_display,g.puskesmas,g.desa ' +
      'FROM progress p JOIN geo g USING(pregnancy_episode_id)), ' +
      "scope_rows AS (SELECT * FROM joined WHERE (@pr_scope='' OR baseline_scope=@pr_scope)), " +
      "base AS (SELECT * FROM scope_rows WHERE (@pr_pkm='' OR puskesmas=@pr_pkm) AND " +
      "(@pr_factor='' OR factor_code=@pr_factor) AND " +
      "(@pr_review='' OR (@pr_review='YES' AND review_required) OR (@pr_review='NO' AND NOT review_required)) AND " +
      "(@pr_search='' OR STRPOS(LOWER(COALESCE(nama_ibu,'')),LOWER(@pr_search))>0)), " +
      "selected AS (SELECT * FROM base WHERE @pr_color='' OR evidence_presentation_color=@pr_color) " +
      'SELECT (SELECT COUNT(*) FROM progress) AS source_factor_count, ' +
      ' (SELECT COUNT(DISTINCT TO_JSON_STRING(STRUCT(pregnancy_episode_id,factor_code))) FROM progress) AS unique_factor_count, ' +
      ' (SELECT COUNT(*) FROM progress p JOIN geo_membership m USING(pregnancy_episode_id) WHERE m.match_count=1) AS mapped_factor_count, ' +
      ' (SELECT COUNT(*) FROM joined) AS scoped_factor_count, ' +
      ' (SELECT COUNT(DISTINCT TO_JSON_STRING(STRUCT(pregnancy_episode_id,factor_code))) FROM joined) AS scoped_unique_factor_count, ' +
      ' (SELECT COUNT(DISTINCT candidate_run_id) FROM progress) AS run_count, ' +
      ' (SELECT COUNTIF((evidence_presentation_color=\'GREEN\') IS DISTINCT FROM (original_safety_color=\'GREEN\') ' +
      ' OR evidence_presentation_color IS NULL OR evidence_presentation_color NOT IN (\'RED\',\'GREEN\',\'YELLOW\') ' +
      ' OR (evidence_presentation_color=\'GREEN\' AND (review_required OR explicit_history_loss OR episode_or_date_hold OR factor_evidence_conflict OR latest_source_review_required IS TRUE OR last_positive_date IS NULL OR last_negative_date IS NULL OR last_negative_date<=last_positive_date)) ' +
      ' OR (explicit_history_loss AND (evidence_presentation_color!=\'YELLOW\' OR NOT review_required)) ' +
      ' OR (evidence_presentation_color IS DISTINCT FROM original_safety_color AND NOT ' +
      '(original_safety_color=\'YELLOW\' AND evidence_presentation_color=\'RED\' AND source_review_positive_highlight AND review_required AND evidence_quality_status=\'SOURCE_REVIEW_ONLY\'))) ' +
      ' FROM progress) AS display_violations, ' +
      ' (SELECT AS STRUCT ANY_VALUE(candidate_run_id) AS candidate_run_id, ' +
      ' ANY_VALUE(snapshot_qa_completed_at) AS assessed_at, ' +
      (countyPreview ? ' ANY_VALUE(candidate_latest_anc) AS latest_anc, ' :
        ' (SELECT MAX(last_anc_date) FROM joined) AS latest_anc, ') +
      ' ANY_VALUE(publication_status) AS publication_status, ANY_VALUE(release_review_status) AS release_review_status, ' +
      ' ANY_VALUE(observed_cohort_release_status) AS cohort_release_status FROM progress) AS snapshot, ' +
      ' (SELECT AS STRUCT COUNT(*) AS factors,COUNT(DISTINCT pregnancy_episode_id) AS episodes, ' +
      " COUNTIF(evidence_presentation_color='RED') AS red, COUNTIF(evidence_presentation_color='GREEN') AS green, " +
      " COUNTIF(evidence_presentation_color='YELLOW') AS yellow, COUNTIF(review_required) AS review, " +
      " COUNTIF(evidence_presentation_color='RED' AND review_required) AS red_review FROM base) AS summary, " +
      ' (SELECT COUNT(*) FROM selected) AS total, ' +
      ' (SELECT COUNT(DISTINCT pregnancy_episode_id) FROM selected) AS total_episodes, ' +
      ' ARRAY(SELECT AS STRUCT puskesmas,COUNT(*) AS factors,COUNT(DISTINCT pregnancy_episode_id) AS episodes, ' +
      "COUNTIF(evidence_presentation_color='RED') AS red,COUNTIF(evidence_presentation_color='GREEN') AS green, " +
      "COUNTIF(evidence_presentation_color='YELLOW') AS yellow,COUNTIF(review_required) AS review " +
      'FROM scope_rows GROUP BY puskesmas ORDER BY puskesmas LIMIT 500) AS facilities, ' +
      ' ARRAY(SELECT DISTINCT factor_code FROM scope_rows ORDER BY factor_code LIMIT 100) AS factors, ' +
      ' ARRAY(SELECT AS STRUCT ' + (forExport ? 'pregnancy_episode_id,' : '') +
      'nama_ibu,nik_display,puskesmas,desa,factor_code,baseline_scope,status_kehamilan,hpht,hpl,last_anc_date, ' +
      'first_positive_date,last_positive_date,last_negative_date,last_evidence_date,baseline_last_positive_date,baseline_last_negative_date, ' +
      'first_evidence_count,latest_evidence_count,first_positive_values,latest_values,registration_lila_cm,registration_lila_status, ' +
      'display_first_date,display_latest_date,display_first_values,display_latest_values,display_first_count,display_latest_count, ' +
      'candidate_factor_status,evidence_direction,evidence_quality_status,quality_label,evidence_presentation_color, ' +
      'original_safety_color,original_episode_display_status,review_required,source_review_positive_highlight,explicit_history_loss ' +
      'FROM selected ORDER BY puskesmas, nama_ibu, pregnancy_episode_id, factor_code ' +
      'LIMIT @pr_limit OFFSET @pr_offset) AS result_rows';
    // ROWS is reserved by GoogleSQL. Only the SQL alias changes; the public
    // response still exposes the existing JSON field rows.
    const results = queryMatneoObjects_(sql, params, {
      allowRestiProgressPreview: true, maxRows: 1, useQueryCache: false,
      timeoutMs: forExport ? 120000 : MATNEO_V2_CONFIG.QUERY_TIMEOUT_MS
    });
    const data = results.length === 1 ? results[0] : null;
    const sourceCount = data && Number(data.source_factor_count);
    const scopedCount = data && Number(data.scoped_factor_count);
    const selectedCount = data && Number(data.total);
    const selectedEpisodes = data && Number(data.total_episodes);
    // The diagnostic log contains only failed predicate codes, not global
    // counts, clinical records, patient identifiers or user search text.
    const failedChecks = [];
    if (!data) {
      failedChecks.push('RESPONSE_MISSING');
    } else {
      if (!Number.isSafeInteger(sourceCount) || sourceCount <= 0) failedChecks.push('CANDIDATE_EMPTY_OR_INVALID');
      if (sourceCount !== Number(data.unique_factor_count)) failedChecks.push('DUPLICATE_FACTORS');
      if (sourceCount !== Number(data.mapped_factor_count)) failedChecks.push('GEOGRAPHY_MEMBERSHIP');
      if (!Number.isSafeInteger(scopedCount) || scopedCount < 0 || scopedCount > sourceCount ||
          scopedCount !== Number(data.scoped_unique_factor_count) ||
          (countyPreview && scopedCount !== sourceCount)) failedChecks.push('SCOPED_MEMBERSHIP');
      if (!Number.isSafeInteger(selectedCount) || selectedCount < 0 || selectedCount > scopedCount ||
          !Number.isSafeInteger(selectedEpisodes) || selectedEpisodes < 0 || selectedEpisodes > selectedCount ||
          !Array.isArray(data.result_rows) || data.result_rows.length > pagination.pageSize ||
          data.result_rows.length > selectedCount) failedChecks.push('PAGED_RESPONSE');
      if (Number(data.run_count) !== 1) failedChecks.push('CANDIDATE_RUN_COUNT');
      if (Number(data.display_violations) !== 0) failedChecks.push('DISPLAY_SAFETY');
      if (!data.snapshot || data.snapshot.publication_status !== 'CANDIDATE_ONLY_NOT_PUBLISHED') {
        failedChecks.push('PUBLICATION_STATUS');
      }
    }
    if (failedChecks.length) {
      console.warn(JSON.stringify({
        severity: 'WARNING', component: 'matneo_v2', operation: forExport ? 'getLbrRestiProgressExport' : 'getLbrRestiProgressPreview',
        checks: failedChecks
      }));
      throw matneoClientError_('Pratinjau kandidat belum memenuhi pemeriksaan keanggotaan atau kualitas.', 'RESTI_PREVIEW_HOLD');
    }
    // No raw clinical JSON or encounter IDs. Full NIK is permission-gated above.
    return { snapshot: data.snapshot, summary: data.summary, rows: data.result_rows || [],
      facilities: data.facilities || [], factors: data.factors || [],
      total: selectedCount, totalEpisodes: selectedEpisodes,
      nikMasked: actor.canViewFullNik !== true,
      scopeMode: countyPreview ? 'KABUPATEN' :
        actor.role === MATNEO_V2_ROLES.PUSKESMAS ? 'PUSKESMAS' : 'BIDAN_DESA',
      page: pagination.page, pageSize: pagination.pageSize };
}

const LBR_RESTI_EXPORT_MAX_ROWS_ = 5000;
const LBR_RESTI_EXPORT_MAX_CHARS_ = 3000000;

// Only the authenticated user can download. This creates no Drive file and
// grants no IAM permissions or access to another user's geography.
function getLbrRestiProgressExport(token, rawFilters, expectedRunId, expectedTotal) {
  return runMatneoOperation_('getLbrRestiProgressExport', function() {
    const actor = lbrActor_(token);
    if (!lbrRestiProgressAllowed_(actor)) {
      throw matneoClientError_('Pratinjau RESTI belum diizinkan untuk akun ini.', 'RESTI_PREVIEW_DENIED');
    }
    lbrRequireBnba_(actor);
    const f = lbrRestiProgressFilters_(rawFilters);
    if (actor.role === MATNEO_V2_ROLES.ADMIN && !f.puskesmas) {
      throw matneoClientError_('Pilih satu Puskesmas sebelum ekspor CSV.', 'RESTI_EXPORT_PKM_REQUIRED');
    }
    const runId = normalizeMatneoText_(expectedRunId, 'Snapshot kandidat', 128);
    const total = Number(expectedTotal);
    if (!runId || !Number.isSafeInteger(total) || total < 1) {
      throw matneoClientError_('Tampilkan hasil filter sebelum ekspor CSV.', 'RESTI_EXPORT_REFRESH_REQUIRED');
    }
    if (total > LBR_RESTI_EXPORT_MAX_ROWS_) {
      throw matneoClientError_('Maksimal 5.000 baris per CSV. Persempit filter Puskesmas atau faktor risiko.', 'RESTI_EXPORT_LIMIT');
    }
    // One query, one snapshot, all selected rows. The limit comes from the
    // loaded count, not the current page. Count/run mismatch fails closed.
    const data = lbrRestiProgressData_(actor, f, {page:1,pageSize:total,offset:0}, true);
    if (!data.snapshot || data.snapshot.candidate_run_id !== runId ||
        data.total !== total || data.rows.length !== total) {
      throw matneoClientError_('Data berubah atau belum lengkap. Klik Tampilkan kembali sebelum ekspor.', 'RESTI_EXPORT_SNAPSHOT_MISMATCH');
    }
    if (data.rows.some(function(row) { return !row.pregnancy_episode_id || !row.factor_code; }) ||
        new Set(data.rows.map(function(row) {
          return JSON.stringify([row.pregnancy_episode_id,row.factor_code]);
        })).size !== total) {
      throw matneoClientError_('Integritas baris ekspor belum lulus. Hubungi administrator.', 'RESTI_EXPORT_MEMBERSHIP');
    }
    const csv = lbrRestiProgressCsv_(data.rows);
    if (csv.length > LBR_RESTI_EXPORT_MAX_CHARS_) {
      throw matneoClientError_('Isi CSV terlalu besar. Persempit filter sebelum ekspor.', 'RESTI_EXPORT_SIZE');
    }
    const nikMasked = actor.canViewFullNik !== true;
    logMatneoAccess_(actor, nikMasked ? 'LBR_RESTI_PROGRESS_EXPORT_CSV' :
      'LBR_RESTI_PROGRESS_EXPORT_CSV_FULL_NIK', 'EPISODE_FACTOR_LIST', null, { resultCount: total });
    return {csv:csv,total:total,candidateRunId:runId,nikMasked:nikMasked};
  });
}

const LBR_RESTI_FACTOR_LABELS_ = Object.freeze({
  ANEMIA: 'Anemia terindikasi', KEK: 'Risiko kurang energi kronis (KEK)',
  KEK_ANC: 'Risiko kurang energi kronis (KEK)',
  KEK_REGISTRATION_PROVISIONAL: 'Risiko KEK dari pendaftaran (perlu konfirmasi)',
  HYPERTENSION: 'Tekanan darah tinggi terindikasi', AGE_LT20: 'Usia ibu berisiko (<20 tahun)',
  AGE_GT35: 'Usia ibu berisiko (>35 tahun)', SHORT_STATURE: 'Tinggi badan <145 cm tercatat',
  UNDERWEIGHT_PREPREG_BMI: 'Berat badan sebelum hamil rendah (berdasarkan IMT)',
  HIGH_PARITY: 'Riwayat persalinan banyak', PREECLAMPSIA: 'Ada catatan preeklampsia',
  ECLAMPSIA: 'Ada catatan eklampsia', NON_CEPHALIC_PRESENTATION: 'Ada catatan posisi janin bukan kepala',
  NON_CEPHALIC_36W_PLUS_RECORDED: 'Posisi janin bukan kepala pada usia ≥36 minggu (tercatat)',
  HIV_REACTIVE: 'Skrining HIV reaktif tercatat', SYPHILIS_POSITIVE: 'Hasil sifilis positif tercatat',
  HEPATITIS_REPORTED_POSITIVE: 'Hasil hepatitis positif dilaporkan'
});
function lbrRestiFactorLabel_(code) {
  return LBR_RESTI_FACTOR_LABELS_[code] || 'Faktor tercatat: ' + String(code || 'Belum tersedia');
}

function lbrRestiCsvCell_(value) {
  let text = value == null ? '' : String(value);
  // All fields quoted; never let source text become a spreadsheet formula.
  if (typeof value !== 'number' &&
      (/^[\s\x00-\x1f\x7f\uFEFF]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text))) {
    text = "'" + text;
  }
  return '"' + text.replace(/"/g, '""') + '"';
}

function lbrRestiCsvSources_(values) {
  return Array.from(new Set((values || []).map(function(v) {
    return v.source_system || 'SUMBER_LAIN';
  }))).join(' | ');
}

function lbrRestiCsvEvidence_(values, count) {
  // Keep source and value paired; simultaneous differing results are retained.
  const details = values || [];
  const evidence = details.map(function(v) {
    const conflict = v.within_encounter_conflict || (v.positive && v.negative);
    const value = v.value_text || (conflict ? 'Bukti bertentangan (detail hasil tidak tersedia)' :
      v.positive ? 'Indikasi positif tercatat (detail hasil tidak tersedia)' :
      v.negative ? 'Bukti negatif tercatat (detail hasil tidak tersedia)' : 'Detail hasil tidak tersedia');
    return [v.source_system || 'SUMBER_LAIN',value,
      conflict && v.value_text ? 'bukti bertentangan' : '',
      v.source_review_required ? 'review sumber' : ''].filter(Boolean).join(' · ');
  }).join(' | ');
  const omitted = Number(count) - details.length;
  return evidence + (omitted > 0 ? (evidence ? ' | ' : '') + '+' + omitted + ' bukti lain (detail terbatas)' : '');
}

function lbrRestiProgressCsv_(dataRows) {
  const headers = [
    'Nama ibu','NIK','Puskesmas','Desa','Faktor risiko','HPHT','HPL',
    'Tanggal bukti awal positif','Hasil bukti awal','Sumber bukti awal',
    'Tanggal bukti terakhir','Hasil bukti terakhir','Sumber bukti terakhir',
    'Warna','ANC terakhir','Status kehamilan','Kelompok baseline','Episode kehamilan'
  ];
  const colorLabels = {RED:'MERAH',GREEN:'HIJAU',YELLOW:'KUNING'};
  const lines = [headers.map(lbrRestiCsvCell_).join(',')];
  dataRows.forEach(function(r) {
    const cells = [
      r.nama_ibu,r.nik_display,r.puskesmas,r.desa,lbrRestiFactorLabel_(r.factor_code),r.hpht,r.hpl,
      r.display_first_date,lbrRestiCsvEvidence_(r.display_first_values,r.display_first_count),lbrRestiCsvSources_(r.display_first_values),
      r.display_latest_date,lbrRestiCsvEvidence_(r.display_latest_values,r.display_latest_count),lbrRestiCsvSources_(r.display_latest_values),
      colorLabels[r.evidence_presentation_color],r.last_anc_date,r.status_kehamilan,r.baseline_scope,r.pregnancy_episode_id
    ];
    lines.push(cells.map(lbrRestiCsvCell_).join(','));
  });
  return lines.join('\r\n') + '\r\n';
}
