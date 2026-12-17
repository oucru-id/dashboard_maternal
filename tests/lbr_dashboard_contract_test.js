const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const source = (name) => fs.readFileSync(path.join(root, name), 'utf8');
for (const name of ['Config.gs', 'MatneoHighRiskDashboardService.gs']) {
  new Function(source(name));
}
new Function(source('ScriptsLbrDashboard.html').replace('<script>', '').replace('</script>', ''));
new Function(source('ScriptsLbrTable.html').replace('<script>', '').replace('</script>', ''));

const actor = {
  email: 'bidan@example.org', role: 'bidan', displayName: 'Bidan Uji',
  canViewClinicalDetail: false,
  scopes: [{ scope_type: 'BIDAN_DESA', is_verified: true,
    scope_id: JSON.stringify({ puskesmas: 'Puskesmas A', desa: 'Desa X', nama_bidan: 'Bidan Uji' }) }]
};
const captured = [];
const context = vm.createContext({
  console, Date, Math, JSON,
  MATNEO_V2_ROLES: { ADMIN: 'admin', KABUPATEN: 'kabupaten', PUSKESMAS: 'puskesmas', BIDAN: 'bidan' },
  ROLES: { MATNEO_SCOPED: 'matneo_scoped' },
  MATNEO_PERMISSIONS_: { VIEW_DASHBOARD: 'VIEW_DASHBOARD' },
  MATNEO_V2_CONFIG: {
    PROJECT_ID: 'spheres-lombok-barat', DATASET_ID: 'matneo_matching',
    TIME_ZONE: 'Asia/Makassar', HIGH_RISK_FRESH_DAYS: 1, HIGH_RISK_WARN_DAYS: 3,
    TABLES: { HIGH_RISK_DASHBOARD: 'v_high_risk_maternal_bnba_dashboard',
      BIDAN_SUMMARY: 'v_high_risk_maternal_bidan_summary',
      ANC_ENCOUNTERS: 't_anc_encounter_all_sources',
      ANC_APP_VIEW: 'v_anc_anchor_with_history',
      SIGIZI_ANC_FACILITY_DISPLAY: 'v_sigizi_anc_facility_display' },
    REFERENCE_TABLES: { BIDAN_ROSTER: { datasetId: 'raw_data', tableId: 'list_bidan_desa_dws_hp' } }
  },
  normalizeEmail_: (value) => value.toLowerCase(),
  normalizeMatneoText_: (value, label, max) => {
    const text = String(value || '').trim();
    if (text.length > max) throw Error(label);
    return text || null;
  },
  validateMatneoEpisodeId_: (value) => String(value),
  matneoPageRequest_: (page, pageSize) => ({ page: page || 1, pageSize: pageSize || 20, offset: 0 }),
  matneoClientError_: (message, code) => Object.assign(Error(message), { code, clientSafe: true }),
  runMatneoOperation_: (operation, callback) => callback(),
  requireMatneoSessionActor_: () => ({
    signedIn: { email: 'bidan@example.org', role: 'matneo_scoped' }, actor: actor
  }),
  toBQParam_: (name, type, value) => ({ name, type, value }),
  matneoMaskedIdentifierSql_: (expression) =>
    `CONCAT('****', RIGHT(CAST(${expression} AS STRING), 4))`,
  getMatneoTablePath_: (key) => '`spheres-lombok-barat.matneo_matching.' +
    ({ HIGH_RISK_DASHBOARD: 'v_high_risk_maternal_bnba_dashboard',
      BIDAN_SUMMARY: 'v_high_risk_maternal_bidan_summary',
      ANC_ENCOUNTERS: 't_anc_encounter_all_sources',
      ANC_APP_VIEW: 'v_anc_anchor_with_history',
      SIGIZI_ANC_FACILITY_DISPLAY: 'v_sigizi_anc_facility_display' })[key] + '`',
  getMatneoReferenceTablePath_: () => '`spheres-lombok-barat.raw_data.list_bidan_desa_dws_hp`',
  queryMatneoObjects_: (sql, params) => {
    captured.push({ sql, params: params.slice() });
    if (sql.includes('COUNT(*) AS total FROM')) return [{ total: 0 }];
    return [];
  },
  logMatneoAccess_: () => {},
  Utilities: { formatDate: () => '2026-11-02' }
});
vm.runInContext(source('MatneoHighRiskDashboardService.gs'), context);
const queryStub = context.queryMatneoObjects_;
vm.runInContext(source('MatneoQueryPolicy.gs'), context);
context.queryMatneoObjects_ = queryStub;

