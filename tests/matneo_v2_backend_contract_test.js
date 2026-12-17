const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const sources = {
  config: read('Config.gs'),
  bigQuery: read('BigQueryService.gs'),
  policy: read('MatneoQueryPolicy.gs'),
  auth: read('MatneoAuthorizationService.gs'),
  helpers: read('MatneoServiceHelpers.gs'),
  schema: read('MatneoSchemaAudit.gs'),
  dashboard: read('MatneoDashboardService.gs'),
  pregnancy: read('MatneoPregnancyService.gs'),
  anc: read('MatneoAncService.gs'),
  risk: read('MatneoRiskService.gs'),
  quality: read('MatneoDataQualityService.gs')
};

Object.entries(sources).forEach(([name, source]) => {
  new vm.Script(source, { filename: `${name}.gs` });
});

const context = {
  console,
  Date,
  Object,
  Math,
  Number,
  String,
  RegExp,
  Error,
  JSON,
  PropertiesService: {
    getScriptProperties: () => ({
      getProperty: (name) => name === 'MATNEO_ALLOWED_DOMAINS' ? 'example.org' : null
    })
  },
  Session: {
    getActiveUser: () => ({ getEmail: () => 'reviewer@example.org' }),
    getEffectiveUser: () => ({ getEmail: () => 'owner@example.org' })
  },
  queryObjects_: () => [],
  toBQParam_: (name, type, value) => ({ name, type, value }),
  hashText_: (value) => `hash:${value}`,
  normalizeEmail_: (value) => String(value || '').trim().toLowerCase()
};
vm.createContext(context);
['config', 'policy', 'auth', 'helpers'].forEach((key) => {
  vm.runInContext(sources[key], context, { filename: `${key}.gs` });
});

const matneoConfig = vm.runInContext('MATNEO_V2_CONFIG', context);
assert.strictEqual(matneoConfig.DATASET_ID, 'matneo_matching');
assert.strictEqual(matneoConfig.TABLES.ANC_APP_VIEW, 'v_anc_anchor_with_history');
assert.strictEqual(matneoConfig.TABLES.HIGH_RISK, 't_pregnancy_high_risk_bnba');
assert.strictEqual(matneoConfig.SECURITY.PUSKESMAS_SCOPE_ENABLED, false);
assert.strictEqual(matneoConfig.DATE_FILTER_BASIS, 'ANC_DATE');

const approvedSelect = 'SELECT pregnancy_episode_id FROM `spheres-lombok-barat.matneo_matching.v_anc_anchor_with_history`';
assert.strictEqual(context.assertMatneoReadOnlySql_(approvedSelect), approvedSelect);
assert.throws(
  () => context.assertMatneoReadOnlySql_('DELETE FROM `spheres-lombok-barat.matneo_matching.t_anc_encounter_all_sources` WHERE TRUE'),
  /SELECT atau WITH read-only|tidak boleh mengubah/
);
assert.throws(
  () => context.assertMatneoReadOnlySql_('SELECT * FROM `other-project.other_dataset.patients`'),
  /tidak diizinkan/
);
assert.throws(
  () => context.assertMatneoReadOnlySql_('SELECT * FROM other_project.other_dataset.patients'),
  /tidak diizinkan/
);

assert.deepStrictEqual(
  JSON.parse(JSON.stringify(context.matneoPageRequest_(0, 500))),
  { page: 1, pageSize: 50, offset: 0 }
);
assert.throws(() => context.matneoPageRequest_('not-a-number', 20), /halaman tidak valid/);
assert.throws(() => context.normalizeMatneoDate_('2026-02-30', 'Tanggal'), /tidak valid/);
assert.strictEqual(context.getMatneoActiveEmail_(), 'reviewer@example.org');
assert(context.matneoRolePermissions_('reviewer').includes('VIEW_REVIEW_QUEUE'));
assert(!context.matneoRolePermissions_('puskesmas').includes('VIEW_REVIEW_QUEUE'));

