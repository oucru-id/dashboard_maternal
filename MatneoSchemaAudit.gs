/** Owner-only, read-only schema and baseline checks for the MATNEO 2.0 gate. */

const MATNEO_REQUIRED_COLUMNS_ = Object.freeze({
  t_pregnancy_cohort_all_sources: Object.freeze([
    'pregnancy_episode_id', 'nik', 'nama_ibu', 'tanggal_lahir_ibu', 'alamat',
    'desa', 'puskesmas', 'hpht', 'hpl', 'gravida', 'para', 'status_kehamilan',
    'tanggal_persalinan', 'tanggal_abortus', 'logic_version', 'updated_at'
  ]),
  t_anc_encounter_all_sources: Object.freeze([
    'source_encounter_key', 'pregnancy_episode_id', 'source_system', 'anc_date',
    'k_visit_reported', 'facility_name', 'facility_recorded_id',
    'pregnancy_linkage_status', 'possible_duplicate', 'encounter_overlap_status',
    'clinical_detail_json', 'source_evidence_json', 'logic_version', 'built_at'
  ]),
  v_anc_pregnancy_history: Object.freeze([
    'pregnancy_episode_id', 'anc_date', 'source_encounter_count', 'anc_encounters'
  ]),
  v_anc_pregnancy_summary: Object.freeze([
    'pregnancy_episode_id', 'recorded_anc_date_count', 'source_encounter_count',
    'reported_k1_k6', 'anc_12t_documentation'
  ]),
  v_anc_anchor_with_history: Object.freeze([
    'pregnancy_episode_id', 'nik', 'nama_ibu', 'desa', 'puskesmas_registry_raw',
    'puskesmas_group_candidate', 'puskesmas_mapping_status', 'hpht', 'hpl',
    'status_kehamilan', 'recorded_anc_dates', 'linked_anc_source_encounters',
    'reported_k1_k6', 'anc_12t_documentation', 'anc_history', 'has_linked_anc'
  ]),
  t_pregnancy_high_risk_bnba: Object.freeze([
    'pregnancy_episode_id', 'risk_summary_status', 'ever_risk_factors',
    'latest_supported_risk_factors', 'has_latest_evidence_conflict',
    'latest_conflicting_factor_codes', 'risk_evidence_coverage_status',
    'ever_critical_screening_signal', 'risk_evidence_sample', 'logic_version',
    'assessed_at'
  ])
});

function requireMatneoOwnerExecution_() {
  const activeEmail = normalizeEmail_(Session.getActiveUser().getEmail());
  const effectiveEmail = normalizeEmail_(Session.getEffectiveUser().getEmail());
  if (!activeEmail || !effectiveEmail || activeEmail !== effectiveEmail) {
    throw new Error('Audit schema hanya boleh dijalankan pemilik project dari editor Apps Script.');
  }
  return activeEmail;
}