const scopeParams = [];
const bidanWhere = context.lbrScopeWhere_(actor, context.lbrNormalizeFilters_({}), scopeParams);
assert.match(bidanWhere, /bidan_assignment_valid_flag IS TRUE/);
assert.match(bidanWhere, /puskesmas_penanggung_jawab = @lbr_bidan_0_p/);
assert.match(bidanWhere, /desa_penanggung_jawab = @lbr_bidan_0_d/);
assert.match(bidanWhere, /nama_bidan_penanggung_jawab = @lbr_bidan_0_b/);
assert.equal(scopeParams.length, 3);
assert.throws(() => context.lbrScopeWhere_(actor,
  context.lbrNormalizeFilters_({ desa: 'Desa Y' }), []), /di luar izin/);
assert.throws(() => context.lbrScopeWhere_(actor,
  context.lbrNormalizeFilters_({ puskesmas: 'Puskesmas B' }), []), /di luar izin/);

const puskesmas = { role: 'puskesmas', scopes: [{ scope_type: 'PUSKESMAS',
  scope_id: 'Puskesmas A', is_verified: true }] };
const facilityWhere = context.lbrScopeWhere_(puskesmas, context.lbrNormalizeFilters_({}), []);
assert.match(facilityWhere, /puskesmas_penanggung_jawab/);
assert.match(facilityWhere, /mapping_qa_status = '04_MULTIPLE_BIDAN'/);
assert.match(facilityWhere, /puskesmas_group_candidate/);
assert.match(facilityWhere, /puskesmas_mapping_status = 'MATCHED_PUSKESMAS_NAME'/);
assert.doesNotMatch(facilityWhere, /02_NO_ROSTER_MATCH/);
assert.throws(() => context.lbrScopeWhere_(puskesmas,
  context.lbrNormalizeFilters_({ puskesmas: 'Puskesmas B' }), []), /di luar izin/);

const kabupaten = { role: 'kabupaten', scopes: [] };
assert.throws(() => context.lbrScopeWhere_(kabupaten,
  context.lbrNormalizeFilters_({ scopeBasis: 'responsibility' }), []),
  /Pilih satu Puskesmas/);
assert.match(context.lbrScopeWhere_(kabupaten,
  context.lbrNormalizeFilters_({ scopeBasis: 'responsibility', puskesmas: 'Puskesmas A' }), []),
  /puskesmas_penanggung_jawab/);
