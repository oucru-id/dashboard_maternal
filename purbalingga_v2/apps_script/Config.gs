const MATNEO_CONFIG = Object.freeze({
  APP_TITLE: 'MATNEO Purbalingga — Dashboard Pemantauan Kehamilan Risiko Tinggi',
  APP_VERSION: '1.0.0',
  TIME_ZONE: 'Asia/Jakarta',
  DEFAULT_PROJECT_ID: 'stellar-orb-451904-d9',
  DEFAULT_DATASET_ID: 'maternal_high_risk',
  DEFAULT_CLINICAL_DATASET_ID: 'maternal_12t',
  BASE_VIEW: 'v_high_risk_dashboard_episode_v1',
  BNBA_VIEW: 'v_hr_dashboard_bnba_v1',
  SNAPSHOT_TABLE: 't_high_risk_daily_snapshot',
  REVIEW_TABLE: 't_high_risk_review',
  REVIEW_AUDIT_TABLE: 't_high_risk_review_audit',
  ACCESS_AUDIT_TABLE: 't_dashboard_access_audit',
  USERS_TABLE: 'app_users',
  ANC_TABLE: 't_visit_clinical',
  DEFAULT_PAGE_SIZE: 25,
  MAX_PAGE_SIZE: 100,
  QUERY_TIMEOUT_MS: 45000,
  MAXIMUM_BYTES_BILLED: '10737418240',
  CACHE_SECONDS: 300
});

const MATNEO_ROLES = Object.freeze({
  ADMIN: 'ADMIN',
  DINKES: 'DINKES',
  PUSKESMAS: 'PUSKESMAS',
  REVIEWER: 'REVIEWER'
});

const REVIEW_STATUSES = Object.freeze([
  'PENDING', 'IN_REVIEW', 'VERIFIED', 'NEEDS_SOURCE_CORRECTION', 'RESOLVED'
]);

const MONITORING_GROUPS = Object.freeze([
  '01_POTENTIAL_ONGOING',
  '02_RECENTLY_PAST_HPL',
  '03_LONG_OVERDUE_OUTCOME_MISSING',
  '04_HISTORICAL_OUTCOME',
  '05_DATING_DATA_INCOMPLETE'
]);

const INTEGRATED_STATUSES = Object.freeze([
  'LATEST_SCREENING_RISK_EVIDENCE',
  'HISTORICAL_OR_UNRESOLVED_SCREENING_RISK',
  'RECORDED_SPECIFIC_DIAGNOSIS_ONLY',
  'DIAGNOSIS_REVIEW_NO_SPECIFIC_EVIDENCE',
  'NOT_ASSESSABLE',
  'INSUFFICIENT_ANC_EVIDENCE',
  'NO_HIGH_RISK_DETECTED_IN_AVAILABLE_EVIDENCE'
]);

const RISK_FACTORS = Object.freeze([
  'ANEMIA', 'HYPERTENSION', 'KEK', 'KEK_ANC', 'SHORT_STATURE',
  'AGE_LT20', 'AGE_GT35', 'HIV_REACTIVE',
  'HEPATITIS_REPORTED_POSITIVE', 'SYPHILIS_POSITIVE'
]);

function getRuntimeConfig_() {
  const props = PropertiesService.getScriptProperties();
  return {
    projectId: props.getProperty('MATNEO_PROJECT_ID') || MATNEO_CONFIG.DEFAULT_PROJECT_ID,
    datasetId: props.getProperty('MATNEO_DATASET_ID') || MATNEO_CONFIG.DEFAULT_DATASET_ID,
    clinicalDatasetId: props.getProperty('MATNEO_CLINICAL_DATASET_ID') || MATNEO_CONFIG.DEFAULT_CLINICAL_DATASET_ID,
    bqLocation: props.getProperty('MATNEO_BQ_LOCATION') || '',
    allowedDomains: String(props.getProperty('MATNEO_ALLOWED_DOMAINS') || '')
      .split(',').map(function(value) { return value.trim().toLowerCase().replace(/^@/, ''); }).filter(Boolean)
  };
}

function tablePath_(datasetId, tableId) {
  const cfg = getRuntimeConfig_();
  return '`' + cfg.projectId + '.' + datasetId + '.' + tableId + '`';
}

function appTable_(tableId) {
  return tablePath_(getRuntimeConfig_().datasetId, tableId);
}

function clinicalTable_(tableId) {
  return tablePath_(getRuntimeConfig_().clinicalDatasetId, tableId);
}