assert(sources.auth.includes('VERIFIED_SCOPE_MODEL_REQUIRED'));
assert(sources.auth.includes('IDENTITY_UNVERIFIED'));
assert(sources.auth.includes('Session.getActiveUser().getEmail()'));
assert(!sources.auth.includes('loginWithPassword'));

const serviceSource = [
  sources.dashboard, sources.pregnancy, sources.anc, sources.risk, sources.quality
].join('\n');
[
  'getMatneoDashboardSummary',
  'searchMatneoPregnancyEpisodes',
  'getMatneoMotherEpisodes',
  'getMatneoPregnancyOverview',
  'getMatneoAncTimeline',
  'getMatneoAncEncounterDetail',
  'getMatneoHighRiskPregnancies',
  'getMatneoPregnancyRiskDetail',
  'getMatneoDataQualitySummary',
  'getMatneoUnlinkedAncQueue'
].forEach((name) => assert(serviceSource.includes(`function ${name}(`), `missing endpoint ${name}`));

assert(serviceSource.includes('pregnancy_episode_id'));
assert(!serviceSource.includes('pregnancy_key'));
assert(!serviceSource.includes('current_ga_days'));
assert(!serviceSource.includes('ACTIVE_PREGNANCY'));
assert(!serviceSource.includes('localStorage'));
assert(!serviceSource.includes('sessionStorage'));
assert(sources.dashboard.includes('reported_k1_k6.k1.date_count'));
assert(sources.dashboard.includes('anc_12t_documentation.t12_counseling_note_recorded'));
assert(sources.dashboard.includes('Label K1-K6 yang dilaporkan sumber'));
assert(sources.dashboard.includes('bukan penilaian kelengkapan atau mutu layanan'));
assert(sources.dashboard.includes('minimal satu ANC direct-linked'));
assert(!sources.dashboard.includes('pendingSchemaMetrics'));
assert(sources.anc.includes("pregnancy_linkage_status = 'DIRECT_LINKED'"));
assert(sources.anc.includes('TRUE AS raw_evidence_redacted'));
assert(!sources.anc.includes('recorded_anc_dates, linked_anc_source_encounters, anc_history'));
assert(sources.quality.includes('belum memiliki episode definitif'));

assert(sources.schema.includes('INFORMATION_SCHEMA.COLUMNS'));
assert(sources.schema.includes('INFORMATION_SCHEMA.COLUMN_FIELD_PATHS'));
assert(sources.schema.includes('runMatneoBaselineAudit'));
assert(sources.schema.includes('runMatneoNestedSchemaAudit'));
assert(sources.schema.includes('distinct_pregnancy_episodes'));
assert(sources.schema.includes('distinct_anc_app_view_episodes'));
assert(sources.schema.includes('distinct_high_risk_episodes'));
assert(sources.schema.includes('cohort_missing_anc_app_view'));
assert(sources.schema.includes('cohort_missing_high_risk'));
assert(sources.schema.includes("contractLevel: 'TOP_LEVEL_COLUMNS'"));
assert(sources.schema.includes('nestedFieldReviewRequired: true'));
assert(sources.schema.includes("component: 'matneo_baseline_audit'"));
assert(sources.schema.includes("component: 'matneo_nested_schema_audit'"));
assert(sources.bigQuery.includes('maximumBytesBilled'));
assert(sources.bigQuery.includes('maxRows'));

const capturedQueries = [];
context.queryObjects_ = (sql) => {
  capturedQueries.push(sql);
  if (sql.includes('matneo_app_security.users')) {
    return [{
      email: 'reviewer@example.org',
      display_name: 'Reviewer Test',
      role: 'admin',
      is_active: true,
      can_view_full_nik: false,
      can_view_clinical_detail: true,
      can_view_cross_region: true
    }];
  }
  if (sql.includes('matneo_app_security.user_scopes')) return [];
  return [];
};
['dashboard', 'pregnancy', 'anc', 'risk', 'quality'].forEach((key) => {
  vm.runInContext(sources[key], context, { filename: `${key}.gs` });
});