assert.equal(context.lbrNormalizedAreaKey_('Puskesmas Lingsar'), 'LINGSAR');
[
  context.lbrOperationalDesaSql_('d'),
  context.lbrOperationalPuskesmasSql_('d'),
  context.lbrOperationalBidanNamesSql_('d', 'rr')
].forEach((sql) => {
  assert.match(sql, /mapping_qa_status = '04_MULTIPLE_BIDAN'/);
  assert.match(sql, /puskesmas_mapping_status = 'MATCHED_PUSKESMAS_NAME'/);
  assert.doesNotMatch(sql, /02_NO_ROSTER_MATCH/);
});
assert.match(context.lbrScopeWhere_(puskesmas,
  context.lbrNormalizeFilters_({ desa: 'BATU MEKAR' }), []), /COALESCE\(d\.desa_penanggung_jawab/);
assert.match(context.lbrRosterResponsibilityCteSql_(), /raw_data\.list_bidan_desa_dws_hp/);

captured.length = 0;
actor.role = 'puskesmas';
actor.scopes = [{ scope_type: 'PUSKESMAS', scope_id: 'Puskesmas A', is_verified: true }];
context.getLbrDashboardOverview('token', {
  scopeBasis: 'responsibility', puskesmas: 'Puskesmas A'
});
assert(captured.length >= 4);
assert(captured.every((item) => item.sql.includes('raw_data.list_bidan_desa_dws_hp')));
assert(captured.every((item) => item.sql.includes("mapping_qa_status = '04_MULTIPLE_BIDAN'")));
assert(captured.every((item) => item.sql.includes(
  "puskesmas_mapping_status = 'MATCHED_PUSKESMAS_NAME'")));
const facilityAreaQuery = captured.find((item) => item.sql.includes('ANY_VALUE(operational_bidan_names)'));
assert(facilityAreaQuery);
assert.match(facilityAreaQuery.sql, /COALESCE\(operational_desa, 'BELUM TERPETAKAN'\)/);
actor.role = 'bidan';
actor.scopes = [{ scope_type: 'BIDAN_DESA', is_verified: true,
  scope_id: JSON.stringify({ puskesmas: 'Puskesmas A', desa: 'Desa X', nama_bidan: 'Bidan Uji' }) }];
captured.length = 0;

assert.match(context.lbrSummarySql_(), /01_KANDIDAT_AKTIF_SEBELUM_HPL/);
assert.match(context.lbrSummarySql_(), /DATE_SUB\(risk_snapshot_date, INTERVAL 28 DAY\)/);
assert.match(context.lbrSummarySql_(), /04_LEWAT_HPL_GT84/);
assert.match(context.lbrSummarySql_(), /AS perlu_telaah_luaran/);
assert.throws(() => context.lbrNormalizeFilters_({ monitoringGroup: 'UNEXPECTED' }), /tidak valid/);
assert.throws(() => context.lbrNormalizeFilters_({ factor: "AGE_GT35' OR TRUE" }), /tidak valid/);
const factorParams = [];
const factorWhere = context.lbrScopeWhere_(puskesmas,
  context.lbrNormalizeFilters_({ factor: 'AGE_GT35' }), factorParams);
assert.match(factorWhere, /puskesmas_penanggung_jawab/);
assert.match(factorWhere, /@lbr_factor IN UNNEST\(IFNULL\(d\.latest_supported_risk_factors/);
assert(factorParams.some((param) => param.name === 'lbr_factor' && param.value === 'AGE_GT35'));

captured.length = 0;
context.getLbrDashboardOverview('token', { factor: 'AGE_GT35' });
const factorQuery = captured.find((item) => item.sql.includes('UNNEST(latest_supported_risk_factors) AS factor_code'));
assert(factorQuery);
assert.match(factorQuery.sql, /COUNT\(DISTINCT pregnancy_episode_id\) AS episodes/);
assert.match(factorQuery.sql, /COUNT\(DISTINCT IF\(REGEXP_CONTAINS\(TRIM\(CAST\(nik AS STRING\)\), r'\^\[0-9\]\{16\}\$'\), TRIM\(CAST\(nik AS STRING\)\), NULL\)\) AS unique_mothers/);
assert.match(factorQuery.sql, /AS episodes_without_valid_nik/);
assert.match(factorQuery.sql, /monitoring_group = '01_KANDIDAT_AKTIF_SEBELUM_HPL'/);
assert.match(factorQuery.sql, /GROUP BY factor_code ORDER BY episodes DESC, factor_code/);
assert.doesNotMatch(factorQuery.sql, /LIMIT 5/);
assert.match(factorQuery.sql, /bidan_assignment_valid_flag IS TRUE/);
assert(!factorQuery.params.some((param) => param.name === 'lbr_factor'));
assert(captured.filter((item) => item !== factorQuery)
  .every((item) => item.params.some((param) => param.name === 'lbr_factor' &&
    param.value === 'AGE_GT35')));
assert.equal(context.assertMatneoReadOnlySql_(factorQuery.sql), factorQuery.sql);

captured.length = 0;
context.getLbrBnba('token', { queue: 'CANDIDATE' }, 1, 20, 'Ibu', 'nama_ibu', 'asc');
assert.equal(captured.length, 2);
assert(captured.every((item) => item.sql.includes('bidan_assignment_valid_flag IS TRUE')));
assert(captured.every((item) => item.sql.includes('nama_bidan_penanggung_jawab')));
assert(captured[1].sql.includes('LIMIT @lbr_limit OFFSET @lbr_offset'));
assert(!captured[1].sql.includes('SELECT * FROM searched'));
assert(!captured[1].sql.includes(' nik,'));
assert.match(captured[1].sql, /nik_display/);
assert.doesNotMatch(captured[1].sql, /FALSE AS nik_is_masked/);
assert.match(captured[1].sql, /CAST\(NULL AS STRING\) AS alamat/);
assert.match(captured[1].sql, /SAFE_CAST\(hpht AS DATE\) AS hpht/);
assert.match(captured[1].sql, /SAFE_CAST\(tanggal_lahir_ibu AS DATE\) AS tanggal_lahir_ibu/);
assert.match(captured[1].sql, /AS usia_ibu_saat_hpht/);
assert.match(captured[1].sql, /operational_bidan_names/);
assert.match(captured[1].sql, /ORDER BY nama_ibu ASC NULLS LAST, pregnancy_episode_id/);
assert.equal(context.assertMatneoReadOnlySql_(captured[1].sql), captured[1].sql);

captured.length = 0;
context.getLbrBnbaExport('token', { queue: 'HIGH_RISK' }, 'Ibu', 'hpl', 'desc');
assert.equal(captured.length, 2);
assert(captured.every((item) => item.sql.includes('bidan_assignment_valid_flag IS TRUE')));
assert.match(captured[1].sql, /LIMIT @lbr_export_limit/);
assert.match(captured[1].sql, /nik_display/);
assert.doesNotMatch(captured[1].sql, /\balamat\b/);
assert.doesNotMatch(captured[1].sql, /\bnik,/);
assert.match(captured[1].sql, /ORDER BY SAFE_CAST\(hpl AS DATE\) DESC NULLS LAST/);
assert.match(captured[1].sql, /AS usia_ibu_saat_hpht/);
assert.equal(context.assertMatneoReadOnlySql_(captured[1].sql), captured[1].sql);
assert.throws(() => context.lbrOrderBy_('nik; DROP TABLE x', 'asc'), /Pengurutan tabel tidak valid/);
assert.throws(() => context.lbrOrderBy_('nik', 'up'), /Pengurutan tabel tidak valid/);

captured.length = 0;
actor.canViewFullNik = true;
const fullNikList = context.getLbrBnba('token', { queue: 'HIGH_RISK' }, 1, 20, '', 'nik', 'asc');
assert.equal(fullNikList.nikMasked, false);
assert.match(captured[1].sql, /CAST\(nik AS STRING\) AS nik_display, FALSE AS nik_is_masked/);
assert.match(captured[1].sql, /ORDER BY CAST\(nik AS STRING\) ASC NULLS LAST/);
actor.canViewFullNik = false;

captured.length = 0;
context.getLbrBnba('token', { queue: 'CANDIDATE', factor: 'AGE_GT35' }, 1, 20, '');
assert.equal(captured.length, 2);
assert(captured.every((item) => item.sql.includes('bidan_assignment_valid_flag IS TRUE')));
assert(captured.every((item) => item.sql.includes('@lbr_factor IN UNNEST')));
assert(captured.every((item) => item.params.some((param) =>
  param.name === 'lbr_factor' && param.value === 'AGE_GT35')));

captured.length = 0;
assert.throws(() => context.getLbrEpisodeDetail('token', 'episode-other'), /tidak ditemukan/);
assert(captured[0].sql.includes('pregnancy_episode_id = @lbr_episode_id'));
assert(captured[0].sql.includes('bidan_assignment_valid_flag IS TRUE'));
assert.match(captured[0].sql, /nik_display/);
assert.match(captured[0].sql, /CAST\(NULL AS STRING\) AS alamat/);
assert.match(captured[0].sql, /SAFE_CAST\(tanggal_lahir_ibu AS DATE\) AS tanggal_lahir_ibu/);
assert.match(captured[0].sql, /AS usia_ibu_saat_hpht/);
assert.throws(() => context.getLbrEpisodeNik('token', 'episode-own'), /izin melihat NIK lengkap/);
actor.email = 'other@example.org';
assert.throws(() => context.lbrActor_('token'), /tidak cocok/);
actor.email = 'bidan@example.org';

captured.length = 0;
actor.canViewFullNik = true;
context.queryMatneoObjects_ = (sql, params) => {
  captured.push({ sql, params: params.slice() });
  return sql.includes('LIMIT 2') ? [{ pregnancy_episode_id: 'episode-own' }] : [];
};
const detail = context.getLbrEpisodeDetail('token', 'episode-own');
assert.equal(detail.ancHistory.length, 0);
assert.match(captured[0].sql, /TRUE AS nik_is_masked/);
assert.match(captured[0].sql, /alamat/);
assert.match(captured[1].sql, /anc_12t_documentation/);
assert.match(captured[1].sql, /reported_k1_k6/);
assert.match(captured[2].sql, /pregnancy_linkage_status = 'DIRECT_LINKED'/);
assert.match(captured[2].sql, /hb_g_dl/);
assert.match(captured[2].sql, /sbp_mmhg/);
assert.match(captured[2].sql, /IF\(e\.source_system = 'SIGIZI', e\.clinical_detail_json, NULL\)/);
assert.match(captured[2].sql, /IF\(e\.source_system = 'EPUS', e\.source_evidence_json, NULL\)/);
assert.match(captured[2].sql, /k_visit_mapping_status/);
assert.match(captured[0].sql, /e\.source_encounter_key/);
assert.match(captured[2].sql, /SELECT e\.source_encounter_key/);
assert.match(captured[2].sql, /v_sigizi_anc_facility_display/);
assert.match(captured[2].sql, /e\.source_encounter_key = f\.source_encounter_key/);
assert.match(captured[2].sql, /COUNT\(\*\) OVER \(PARTITION BY source_encounter_key\) = 1/);
assert.match(captured[2].sql, /e\.pregnancy_linkage_status = 'DIRECT_LINKED'/);
assert.equal(captured.length, 3);
assert.equal(context.assertMatneoReadOnlySql_(captured[2].sql), captured[2].sql);
captured.length = 0;
context.queryMatneoObjects_ = (sql, params) => {
  captured.push({ sql, params: params.slice() });
  if (captured.length === 1) return [{ pregnancy_episode_id: 'episode-own' }];
  if (captured.length === 2) return [{ reported_k1_k6: { k1: { date_count: 1 } },
    anc_12t_documentation: { t05_tfu_recorded: true } }];
  return [{ anc_date: '2026-09-01', source_system: 'SIGIZI', facility_name: 'Puskesmas A',
    k_visit_reported: 'K1', clinical_detail_json: JSON.stringify({
      tfu_category: 'SESUAI', tt_last: 'TT2', ttd_count: 30,
      hiv: 'NON_REAKTIF', sifilis: 'POSITIF', counseling: 'Gizi ibu', maternal_nik: 'RAHASIA'
    }), source_evidence_json: '[{"maternal_nik":"RAHASIA"}]' }];
};
const clinicalDetail = context.getLbrEpisodeDetail('token', 'episode-own');
assert.equal(clinicalDetail.reportedK1K6.k1.date_count, 1);
assert.equal(clinicalDetail.ancHistory[0].clinical12t.tfu_category, 'SESUAI');
assert.equal(clinicalDetail.ancHistory[0].clinical12t.ttd_count, '30');
assert.equal(clinicalDetail.ancHistory[0].clinical12t.sifilis, 'POSITIF');
assert.equal(clinicalDetail.ancHistory[0].clinical12t.maternal_nik, undefined);
assert.equal(clinicalDetail.ancHistory[0].clinical_detail_json, undefined);
assert.equal(clinicalDetail.ancHistory[0].source_evidence_json, undefined);
const epus12t = context.lbrExtractClinical12t_({ anc_date: '2026-09-02', source_system: 'EPUS',
  source_evidence_json: JSON.stringify([{ event_datetime: '2026-09-02T10:00:00',
    tfu_cm: 25, extra_fields: [{ field_name: 'ANC_USG_PERFORMED', field_value: 'true' },
      { field_name: 'ANC_USG_BPD', field_value: '62' }] }]) });
assert.equal(epus12t.tfu_cm, '25');
assert.equal(epus12t.usg_bpd_mm, '62');
assert.equal(epus12t.usg_performed, 'true');
captured.length = 0;
context.queryMatneoObjects_ = (sql, params) => {
  captured.push({ sql, params: params.slice() });
  return [{ nik_full: '5201000000000001' }];
};
assert.equal(context.getLbrEpisodeNik('token', 'episode-own'), '5201000000000001');
assert.match(captured[0].sql, /bidan_assignment_valid_flag IS TRUE/);
assert.match(captured[0].sql, /pregnancy_episode_id = @lbr_episode_id/);
actor.canViewFullNik = false;
context.queryMatneoObjects_ = queryStub;

const legacyContext = vm.createContext({
  ROLES: { MATNEO_SCOPED: 'matneo_scoped' },
  requireSession_: () => ({ email: 'bidan@example.org', role: 'matneo_scoped' })
});
vm.runInContext(source('AuditService.gs'), legacyContext);
assert.throws(() => legacyContext.checkAccess_('token'), /hanya dapat mengakses dashboard MATNEO 2.0/);

const page = source('PageLbrDashboard.html');
const lbrScript = source('ScriptsLbrDashboard.html');
const tablePage = source('PageLbrTable.html');
const tableScript = source('ScriptsLbrTable.html');
assert.match(tablePage, /data-lbr-sort="tanggal_lahir"/);
assert.match(tablePage, /data-lbr-sort="usia_saat_hpht"/);
assert.match(tableScript, /tanggal_lahir_ibu/);
assert.match(tableScript, /usia_ibu_saat_hpht/);
assert.match(tableScript, /function lbrTableMaternalAgeLabel/);
assert.match(tableScript, /function lbrTableBidanLabel/);
assert.doesNotMatch(tableScript, /lbrMaternalAgeLabel\(row\.usia_ibu_saat_hpht\)/);
assert.match(lbrScript, /Tanggal lahir ibu/);
assert.match(lbrScript, /Usia ibu saat HPHT/);
assert.match(lbrScript, /function lbrOperationalBidanLabel/);
assert(lbrScript.indexOf("riskTitle.textContent = 'Bukti faktor risiko") <
  lbrScript.indexOf("ancTitle.textContent = 'Riwayat ANC"));
assert.match(lbrScript, /if \(!LbrState\.access\.canViewFullNik\)/);
assert.match(lbrScript, /getLbrEpisodeNik/);
assert.match(lbrScript, /t01_weight_recorded/);
assert.match(lbrScript, /t12_counseling_note_recorded/);
assert(lbrScript.indexOf('lbrRenderKVisits(root,') < lbrScript.indexOf('lbrRender12tDocumentation(root,'));
const lbrBrowserContext = vm.createContext({
  document: { addEventListener: () => {} }, formatDate: (value) => value
});
vm.runInContext(lbrScript.replace('<script>', '').replace('</script>', ''), lbrBrowserContext);
assert.match(lbrBrowserContext.lbrOperationalBidanLabel({
  operational_bidan_names: ['Bidan A', 'Bidan B']
}), /Bidan A \/ Bidan B.*dua bidan aktif/);
const sigizi = { source_system: 'SIGIZI', facility_enrichment_key: 'enc-1',
  facility_name: 'M BISRI', tempat_pelayanan_tertulis: 'M BISRI',
  puskesmas_pelapor: 'Banyumulek', status_pemetaan_pelapor: 'SINGLE_OFFICIAL_PUSKESMAS',
  label_perlu_verifikasi: true };
const sigiziDisplay = lbrBrowserContext.lbrAncFacilityInfo(sigizi);
assert.equal(sigiziDisplay.main, 'Puskesmas pelapor: Banyumulek');
assert(sigiziDisplay.detail.includes('Tempat pemeriksaan: Belum terverifikasi'));
assert(sigiziDisplay.detail.includes('Tempat pelayanan tertulis: M BISRI'));
for (const label of ['M BISRI', 'NURMALA', 'TUTY ALAWIYAH', 'NURMALA APRILIANTI']) {
  const display = lbrBrowserContext.lbrAncFacilityInfo({ ...sigizi,
    facility_name: label, tempat_pelayanan_tertulis: label });
  assert(!display.main.includes(label));
  assert(display.detail.includes('Tempat pelayanan tertulis: ' + label));
}
for (const [status, expected] of [
  ['NO_OFFICIAL_PUSKESMAS', 'Belum diketahui'],
  ['REVIEW_MIXED_ORGANIZATION_IDS', 'Perlu verifikasi'],
  ['REVIEW_MULTIPLE_PUSKESMAS', 'Lebih dari satu kandidat, perlu verifikasi']
]) {
  assert.equal(lbrBrowserContext.lbrAncFacilityInfo({ ...sigizi,
    status_pemetaan_pelapor: status }).main, 'Puskesmas pelapor: ' + expected);
}
const sourcePlace = lbrBrowserContext.lbrAncFacilityInfo({ ...sigizi,
  facility_name: 'POSKESDES DASAN GERES',
  tempat_pelayanan_tertulis: 'POSKESDES DASAN GERES',
  fasilitas_untuk_tampilan: 'Banyumulek', label_perlu_verifikasi: false });
assert.equal(sourcePlace.main, 'Tempat pelayanan tertulis: POSKESDES DASAN GERES');
for (const label of ['PUSKESMAS KURIPAN', 'POSYANDU JERINGO TIMUR', 'PRAKTIK DOKTER SPOG']) {
  assert.equal(lbrBrowserContext.lbrAncFacilityInfo({ ...sigizi,
    facility_name: label, tempat_pelayanan_tertulis: label,
    label_perlu_verifikasi: false }).main, 'Tempat pelayanan tertulis: ' + label);
}
assert.equal(lbrBrowserContext.lbrAncFacilityInfo({ ...sigizi, source_system: 'EPUS' }).main,
  'M BISRI');
assert.equal(lbrBrowserContext.lbrAncFacilityInfo({ ...sigizi, facility_enrichment_key: null }).main,
  'M BISRI');
const results12t = lbrBrowserContext.lbr12tResults({ weight_kg: 72, hb_g_dl: 10.5,
  clinical12t: { tfu_category: 'SESUAI', tt_last: 'TT2', ttd_count: '30',
    hiv: 'NON_REAKTIF', counseling: 'Gizi ibu' } });
assert(results12t.some((item) => item[0] === 't05_tfu_recorded' && item[1].includes('SESUAI')));
assert(results12t.some((item) => item[0] === 't07_tt_history_recorded' && item[1].includes('TT2')));
assert(results12t.some((item) => item[0] === 't09_lab_recorded' && item[1].includes('10.5')));
assert(results12t.some((item) => item[0] === 't12_counseling_note_recorded'));
const sifilisEvidence = { risk_factors_in_encounter: ['SYPHILIS_POSITIVE'] };
assert.equal(lbrBrowserContext.lbrRiskEvidenceDetail(sifilisEvidence,
  [clinicalDetail.ancHistory[0]]), 'Sifilis sumber: POSITIF');
assert.match(lbrBrowserContext.lbrRiskEvidenceDetail(sifilisEvidence, []),
  /Catatan ANC sumber yang tepat tidak ditemukan/);
assert.equal(lbrBrowserContext.lbrRiskEvidenceDetail(sifilisEvidence,
  [{ clinical12t: { sifilis: 'NEGATIF' } }]), 'Sifilis sumber: NEGATIF');
assert.equal(lbrBrowserContext.lbrRiskEvidenceDetail({
  risk_factors_in_encounter: ['HIV_REACTIVE', 'HEPATITIS_REPORTED_POSITIVE']
}, [{ clinical12t: { hiv: 'REAKTIF', hepatitis: 'POSITIF' } }]),
  'HIV sumber: REAKTIF · Hepatitis sumber: POSITIF');
function node(tag) {
  return { tag, children: [], textContent: '',
    appendChild(child) { this.children.push(child); },
    append(...children) { this.children.push(...children); } };
}
lbrBrowserContext.document.createElement = node;
const visitRoot = node('root');
lbrBrowserContext.lbrRenderKVisits(visitRoot, { k1: { date_count: 1 } }, [
  { k_visit_reported: 'K1', anc_date: '2026-09-01',
    facility_name: 'Puskesmas A', source_system: 'EPUS' }
], false);
assert(JSON.stringify(visitRoot).includes('Puskesmas A'));
assert(JSON.stringify(visitRoot).includes('K6'));
const sigiziVisitRoot = node('root');
lbrBrowserContext.lbrRenderKVisits(sigiziVisitRoot, null, [{ ...sigizi,
  anc_date: '2026-09-14', k_visit_reported: 'K1' }], false);
assert(JSON.stringify(sigiziVisitRoot).includes('Puskesmas pelapor: Banyumulek'));
assert(!JSON.stringify(sigiziVisitRoot).includes('M BISRI'));
const resultRoot = node('root');
lbrBrowserContext.lbrRender12tDocumentation(resultRoot,
  { t05_tfu_recorded: true }, [{ anc_date: '2026-09-01',
    source_system: 'SIGIZI', facility_name: 'Puskesmas A',
    clinical12t: { tfu_category: 'SESUAI' } }]);
assert(JSON.stringify(resultRoot).includes('Kategori TFU sumber: SESUAI'));
assert(JSON.stringify(resultRoot).includes('Puskesmas A'));
const sigiziResultRoot = node('root');
lbrBrowserContext.lbrRender12tDocumentation(sigiziResultRoot, {}, [{ ...sigizi,
  anc_date: '2026-09-14', hb_g_dl: 10.5 }]);
assert(JSON.stringify(sigiziResultRoot).includes('Puskesmas pelapor: Banyumulek'));
assert(!JSON.stringify(sigiziResultRoot).includes('M BISRI'));
function filterNode(tag) {
  return { tag, children: [], value: '', events: {}, attributes: {}, style: {},
    classList: { toggle() {} },
    appendChild(child) { this.children.push(child); },
    append(...children) { this.children.push(...children); },
    replaceChildren() { this.children = []; },
    addEventListener(name, callback) { this.events[name] = callback; },
    setAttribute(name, value) { this.attributes[name] = value; } };
}
const factorElements = {
  lbrFactor: filterNode('select'), lbrFactors: filterNode('div'),
  lbrPuskesmas: filterNode('select')
};
lbrBrowserContext.document.getElementById = (id) => factorElements[id];
lbrBrowserContext.document.createElement = filterNode;
lbrBrowserContext.formatNumber = (value) => String(value);
vm.runInContext("LbrState.access = { canViewBnba: true, canViewCounty: false }; LbrState.view = 'facility'", lbrBrowserContext);
let factorChanges = 0;
let openedQueue = null;
lbrBrowserContext.lbrFiltersChanged = () => { factorChanges += 1; };
lbrBrowserContext.lbrOpenQueue = (queue) => { openedQueue = queue; };
lbrBrowserContext.lbrSetFactorOptions([
  { factor_code: 'AGE_GT35', episodes: 44, unique_mothers: 39, episodes_without_valid_nik: 2 },
  { factor_code: 'KEK', episodes: 35, unique_mothers: 31, episodes_without_valid_nik: 1 }
]);
assert.equal(factorElements.lbrFactor.children.length, 3);
lbrBrowserContext.lbrRenderFactors([
  { factor_code: 'AGE_GT35', episodes: 44, unique_mothers: 39, episodes_without_valid_nik: 2 },
  { factor_code: 'KEK', episodes: 35, unique_mothers: 31, episodes_without_valid_nik: 1 }
]);
assert.equal(factorElements.lbrFactors.children[0].children[1].children[2].textContent, '44');
assert.equal(factorElements.lbrFactors.children[0].children[2].children[2].textContent, '39');
assert.equal(factorElements.lbrFactors.children[0].children[1].children[1].children[0].style.width, '100%');
assert.equal(factorElements.lbrFactors.children[0].children[2].children[1].children[0].style.width,
  (100 * 39 / 44) + '%');
assert.match(factorElements.lbrFactors.children[0].children[3].textContent, /2 episode tanpa NIK/);
assert.match(factorElements.lbrFactors.children[0].attributes['aria-label'], /2 episode tanpa NIK/);
factorElements.lbrFactors.children[0].events.click();
assert.equal(factorElements.lbrFactor.value, 'AGE_GT35');
assert.equal(openedQueue, 'CANDIDATE');
assert.equal(factorChanges, 1);
lbrBrowserContext.lbrSetFactorOptions([{ factor_code: 'KEK', episodes: 35 }]);
assert.equal(factorElements.lbrFactor.children.length, 3);
assert.equal(factorElements.lbrFactor.value, 'AGE_GT35');
assert.match(factorElements.lbrFactor.children[2].textContent, /tidak ada dalam cakupan/);
for (const id of ['lbrStats', 'lbrAreaChart', 'lbrStatusChart', 'lbrBnbaCards',
  'lbrDetailDialog', 'lbrFreshness', 'lbrFactor', 'lbrFactors']) {
  assert(page.includes('id="' + id + '"'));
}
console.log('LBR_DASHBOARD_CONTRACT_OK scope=server role=bidan pagination=server');
