/** Konfigurasi dasar Dashboard Maternal. */
const CONFIG = Object.freeze({
  APP_TITLE: 'Dashboard Maternal',
  APP_SUBTITLE: 'Riwayat klinis maternal',
  APP_VERSION: '2026.10.05-overdue-detail-resilience',
  PROJECT_ID: 'spheres-lombok-barat',
  DATASET_ID: 'continuum_of_care_matneo',
  TABLE_USERS: 'app_users',
  READ_MODELS: Object.freeze({
    PATIENT: 't_matneo_patient_search_v1',
    PREGNANCY: 't_matneo_pregnancy_clinical_summary_v1',
    TIMELINE: 't_matneo_clinical_timeline_v3',
    HIGH_RISK: 'v_pregnancy_high_risk_v3',
    HIGH_RISK_EVIDENCE: 'v_anc_high_risk_evidence_v2'
  }),
  PATIENT_SEARCH_NAME_LIMIT: 50,
  PATIENT_SEARCH_EXACT_LIMIT: 20,
  PATIENT_SEARCH_MIN_LENGTH: 2,
  PATIENT_SEARCH_MAX_LENGTH: 100,
  HIGH_RISK_PAGE_SIZE: 25,
  HIGH_RISK_MAX_PAGE_SIZE: 100,
  BQ_LOCATION: '',
  TIME_ZONE: 'Asia/Makassar',
  SESSION_TIMEOUT_SECONDS: 21600,
  PASSWORD_MIN_LENGTH: 10,
  MAX_LOGIN_ATTEMPTS: 5,
  LOGIN_LOCK_SECONDS: 900
});

const ROLES = Object.freeze({
  ADMIN: 'admin',
  USER: 'user',
  MATNEO_SCOPED: 'matneo_scoped'
});

/**
 * MATNEO 2.0 is introduced beside the legacy dashboard configuration so the
 * existing production application can remain unchanged until the new frontend
 * and deployment have passed live QA.
 */
const MATNEO_V2_CONFIG = Object.freeze({
  APP_TITLE: 'MATNEO 2.0 Maternal',
  APP_VERSION: '2026.11.02-lbr-operational-v1',
  PROJECT_ID: 'spheres-lombok-barat',
  DATASET_ID: 'matneo_matching',
  TABLES: Object.freeze({
    PREGNANCY_COHORT: 't_pregnancy_cohort_all_sources',
    ANC_ENCOUNTERS: 't_anc_encounter_all_sources',
    SIGIZI_ANC_FACILITY_DISPLAY: 'v_sigizi_anc_facility_display',
    ANC_HISTORY: 'v_anc_pregnancy_history',
    ANC_SUMMARY: 'v_anc_pregnancy_summary',
    ANC_APP_VIEW: 'v_anc_anchor_with_history',
    HIGH_RISK: 't_pregnancy_high_risk_bnba',
    HIGH_RISK_DASHBOARD: 'v_high_risk_maternal_bnba_dashboard',
    BIDAN_SUMMARY: 'v_high_risk_maternal_bidan_summary'
  }),
  REFERENCE_TABLES: Object.freeze({
    BIDAN_ROSTER: Object.freeze({ datasetId: 'raw_data', tableId: 'list_bidan_desa_dws_hp' })
  }),
  SECURITY: Object.freeze({
    DATASET_ID: 'matneo_app_security',
    USERS_TABLE: 'users',
    USER_SCOPES_TABLE: 'user_scopes',
    ALLOWED_DOMAINS_PROPERTY: 'MATNEO_ALLOWED_DOMAINS',
    PUSKESMAS_SCOPE_ENABLED: false,
    VERIFIED_SCOPE_VIEW: ''
  }),
  DATE_FILTER_BASIS: 'ANC_DATE',
  DEFAULT_PAGE_SIZE: 20,
  MAX_PAGE_SIZE: 50,
  MAX_PAGE_NUMBER: 1000,
  MAX_RESULT_ROWS: 5000,
  QUERY_TIMEOUT_MS: 30000,
  MAXIMUM_BYTES_BILLED: '5368709120',
  HIGH_RISK_FRESH_DAYS: 1,
  HIGH_RISK_WARN_DAYS: 3,
  BQ_LOCATION: '',
  TIME_ZONE: 'Asia/Makassar'
});

const MATNEO_V2_ROLES = Object.freeze({
  ADMIN: 'admin',
  KABUPATEN: 'kabupaten',
  PUSKESMAS: 'puskesmas',
  BIDAN: 'bidan',
  REVIEWER: 'reviewer'
});

function getUsersTablePath_() {
  return '`' + CONFIG.PROJECT_ID + '.' + CONFIG.DATASET_ID + '.' + CONFIG.TABLE_USERS + '`';
}

function getReadModelPath_(modelName) {
  const tableId = CONFIG.READ_MODELS[modelName];
  if (!tableId) throw new Error('Read model tidak dikenal: ' + modelName);
  return '`' + CONFIG.PROJECT_ID + '.' + CONFIG.DATASET_ID + '.' + tableId + '`';
}

function getScriptPropertyRequired_(name) {
  const value = PropertiesService.getScriptProperties().getProperty(name);
  if (!value || !String(value).trim()) {
    throw new Error('Script Property ' + name + ' belum diatur.');
  }
  return String(value).trim();
}

function getMatneoTablePath_(tableName) {
  const tableId = MATNEO_V2_CONFIG.TABLES[tableName];
  if (!tableId) throw new Error('MATNEO 2.0 table tidak dikenal: ' + tableName);
  return '`' + MATNEO_V2_CONFIG.PROJECT_ID + '.' + MATNEO_V2_CONFIG.DATASET_ID + '.' + tableId + '`';
}

function getMatneoReferenceTablePath_(tableName) {
  const reference = MATNEO_V2_CONFIG.REFERENCE_TABLES[tableName];
  if (!reference) throw new Error('MATNEO reference table tidak dikenal: ' + tableName);
  return '`' + MATNEO_V2_CONFIG.PROJECT_ID + '.' + reference.datasetId + '.' + reference.tableId + '`';
}

function getMatneoSecurityTablePath_(tableName) {
  const allowed = {
    USERS: MATNEO_V2_CONFIG.SECURITY.USERS_TABLE,
    USER_SCOPES: MATNEO_V2_CONFIG.SECURITY.USER_SCOPES_TABLE
  };
  const tableId = allowed[tableName];
  if (!tableId) throw new Error('MATNEO security table tidak dikenal: ' + tableName);
  return '`' + MATNEO_V2_CONFIG.PROJECT_ID + '.' + MATNEO_V2_CONFIG.SECURITY.DATASET_ID + '.' + tableId + '`';
}
