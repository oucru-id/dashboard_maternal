/** Read-only BigQuery policy for MATNEO 2.0 clinical endpoints. */

const MATNEO_FORBIDDEN_SQL_ = /\b(INSERT|UPDATE|DELETE|MERGE|CREATE|ALTER|DROP|TRUNCATE|CALL|EXPORT|LOAD|GRANT|REVOKE)\b/i;

function matneoAllowedTableIds_(options) {
  const settings = options || {};
  const ids = Object.keys(MATNEO_V2_CONFIG.TABLES).map(function(key) {
    return [
      MATNEO_V2_CONFIG.PROJECT_ID,
      MATNEO_V2_CONFIG.DATASET_ID,
      MATNEO_V2_CONFIG.TABLES[key]
    ].join('.').toLowerCase();
  });
  Object.keys(MATNEO_V2_CONFIG.REFERENCE_TABLES || {}).forEach(function(key) {
    const reference = MATNEO_V2_CONFIG.REFERENCE_TABLES[key];
    ids.push([
      MATNEO_V2_CONFIG.PROJECT_ID,
      reference.datasetId,
      reference.tableId
    ].join('.').toLowerCase());
  });
  if (settings.allowSecurity === true) {
    ids.push([
      MATNEO_V2_CONFIG.PROJECT_ID,
      MATNEO_V2_CONFIG.SECURITY.DATASET_ID,
      MATNEO_V2_CONFIG.SECURITY.USERS_TABLE
    ].join('.').toLowerCase());
    ids.push([
      MATNEO_V2_CONFIG.PROJECT_ID,
      MATNEO_V2_CONFIG.SECURITY.DATASET_ID,
      MATNEO_V2_CONFIG.SECURITY.USER_SCOPES_TABLE
    ].join('.').toLowerCase());
  }
  // Explicit opt-in only for the separately authorized development endpoint.
  // No candidate materialized clinical table or archive enters the allowlist.
  if (settings.allowRestiProgressPreview === true) {
    ids.push([MATNEO_V2_CONFIG.PROJECT_ID, MATNEO_V2_CONFIG.DATASET_ID,
      'v_anc_resti_progress_dashboard_candidate_g22'].join('.').toLowerCase());
  }
  if (settings.allowInformationSchema === true) {
    ids.push([
      MATNEO_V2_CONFIG.PROJECT_ID,
      MATNEO_V2_CONFIG.DATASET_ID,
      'information_schema.columns'
    ].join('.').toLowerCase());
    ids.push([
      MATNEO_V2_CONFIG.PROJECT_ID,
      MATNEO_V2_CONFIG.DATASET_ID,
      'information_schema.column_field_paths'
    ].join('.').toLowerCase());
  }
  return ids;
}

function matneoSqlReferences_(sql) {
  const references = [];
  const regex = /`([^`]+)`/g;
  let match;
  while ((match = regex.exec(String(sql || ''))) !== null) {
    references.push(String(match[1]).toLowerCase());
  }
  return references;
}

function matneoUnquotedQualifiedReferences_(sql) {
  const scrubbed = String(sql || '').replace(/`[^`]+`/g, '');
  const references = [];
  const regex = /\b(?:FROM|JOIN)\s+([A-Za-z_][A-Za-z0-9_-]*(?:\.[A-Za-z_][A-Za-z0-9_-]*){1,2})\b/gi;
  let match;
  while ((match = regex.exec(scrubbed)) !== null) {
    references.push(String(match[1]).toLowerCase());
  }
  return references;
}

function assertMatneoReadOnlySql_(sql, options) {
  const text = String(sql || '').trim();
  if (!text || !/^(WITH|SELECT)\b/i.test(text)) {
    throw new Error('MATNEO query harus berupa SELECT atau WITH read-only.');
  }
  if (MATNEO_FORBIDDEN_SQL_.test(text)) {
    throw new Error('MATNEO clinical query tidak boleh mengubah BigQuery.');
  }
  const allowed = matneoAllowedTableIds_(options);
  matneoSqlReferences_(text).concat(matneoUnquotedQualifiedReferences_(text)).forEach(function(reference) {
    if (allowed.indexOf(reference) === -1) {
      throw new Error('Referensi BigQuery tidak diizinkan untuk MATNEO: ' + reference);
    }
  });
  return text;
}

function queryMatneoObjects_(sql, params, options) {
  const settings = options || {};
  const text = assertMatneoReadOnlySql_(sql, settings);
  return queryObjects_(text, params || [], {
    timeoutMs: settings.timeoutMs || MATNEO_V2_CONFIG.QUERY_TIMEOUT_MS,
    maxRows: settings.maxRows == null ? MATNEO_V2_CONFIG.MAX_RESULT_ROWS : settings.maxRows,
    maximumBytesBilled: settings.maximumBytesBilled || MATNEO_V2_CONFIG.MAXIMUM_BYTES_BILLED,
    useQueryCache: settings.useQueryCache !== false
  });
}

function matneoPageRequest_(page, pageSize) {
  const requestedPage = Number(page == null || page === '' ? 1 : page);
  const requestedSize = Number(pageSize == null || pageSize === ''
    ? MATNEO_V2_CONFIG.DEFAULT_PAGE_SIZE
    : pageSize);
  if (!Number.isFinite(requestedPage) || !Number.isFinite(requestedSize)) {
    throw matneoClientError_('Parameter halaman tidak valid.', 'INVALID_PAGINATION');
  }
  const normalizedPage = Math.max(1, Math.min(requestedPage, MATNEO_V2_CONFIG.MAX_PAGE_NUMBER));
  const normalizedSize = Math.max(1, Math.min(
    requestedSize,
    MATNEO_V2_CONFIG.MAX_PAGE_SIZE
  ));
  return {
    page: Math.floor(normalizedPage),
    pageSize: Math.floor(normalizedSize),
    offset: (Math.floor(normalizedPage) - 1) * Math.floor(normalizedSize)
  };
}