function runMatneoSchemaAudit() {
  const actor = requireMatneoOwnerExecution_();
  const columnsPath = '`' + MATNEO_V2_CONFIG.PROJECT_ID + '.' +
    MATNEO_V2_CONFIG.DATASET_ID + '.INFORMATION_SCHEMA.COLUMNS`';
  const fieldPathsPath = '`' + MATNEO_V2_CONFIG.PROJECT_ID + '.' +
    MATNEO_V2_CONFIG.DATASET_ID + '.INFORMATION_SCHEMA.COLUMN_FIELD_PATHS`';
  const tableNames = Object.keys(MATNEO_REQUIRED_COLUMNS_);
  const quotedNames = tableNames.map(function(name) {
    return "'" + name.replace(/'/g, "''") + "'";
  }).join(', ');
  const columns = queryMatneoObjects_([
    'SELECT table_name, column_name, data_type, is_nullable, ordinal_position',
    'FROM ' + columnsPath,
    'WHERE table_name IN (' + quotedNames + ')',
    'ORDER BY table_name, ordinal_position'
  ].join('\n'), [], { allowInformationSchema: true, maxRows: 2000 });
  const nestedPaths = queryMatneoObjects_([
    'SELECT table_name, column_name, field_path, data_type',
    'FROM ' + fieldPathsPath,
    "WHERE table_name IN ('v_anc_pregnancy_history', 'v_anc_pregnancy_summary',",
    "  'v_anc_anchor_with_history', 't_pregnancy_high_risk_bnba')",
    'ORDER BY table_name, field_path'
  ].join('\n'), [], { allowInformationSchema: true, maxRows: 5000 });
  const byTable = {};
  columns.forEach(function(row) {
    if (!byTable[row.table_name]) byTable[row.table_name] = {};
    byTable[row.table_name][row.column_name] = row;
  });
  const missingTables = [];
  const missingColumns = [];
  tableNames.forEach(function(tableName) {
    if (!byTable[tableName]) {
      missingTables.push(tableName);
      return;
    }
    MATNEO_REQUIRED_COLUMNS_[tableName].forEach(function(columnName) {
      if (!byTable[tableName][columnName]) {
        missingColumns.push(tableName + '.' + columnName);
      }
    });
  });
  const report = {
    success: missingTables.length === 0 && missingColumns.length === 0,
    contractLevel: 'TOP_LEVEL_COLUMNS',
    topLevelContractPassed: missingTables.length === 0 && missingColumns.length === 0,
    nestedFieldReviewRequired: true,
    nestedFieldPathCount: nestedPaths.length,
    actor: actor,
    projectId: MATNEO_V2_CONFIG.PROJECT_ID,
    datasetId: MATNEO_V2_CONFIG.DATASET_ID,
    checkedAt: new Date().toISOString(),
    missingTables: missingTables,
    missingColumns: missingColumns,
    columns: columns,
    nestedFieldPaths: nestedPaths
  };
  console.info(JSON.stringify({
    component: 'matneo_schema_audit',
    success: report.success,
    contract_level: report.contractLevel,
    nested_field_review_required: report.nestedFieldReviewRequired,
    nested_field_path_count: report.nestedFieldPathCount,
    table_count: tableNames.length,
    missing_table_count: missingTables.length,
    missing_column_count: missingColumns.length
  }));
  return report;
}

function runMatneoNestedSchemaAudit() {
  requireMatneoOwnerExecution_();
  const targets = {
    v_anc_pregnancy_history: ['anc_encounters'],
    v_anc_pregnancy_summary: ['reported_k1_k6', 'anc_12t_documentation'],
    v_anc_anchor_with_history: ['reported_k1_k6', 'anc_12t_documentation', 'anc_history'],
    t_pregnancy_high_risk_bnba: [
      'ever_risk_factors', 'latest_supported_risk_factors',
      'latest_conflicting_factor_codes', 'risk_evidence_sample'
    ]
  };
  const columnsPath = '`' + MATNEO_V2_CONFIG.PROJECT_ID + '.' +
    MATNEO_V2_CONFIG.DATASET_ID + '.INFORMATION_SCHEMA.COLUMNS`';
  const fieldPathsPath = '`' + MATNEO_V2_CONFIG.PROJECT_ID + '.' +
    MATNEO_V2_CONFIG.DATASET_ID + '.INFORMATION_SCHEMA.COLUMN_FIELD_PATHS`';
  const predicates = Object.keys(targets).map(function(tableName) {
    const columns = targets[tableName].map(function(columnName) {
      return "'" + columnName.replace(/'/g, "''") + "'";
    }).join(', ');
    return "(table_name = '" + tableName.replace(/'/g, "''") +
      "' AND column_name IN (" + columns + '))';
  }).join('\n    OR ');
  const topLevelColumns = queryMatneoObjects_([
    'SELECT table_name, column_name, data_type, is_nullable, ordinal_position',
    'FROM ' + columnsPath,
    'WHERE ' + predicates,
    'ORDER BY table_name, ordinal_position'
  ].join('\n'), [], { allowInformationSchema: true, maxRows: 100 });
  const nestedPaths = queryMatneoObjects_([
    'SELECT table_name, column_name, field_path, data_type',
    'FROM ' + fieldPathsPath,
    'WHERE ' + predicates,
    'ORDER BY table_name, column_name, field_path'
  ].join('\n'), [], { allowInformationSchema: true, maxRows: 1000 });
  const reports = Object.keys(targets).map(function(tableName) {
    const report = {
      tableName: tableName,
      targetColumns: targets[tableName],
      topLevelColumns: topLevelColumns.filter(function(row) {
        return row.table_name === tableName;
      }),
      nestedFieldPaths: nestedPaths.filter(function(row) {
        return row.table_name === tableName;
      })
    };
    console.info(JSON.stringify({
      component: 'matneo_nested_schema_audit',
      table_name: report.tableName,
      target_columns: report.targetColumns,
      top_level_columns: report.topLevelColumns,
      nested_field_paths: report.nestedFieldPaths
    }));
    return report;
  });
  return {
    generatedAt: new Date().toISOString(),
    reviewRequired: true,
    reports: reports
  };
}

function runMatneoBaselineAudit() {
  requireMatneoOwnerExecution_();
  const rows = queryMatneoObjects_([
    'SELECT',
    '  (SELECT COUNT(*) FROM ' + getMatneoTablePath_('PREGNANCY_COHORT') + ') AS pregnancy_episodes,',
    '  (SELECT COUNT(DISTINCT pregnancy_episode_id) FROM ' + getMatneoTablePath_('PREGNANCY_COHORT') + ') AS distinct_pregnancy_episodes,',
    '  (SELECT COUNT(*) FROM ' + getMatneoTablePath_('ANC_ENCOUNTERS') + ') AS anc_source_encounters,',
    '  (SELECT COUNTIF(pregnancy_linkage_status = \'DIRECT_LINKED\' AND pregnancy_episode_id IS NOT NULL)',
    '   FROM ' + getMatneoTablePath_('ANC_ENCOUNTERS') + ') AS direct_linked_encounters,',
    '  (SELECT COUNT(*) FROM ' + getMatneoTablePath_('ANC_APP_VIEW') + ') AS anc_app_view_episodes,',
    '  (SELECT COUNT(DISTINCT pregnancy_episode_id) FROM ' + getMatneoTablePath_('ANC_APP_VIEW') + ') AS distinct_anc_app_view_episodes,',
    '  (SELECT COUNTIF(has_linked_anc) FROM ' + getMatneoTablePath_('ANC_APP_VIEW') + ') AS episodes_with_linked_anc,',
    '  (SELECT COUNTIF(NOT has_linked_anc) FROM ' + getMatneoTablePath_('ANC_APP_VIEW') + ') AS episodes_without_linked_anc,',
    '  (SELECT COUNT(*) FROM ' + getMatneoTablePath_('HIGH_RISK') + ') AS high_risk_rows,',
    '  (SELECT COUNT(DISTINCT pregnancy_episode_id) FROM ' + getMatneoTablePath_('HIGH_RISK') + ') AS distinct_high_risk_episodes,',
    '  (SELECT COUNTIF(ever_high_risk_evidence) FROM ' + getMatneoTablePath_('HIGH_RISK') + ') AS ever_high_risk_evidence,',
    '  (SELECT COUNTIF(latest_high_risk_evidence) FROM ' + getMatneoTablePath_('HIGH_RISK') + ') AS latest_high_risk_evidence,',
    '  (SELECT COUNTIF(has_latest_evidence_conflict) FROM ' + getMatneoTablePath_('HIGH_RISK') + ') AS latest_evidence_conflicts,',
    '  (SELECT COUNT(*) FROM ' + getMatneoTablePath_('PREGNANCY_COHORT') + ' p',
    '   LEFT JOIN ' + getMatneoTablePath_('ANC_APP_VIEW') + ' a USING (pregnancy_episode_id)',
    '   WHERE a.pregnancy_episode_id IS NULL) AS cohort_missing_anc_app_view,',
    '  (SELECT COUNT(*) FROM ' + getMatneoTablePath_('ANC_APP_VIEW') + ' a',
    '   LEFT JOIN ' + getMatneoTablePath_('PREGNANCY_COHORT') + ' p USING (pregnancy_episode_id)',
    '   WHERE p.pregnancy_episode_id IS NULL) AS anc_app_view_not_in_cohort,',
    '  (SELECT COUNT(*) FROM ' + getMatneoTablePath_('PREGNANCY_COHORT') + ' p',
    '   LEFT JOIN ' + getMatneoTablePath_('HIGH_RISK') + ' r USING (pregnancy_episode_id)',
    '   WHERE r.pregnancy_episode_id IS NULL) AS cohort_missing_high_risk,',
    '  (SELECT COUNT(*) FROM ' + getMatneoTablePath_('HIGH_RISK') + ' r',
    '   LEFT JOIN ' + getMatneoTablePath_('PREGNANCY_COHORT') + ' p USING (pregnancy_episode_id)',
    '   WHERE p.pregnancy_episode_id IS NULL) AS high_risk_not_in_cohort'
  ].join('\n'), [], { maxRows: 1, useQueryCache: false });
  const report = {
    generatedAt: new Date().toISOString(),
    baseline: rows.length ? rows[0] : {}
  };
  console.info(JSON.stringify({
    component: 'matneo_baseline_audit',
    generated_at: report.generatedAt,
    baseline: report.baseline
  }));
  return report;
}