assert.strictEqual(context.getMatneoBootstrap().user.role, 'admin');
context.getMatneoDashboardFilters();
context.getMatneoDashboardSummary({ dateStart: '2026-01-01', dateEnd: '2026-10-20' });
context.searchMatneoPregnancyEpisodes({ searchType: 'NAME', query: 'Siti', page: 1, pageSize: 20 });
context.searchMatneoPregnancyEpisodes({ searchType: 'PUSKESMAS', query: 'Puskesmas Test', page: 1, pageSize: 20 });
context.searchMatneoPregnancyEpisodes({ searchType: 'DESA', query: 'Desa Test', page: 1, pageSize: 20 });
context.getMatneoMotherEpisodes('episode-test');
context.getMatneoPregnancyOverview('episode-test');
context.getMatneoAncTimeline('episode-test');
context.getMatneoAncEncounterDetail('episode-test', 'EPUS:encounter-test');
context.getMatneoHighRiskPregnancies({ page: 1, pageSize: 20 });
context.getMatneoPregnancyRiskDetail('episode-test');
context.getMatneoDataQualitySummary({ sourceSystem: 'EPUS' });
context.getMatneoUnlinkedAncQueue({ filters: { sourceSystem: 'EPUS' }, page: 1, pageSize: 20 });

assert(capturedQueries.some((sql) => sql.includes('TRUE AS raw_evidence_redacted')));
assert.throws(
  () => context.assertMatneoGeographicScope_({ role: 'puskesmas', canViewCrossRegion: false }),
  /filter baris/
);

context.Session.getActiveUser = () => ({ getEmail: () => '' });
assert.throws(() => context.getMatneoBootstrap(), /Identitas Google Workspace/);
context.Session.getActiveUser = () => ({ getEmail: () => 'reviewer@example.org' });

const authorizedUser = {
  email: 'reviewer@example.org', display_name: 'Reviewer Test', role: 'admin',
  is_active: true, can_view_full_nik: false, can_view_clinical_detail: true,
  can_view_cross_region: true
};
context.queryObjects_ = (sql) => {
  if (sql.includes('matneo_app_security.users')) return [authorizedUser, authorizedUser];
  if (sql.includes('matneo_app_security.user_scopes')) return [];
  return [];
};
assert.throws(() => context.getMatneoBootstrap(), /akun ganda/);

context.queryObjects_ = (sql) => {
  if (sql.includes('matneo_app_security.users')) return [authorizedUser];
  if (sql.includes('matneo_app_security.user_scopes')) return [];
  return [];
};
context.requireSession_ = (token) => {
  if (token !== 'valid-token') throw Error('Sesi tidak valid.');
  return { email: 'reviewer@example.org', role: 'admin' };
};
context.Session.getActiveUser = () => { throw Error('Google identity must not be read for LBR'); };
const sessionAccess = context.requireMatneoSessionActor_('valid-token', 'VIEW_DASHBOARD', {});
assert.strictEqual(sessionAccess.signedIn.email, 'reviewer@example.org');
assert.strictEqual(sessionAccess.actor.email, 'reviewer@example.org');
assert.throws(() => context.requireMatneoSessionActor_('bad-token', 'VIEW_DASHBOARD', {}), /Sesi tidak valid/);
context.requireSession_ = () => ({ email: 'reviewer@outside.org', role: 'admin' });
assert.throws(() => context.requireMatneoSessionActor_('valid-token', 'VIEW_DASHBOARD', {}), /Domain akun login/);

assert(capturedQueries.length >= 20);
capturedQueries.forEach((sql) => {
  assert(!sql.includes('continuum_of_care_matneo'));
  assert(!sql.includes('pregnancy_key'));
  assert(!/\b(INSERT|UPDATE|DELETE|MERGE|CREATE|ALTER|DROP|TRUNCATE)\b/i.test(sql));
});

console.log('MATNEO_V2_BACKEND_CONTRACT_OK read_only=true identity=workspace rbac=4_roles episode_key=pregnancy_episode_id');
