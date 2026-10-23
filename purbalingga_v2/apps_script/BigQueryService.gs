function bqScalarParam_(name, type, value) {
  return {
    name: name,
    parameterType: { type: type },
    parameterValue: { value: value === null || value === undefined ? null : String(value) }
  };
}

function bqArrayParam_(name, type, values) {
  return {
    name: name,
    parameterType: { type: 'ARRAY', arrayType: { type: type } },
    parameterValue: {
      arrayValues: (values || []).map(function(value) { return { value: String(value) }; })
    }
  };
}

function runBigQuery_(sql, parameters, options) {
  const cfg = getRuntimeConfig_();
  const settings = options || {};
  const timeoutMs = Math.max(1000, Math.min(Number(settings.timeoutMs || MATNEO_CONFIG.QUERY_TIMEOUT_MS), 120000));
  const request = {
    query: sql,
    useLegacySql: false,
    parameterMode: 'NAMED',
    queryParameters: parameters || [],
    timeoutMs: timeoutMs,
    maximumBytesBilled: String(settings.maximumBytesBilled || MATNEO_CONFIG.MAXIMUM_BYTES_BILLED),
    useQueryCache: settings.useQueryCache !== false
  };
  if (cfg.bqLocation) request.location = cfg.bqLocation;
  if (settings.maxResults) request.maxResults = Number(settings.maxResults);

  let result;
  try {
    result = BigQuery.Jobs.query(request, cfg.projectId);
    const job = result.jobReference || {};
    const deadline = Date.now() + timeoutMs;
    while (!result.jobComplete && job.jobId && Date.now() < deadline) {
      Utilities.sleep(500);
      const queryOptions = {};
      if (job.location || cfg.bqLocation) queryOptions.location = job.location || cfg.bqLocation;
      result = BigQuery.Jobs.getQueryResults(job.projectId || cfg.projectId, job.jobId, queryOptions);
    }
    if (!result.jobComplete) throw new Error('Waktu tunggu kueri terlampaui.');

    const rows = (result.rows || []).slice();
    let pageToken = result.pageToken;
    while (pageToken && (!settings.maxResults || rows.length < Number(settings.maxResults))) {
      const pageOptions = { pageToken: pageToken, maxResults: Math.min(1000, Number(settings.maxResults || 1000)) };
      if (job.location || cfg.bqLocation) pageOptions.location = job.location || cfg.bqLocation;
      const page = BigQuery.Jobs.getQueryResults(job.projectId || cfg.projectId, job.jobId, pageOptions);
      Array.prototype.push.apply(rows, page.rows || []);
      pageToken = page.pageToken;
    }
    result.rows = settings.maxResults ? rows.slice(0, Number(settings.maxResults)) : rows;
    return result;
  } catch (error) {
    console.error(JSON.stringify({ event: 'bigquery_error', message: String(error), requestId: settings.requestId || '' }));
    throw new Error('Kueri data tidak dapat diselesaikan. Silakan coba lagi atau hubungi administrator.');
  }
}

function queryRows_(sql, parameters, options) {
  return bigQueryRowsToObjects_(runBigQuery_(sql, parameters, options));
}

function bigQueryRowsToObjects_(result) {
  const fields = result && result.schema && result.schema.fields ? result.schema.fields : [];
  return (result.rows || []).map(function(row) {
    return bigQueryRecordToObject_(fields, row.f || []);
  });
}

function bigQueryRecordToObject_(fields, cells) {
  const object = {};
  fields.forEach(function(field, index) {
    object[field.name] = bigQueryValueToJs_(field, cells[index] ? cells[index].v : null);
  });
  return object;
}

function bigQueryValueToJs_(field, value) {
  if (value === null || value === undefined) return null;
  if (field.mode === 'REPEATED') {
    const itemField = Object.assign({}, field, { mode: 'NULLABLE' });
    return (value || []).map(function(item) {
      return bigQueryValueToJs_(itemField, item && Object.prototype.hasOwnProperty.call(item, 'v') ? item.v : item);
    });
  }
  if (field.type === 'RECORD' || field.type === 'STRUCT') {
    return bigQueryRecordToObject_(field.fields || [], value.f || []);
  }
  if (field.type === 'BOOL' || field.type === 'BOOLEAN') return value === true || value === 'true' || value === 'TRUE' || value === '1';
  if (['INTEGER', 'INT64', 'FLOAT', 'FLOAT64', 'NUMERIC', 'BIGNUMERIC'].indexOf(field.type) >= 0) {
    const number = Number(value);
    return isFinite(number) ? number : null;
  }
  return value;
}

function cachedQueryRows_(cacheKey, sql, parameters, options) {
  const cache = CacheService.getScriptCache();
  const key = 'matneo:' + digestHex_(cacheKey).slice(0, 48);
  const hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  const rows = queryRows_(sql, parameters, options);
  const serialized = JSON.stringify(rows);
  if (serialized.length < 95000) cache.put(key, serialized, MATNEO_CONFIG.CACHE_SECONDS);
  return rows;
}

function digestHex_(value) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(value))
    .map(function(byte) { return ('0' + ((byte + 256) % 256).toString(16)).slice(-2); }).join('');
}

