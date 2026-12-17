/** Lombok Barat operational dashboard. All patient queries are server scoped. */
const LBR_CANDIDATE_ = '01_KANDIDAT_AKTIF_SEBELUM_HPL';
const LBR_OVERDUE_ = Object.freeze([
  '02_LEWAT_HPL_1_14', '03_LEWAT_HPL_15_84', '04_LEWAT_HPL_GT84'
]);
const LBR_GROUPS_ = Object.freeze([
  LBR_CANDIDATE_, '02_LEWAT_HPL_1_14', '03_LEWAT_HPL_15_84',
  '04_LEWAT_HPL_GT84', '05_RIWAYAT_LUARAN_TERCATAT',
  '06_INDIKASI_SUDAH_MELAHIRKAN', '07_REVIEW_LUARAN'
]);
const LBR_QUEUES_ = Object.freeze([
  'CANDIDATE', 'HIGH_RISK', 'NO_ANC_28', 'HIGH_RISK_NO_ANC_28',
  'OVERDUE', 'CRITICAL_HISTORY', 'MAPPING_REVIEW', 'DATA_REVIEW', 'HISTORY'
]);

function lbrActor_(token) {
  const access = requireMatneoSessionActor_(token, MATNEO_PERMISSIONS_.VIEW_DASHBOARD, {
    allowLbrPuskesmas: true
  });
  const signedIn = access.signedIn;
  const actor = access.actor;
  if (normalizeEmail_(signedIn.email) !== actor.email) {
    throw matneoClientError_('Identitas sesi dan registry tidak cocok.', 'IDENTITY_MISMATCH');
  }
  if ((actor.role === MATNEO_V2_ROLES.PUSKESMAS || actor.role === MATNEO_V2_ROLES.BIDAN) &&
      signedIn.role !== ROLES.MATNEO_SCOPED) {
    throw matneoClientError_('Akun wilayah harus memakai login MATNEO 2.0 terbatas.', 'LEGACY_ACCESS_CONFLICT');
  }
  if (![MATNEO_V2_ROLES.ADMIN, MATNEO_V2_ROLES.KABUPATEN,
    MATNEO_V2_ROLES.PUSKESMAS, MATNEO_V2_ROLES.BIDAN].includes(actor.role)) {
    throw matneoClientError_('Peran tidak diizinkan untuk dashboard ini.', 'ROLE_DENIED');
  }
  return actor;
}

function lbrIsCounty_(actor) {
  return actor.role === MATNEO_V2_ROLES.ADMIN || actor.role === MATNEO_V2_ROLES.KABUPATEN;
}

function lbrFacilityScopes_(actor) {
  return actor.scopes.filter(function(scope) {
    return scope.scope_type === 'PUSKESMAS' && scope.is_verified === true &&
      String(scope.scope_id || '').trim();
  }).map(function(scope) { return String(scope.scope_id).trim(); });
}

function lbrBidanScopes_(actor) {
  return actor.scopes.filter(function(scope) {
    return scope.scope_type === 'BIDAN_DESA' && scope.is_verified === true;
  }).map(function(scope) {
    let id;
    try { id = JSON.parse(String(scope.scope_id || '')); } catch (error) { id = null; }
    if (!id || !id.puskesmas || !id.desa || !id.nama_bidan ||
        ![id.puskesmas, id.desa, id.nama_bidan].every(function(value) {
          return typeof value === 'string' && value.trim() && value.length <= 200;
        })) {
      throw matneoClientError_('Scope bidan desa tidak valid.', 'INVALID_BIDAN_SCOPE');
    }
    return {
      puskesmas: id.puskesmas.trim(),
      desa: id.desa.trim(),
      namaBidan: id.nama_bidan.trim()
    };
  });
}

function lbrNormalizedPuskesmasSql_(expression) {
  return "REGEXP_REPLACE(REGEXP_REPLACE(UPPER(TRIM(COALESCE(" + expression +
    ", ''))), r'^PUSKESMAS\\s+', ''), r'[^A-Z0-9]+', '')";
}

function lbrNormalizedDesaSql_(expression) {
  return "REGEXP_REPLACE(REGEXP_REPLACE(UPPER(TRIM(COALESCE(" + expression +
    ", ''))), r'^(DESA|KELURAHAN|KEL)\\s+', ''), r'[^A-Z0-9]+', '')";
}

function lbrNormalizedAreaKey_(value) {
  return String(value || '').trim().toUpperCase()
    .replace(/^PUSKESMAS\s+/, '').replace(/[^A-Z0-9]+/g, '');
}

function lbrMatchedMultipleBidanSql_(alias) {
  return '(' + alias + ".mapping_qa_status = '04_MULTIPLE_BIDAN' AND " +
    alias + ".puskesmas_mapping_status = 'MATCHED_PUSKESMAS_NAME')";
}

function lbrMultipleBidanFacilitySql_(alias, parameterName) {
  return '(' + lbrMatchedMultipleBidanSql_(alias) + ' AND ' +
    lbrNormalizedPuskesmasSql_(alias + '.puskesmas_group_candidate') + ' = @' + parameterName + ')';
}

function lbrOperationalDesaSql_(alias) {
  return 'COALESCE(' + alias + '.desa_penanggung_jawab, CASE WHEN ' +
    lbrMatchedMultipleBidanSql_(alias) + ' THEN ' + alias + '.desa END)';
}

function lbrOperationalPuskesmasSql_(alias) {
  return 'COALESCE(' + alias + '.puskesmas_penanggung_jawab, CASE WHEN ' +
    lbrMatchedMultipleBidanSql_(alias) + ' THEN ' +
    alias + '.puskesmas_group_candidate END)';
}

function lbrRosterResponsibilityCteSql_() {
  const roster = getMatneoReferenceTablePath_('BIDAN_ROSTER');
  return 'roster_responsibility AS (SELECT ' +
    lbrNormalizedPuskesmasSql_('puskesmas') + ' AS puskesmas_key, ' +
    lbrNormalizedDesaSql_('desa') + ' AS desa_key, ' +
    'ARRAY_AGG(DISTINCT TRIM(nama_bidan) IGNORE NULLS ORDER BY TRIM(nama_bidan)) AS bidan_names ' +
    'FROM ' + roster + " WHERE NULLIF(TRIM(puskesmas), '') IS NOT NULL " +
    "AND NULLIF(TRIM(desa), '') IS NOT NULL GROUP BY puskesmas_key, desa_key)";
}

function lbrOperationalBidanNamesSql_(alias, rosterAlias) {
  return 'CASE WHEN ' + alias + '.nama_bidan_penanggung_jawab IS NOT NULL THEN [' +
    alias + '.nama_bidan_penanggung_jawab] WHEN ' + lbrMatchedMultipleBidanSql_(alias) +
    ' THEN IFNULL(' + rosterAlias +
    '.bidan_names, CAST([] AS ARRAY<STRING>)) ELSE CAST([] AS ARRAY<STRING>) END';
}

function lbrNormalizeFilters_(raw) {
  const input = raw || {};
  const monitoringGroup = normalizeMatneoText_(input.monitoringGroup, 'Status pemantauan', 80);
  const queue = normalizeMatneoText_(input.queue, 'Daftar prioritas', 40);
  const risk = normalizeMatneoText_(input.risk, 'Status risiko', 30);
  const factor = normalizeMatneoText_(input.factor, 'Faktor risiko', 80);
  const scopeBasis = normalizeMatneoText_(input.scopeBasis, 'Dasar wilayah', 30);
  if (scopeBasis && ['candidate', 'responsibility'].indexOf(scopeBasis) === -1) {
    throw matneoClientError_('Dasar wilayah tidak valid.', 'INVALID_SCOPE_BASIS');
  }
  if (monitoringGroup && LBR_GROUPS_.indexOf(monitoringGroup) === -1) {
    throw matneoClientError_('Status pemantauan tidak valid.', 'INVALID_MONITORING_GROUP');
  }
  if (queue && LBR_QUEUES_.indexOf(queue) === -1) {
    throw matneoClientError_('Daftar prioritas tidak valid.', 'INVALID_QUEUE');
  }
  if (risk && ['LATEST_HIGH_RISK', 'CRITICAL_HISTORY'].indexOf(risk) === -1) {
    throw matneoClientError_('Status risiko tidak valid.', 'INVALID_RISK_FILTER');
  }
  if (factor && !/^[A-Z][A-Z0-9_]*$/.test(factor)) {
    throw matneoClientError_('Faktor risiko tidak valid.', 'INVALID_FACTOR_FILTER');
  }
  return {
    puskesmas: normalizeMatneoText_(input.puskesmas, 'Puskesmas', 200),
    scopeBasis: scopeBasis || 'candidate',
    desa: normalizeMatneoText_(input.desa, 'Desa', 200),
    monitoringGroup: monitoringGroup,
    queue: queue,
    risk: risk,
    factor: factor
  };
}

function lbrScopeWhere_(actor, filters, params) {
  const where = [];
  if (lbrIsCounty_(actor)) {
    if (filters.scopeBasis === 'responsibility' && !filters.puskesmas) {
      throw matneoClientError_('Pilih satu Puskesmas untuk tampilan operasional.', 'FACILITY_REQUIRED');
    }
    if (filters.puskesmas) {
      if (filters.scopeBasis === 'responsibility') {
        where.push('(d.puskesmas_penanggung_jawab = @lbr_puskesmas OR ' +
          lbrMultipleBidanFacilitySql_('d', 'lbr_puskesmas_key') + ')');
        params.push(toBQParam_('lbr_puskesmas', 'STRING', filters.puskesmas));
        params.push(toBQParam_('lbr_puskesmas_key', 'STRING', lbrNormalizedAreaKey_(filters.puskesmas)));
      } else {
        where.push("COALESCE(d.puskesmas_group_candidate, 'BELUM TERPETAKAN') = @lbr_puskesmas");
        params.push(toBQParam_('lbr_puskesmas', 'STRING', filters.puskesmas));
      }
    }
  } else if (actor.role === MATNEO_V2_ROLES.PUSKESMAS) {
    const facilities = lbrFacilityScopes_(actor);
    if (!facilities.length) {
      throw matneoClientError_('Scope Puskesmas terverifikasi tidak tersedia.', 'VERIFIED_SCOPE_REQUIRED');
    }
    if (filters.puskesmas && facilities.indexOf(filters.puskesmas) === -1) {
      throw matneoClientError_('Puskesmas di luar izin akun.', 'SCOPE_DENIED');
    }
    where.push('(' + facilities.map(function(facility, index) {
      const key = 'lbr_facility_' + index;
      const keyNormalized = key + '_key';
      params.push(toBQParam_(key, 'STRING', facility));
      params.push(toBQParam_(keyNormalized, 'STRING', lbrNormalizedAreaKey_(facility)));
      return '(d.puskesmas_penanggung_jawab = @' + key + ' OR ' +
        lbrMultipleBidanFacilitySql_('d', keyNormalized) + ')';
    }).join(' OR ') + ')');
    if (filters.puskesmas) {
      where.push('(d.puskesmas_penanggung_jawab = @lbr_selected_facility OR ' +
        lbrMultipleBidanFacilitySql_('d', 'lbr_selected_facility_key') + ')');
      params.push(toBQParam_('lbr_selected_facility', 'STRING', filters.puskesmas));
      params.push(toBQParam_('lbr_selected_facility_key', 'STRING', lbrNormalizedAreaKey_(filters.puskesmas)));
    }
  } else if (actor.role === MATNEO_V2_ROLES.BIDAN) {
    const assignments = lbrBidanScopes_(actor);
    if (!assignments.length) {
      throw matneoClientError_('Scope bidan desa terverifikasi tidak tersedia.', 'VERIFIED_SCOPE_REQUIRED');
    }
    where.push('d.bidan_assignment_valid_flag IS TRUE');
    where.push('(' + assignments.map(function(assignment, index) {
      const prefix = 'lbr_bidan_' + index + '_';
      params.push(toBQParam_(prefix + 'p', 'STRING', assignment.puskesmas));
      params.push(toBQParam_(prefix + 'd', 'STRING', assignment.desa));
      params.push(toBQParam_(prefix + 'b', 'STRING', assignment.namaBidan));
      return '(d.puskesmas_penanggung_jawab = @' + prefix + 'p AND ' +
        'd.desa_penanggung_jawab = @' + prefix + 'd AND ' +
        'd.nama_bidan_penanggung_jawab = @' + prefix + 'b)';
    }).join(' OR ') + ')');
    if (filters.puskesmas && !assignments.some(function(item) {
      return item.puskesmas === filters.puskesmas;
    })) throw matneoClientError_('Puskesmas di luar izin akun.', 'SCOPE_DENIED');
    if (filters.puskesmas) {
      where.push('d.puskesmas_penanggung_jawab = @lbr_selected_facility');
      params.push(toBQParam_('lbr_selected_facility', 'STRING', filters.puskesmas));
    }
  } else {
    throw matneoClientError_('Peran tidak diizinkan untuk dashboard ini.', 'ROLE_DENIED');
  }
  if (filters.desa) {
    if (actor.role === MATNEO_V2_ROLES.BIDAN && !lbrBidanScopes_(actor).some(function(item) {
      return item.desa === filters.desa && (!filters.puskesmas || item.puskesmas === filters.puskesmas);
    })) throw matneoClientError_('Desa di luar izin akun.', 'SCOPE_DENIED');
    where.push(lbrOperationalDesaSql_('d') + ' = @lbr_desa');
    params.push(toBQParam_('lbr_desa', 'STRING', filters.desa));
  }
  if (filters.monitoringGroup) {
    where.push('d.monitoring_group = @lbr_monitoring_group');
    params.push(toBQParam_('lbr_monitoring_group', 'STRING', filters.monitoringGroup));
  }
  if (filters.risk === 'LATEST_HIGH_RISK') where.push('d.latest_high_risk_evidence IS TRUE');
  if (filters.risk === 'CRITICAL_HISTORY') where.push('d.ever_critical_screening_signal IS TRUE');
  if (filters.factor) {
    where.push('@lbr_factor IN UNNEST(IFNULL(d.latest_supported_risk_factors, CAST([] AS ARRAY<STRING>)))');
    params.push(toBQParam_('lbr_factor', 'STRING', filters.factor));
  }
  const candidate = "d.monitoring_group = '" + LBR_CANDIDATE_ + "'";
  const noAnc = '(d.last_anc_date IS NULL OR d.last_anc_date < DATE_SUB(d.risk_snapshot_date, INTERVAL 28 DAY))';
  const overdue = "d.monitoring_group IN ('" + LBR_OVERDUE_.join("','") + "')";
  const queues = {
    CANDIDATE: candidate,
    HIGH_RISK: candidate + ' AND d.latest_high_risk_evidence IS TRUE',
    NO_ANC_28: candidate + ' AND ' + noAnc,
    HIGH_RISK_NO_ANC_28: candidate + ' AND d.latest_high_risk_evidence IS TRUE AND ' + noAnc,
    OVERDUE: overdue,
    CRITICAL_HISTORY: 'd.ever_critical_screening_signal IS TRUE',
    MAPPING_REVIEW: 'd.bidan_assignment_valid_flag IS NOT TRUE',
    DATA_REVIEW: 'd.has_latest_evidence_conflict IS TRUE',
    HISTORY: "d.monitoring_group = '05_RIWAYAT_LUARAN_TERCATAT'"
  };
  if (filters.queue) where.push('(' + queues[filters.queue] + ')');
  return where.length ? where.join(' AND ') : 'TRUE';
}

function lbrScopedSql_(actor, filters, params) {
  return 'WITH ' + lbrRosterResponsibilityCteSql_() + ', scoped AS (SELECT d.*, ' +
    lbrOperationalPuskesmasSql_('d') +
    ' AS operational_puskesmas, ' + lbrOperationalDesaSql_('d') +
    ' AS operational_desa, ' + lbrOperationalBidanNamesSql_('d', 'rr') +
    ' AS operational_bidan_names FROM ' + getMatneoTablePath_('HIGH_RISK_DASHBOARD') +
    ' d LEFT JOIN roster_responsibility rr ON ' +
    lbrNormalizedPuskesmasSql_('d.puskesmas_group_candidate') + ' = rr.puskesmas_key AND ' +
    lbrNormalizedDesaSql_('d.desa') + ' = rr.desa_key WHERE ' +
    lbrScopeWhere_(actor, filters, params) + ')';
}

function lbrSummarySql_() {
  const c = "monitoring_group = '" + LBR_CANDIDATE_ + "'";
  const overdue = "monitoring_group IN ('" + LBR_OVERDUE_.join("','") + "')";
  const noAnc = '(last_anc_date IS NULL OR last_anc_date < DATE_SUB(risk_snapshot_date, INTERVAL 28 DAY))';
  return [
    'SELECT COUNT(*) AS total_episode_riwayat,',
    'COUNTIF(' + c + ') AS kandidat_kehamilan,',
    'COUNTIF(' + c + ' AND latest_high_risk_evidence IS TRUE) AS kandidat_risiko_tinggi,',
    'COUNTIF(' + overdue + ') AS lewat_hpl_belum_ada_luaran,',
    'COUNTIF(' + c + ' AND ' + noAnc + ') AS anc_belum_tercatat_28hari,',
    'COUNTIF(' + c + ' AND latest_high_risk_evidence IS TRUE AND ' + noAnc + ') AS risiko_tinggi_tanpa_anc_28hari,',
    "COUNTIF(monitoring_group = '02_LEWAT_HPL_1_14') AS lewat_hpl_1_14,",
    "COUNTIF(monitoring_group = '03_LEWAT_HPL_15_84') AS lewat_hpl_15_84,",
    "COUNTIF(monitoring_group = '04_LEWAT_HPL_GT84') AS lewat_hpl_gt84,",
    "COUNTIF(monitoring_group = '05_RIWAYAT_LUARAN_TERCATAT') AS riwayat_luaran,",
    "COUNTIF(monitoring_group = '06_INDIKASI_SUDAH_MELAHIRKAN') AS indikasi_sudah_melahirkan,",
    "COUNTIF(monitoring_group = '07_REVIEW_LUARAN') AS perlu_telaah_luaran,",
    'COUNTIF(ever_critical_screening_signal IS TRUE) AS riwayat_sinyal_kritis,',
    'COUNTIF(bidan_assignment_valid_flag IS TRUE) AS atribusi_valid,',
    'COUNTIF(bidan_assignment_valid_flag IS NOT TRUE) AS perlu_verifikasi_bidan,',
    'COUNTIF(has_latest_evidence_conflict IS TRUE) AS bukti_perlu_telaah,',
    'MAX(risk_snapshot_date) AS snapshot_date,',
    "FORMAT_TIMESTAMP('%Y-%m-%dT%H:%M:%S%Ez', MAX(assessed_at), 'Asia/Makassar') AS assessed_at_wita",
    'FROM scoped'
  ].join('\n');
}

function lbrFreshness_(snapshotDate) {
  if (!snapshotDate) return { status: 'BELUM_TERSEDIA', daysOld: null };
  const today = Utilities.formatDate(new Date(), MATNEO_V2_CONFIG.TIME_ZONE, 'yyyy-MM-dd');
  const daysOld = Math.max(0, Math.floor((Date.parse(today + 'T00:00:00Z') -
    Date.parse(String(snapshotDate).slice(0, 10) + 'T00:00:00Z')) / 86400000));
  if (!Number.isFinite(daysOld)) return { status: 'BELUM_TERSEDIA', daysOld: null };
  return {
    status: daysOld <= MATNEO_V2_CONFIG.HIGH_RISK_FRESH_DAYS ? 'TERKINI' :
      daysOld <= MATNEO_V2_CONFIG.HIGH_RISK_WARN_DAYS ? 'PERLU_PERHATIAN' : 'TERLAMBAT',
    daysOld: daysOld
  };
}

function getLbrDashboardBootstrap(token) {
  return runMatneoOperation_('getLbrDashboardBootstrap', function() {
    const actor = lbrActor_(token);
    const facilities = lbrIsCounty_(actor) ? [] : lbrFacilityScopes_(actor);
    const assignments = actor.role === MATNEO_V2_ROLES.BIDAN ? lbrBidanScopes_(actor) : [];
    if (actor.role === MATNEO_V2_ROLES.BIDAN && !assignments.length) {
      throw matneoClientError_('Scope bidan desa terverifikasi tidak tersedia.', 'VERIFIED_SCOPE_REQUIRED');
    }
    const options = lbrIsCounty_(actor) ? queryMatneoObjects_(
      'SELECT DISTINCT COALESCE(puskesmas_group_candidate, \'BELUM TERPETAKAN\') AS puskesmas ' +
      'FROM ' + getMatneoTablePath_('HIGH_RISK_DASHBOARD') + ' ORDER BY puskesmas LIMIT 500',
      [], { maxRows: 500, useQueryCache: false }
    ).map(function(row) { return row.puskesmas; }) : facilities;
    const officialOptions = lbrIsCounty_(actor) ? queryMatneoObjects_(
      'SELECT DISTINCT puskesmas_penanggung_jawab AS puskesmas FROM ' +
      getMatneoTablePath_('HIGH_RISK_DASHBOARD') +
      ' WHERE puskesmas_penanggung_jawab IS NOT NULL ORDER BY puskesmas LIMIT 500',
      [], { maxRows: 500, useQueryCache: false }
    ).map(function(row) { return row.puskesmas; }) : facilities;
    let bidanSummary = [];
    if (actor.role === MATNEO_V2_ROLES.BIDAN) {
      bidanSummary = assignments.map(function(item, index) {
        const p = 'bs_' + index + '_';
        const rows = queryMatneoObjects_(
          'SELECT puskesmas, desa, nama_bidan, snapshot_date, kandidat_aktif, aktif_high_risk, ' +
          'aktif_tanpa_anc_tercatat_28hari, lewat_hpl_1_14, lewat_hpl_15_84, lewat_hpl_gt84 ' +
          'FROM ' + getMatneoTablePath_('BIDAN_SUMMARY') +
          ' WHERE puskesmas = @' + p + 'p AND desa = @' + p + 'd AND nama_bidan = @' + p + 'b LIMIT 2',
          [toBQParam_(p + 'p', 'STRING', item.puskesmas),
            toBQParam_(p + 'd', 'STRING', item.desa),
            toBQParam_(p + 'b', 'STRING', item.namaBidan)],
          { maxRows: 2, useQueryCache: false }
        );
        if (rows.length > 1) throw new Error('Ringkasan bidan terduplikasi.');
        return rows[0] || {
          puskesmas: item.puskesmas, desa: item.desa, nama_bidan: item.namaBidan,
          snapshot_date: null, summaryUnavailable: true
        };
      });
    }
    return {
      email: actor.email, role: actor.role, displayName: actor.displayName,
      puskesmasOptions: options,
      officialPuskesmasOptions: officialOptions,
      bidanAssignments: assignments, bidanSummary: bidanSummary,
      canViewCounty: lbrIsCounty_(actor), canViewFullNik: actor.canViewFullNik,
      canViewBnba: lbrIsCounty_(actor) ?
        actor.canViewClinicalDetail : true
    };
  });
}

function getLbrDashboardOverview(token, rawFilters) {
  return runMatneoOperation_('getLbrDashboardOverview', function() {
    const actor = lbrActor_(token);
    const filters = lbrNormalizeFilters_(rawFilters);
    const params = [];
    const scoped = lbrScopedSql_(actor, filters, params);
    const summaryRows = queryMatneoObjects_(scoped + '\n' + lbrSummarySql_(), params,
      { maxRows: 1, useQueryCache: false });
    const summary = summaryRows[0] || null;
    if (summary && !summary.snapshot_date && actor.role === MATNEO_V2_ROLES.BIDAN) {
      const assignments = lbrBidanScopes_(actor);
      let newestSnapshot = null;
      assignments.forEach(function(item, index) {
        const prefix = 'overview_bs_' + index + '_';
        const rows = queryMatneoObjects_(
          'SELECT MAX(snapshot_date) AS snapshot_date FROM ' + getMatneoTablePath_('BIDAN_SUMMARY') +
          ' WHERE puskesmas = @' + prefix + 'p AND desa = @' + prefix + 'd AND nama_bidan = @' + prefix + 'b',
          [toBQParam_(prefix + 'p', 'STRING', item.puskesmas),
            toBQParam_(prefix + 'd', 'STRING', item.desa),
            toBQParam_(prefix + 'b', 'STRING', item.namaBidan)],
          { maxRows: 1, useQueryCache: false }
        );
        const candidate = rows[0] && rows[0].snapshot_date;
        if (candidate && (!newestSnapshot || candidate > newestSnapshot)) newestSnapshot = candidate;
      });
      summary.snapshot_date = newestSnapshot;
    }
    const areaExpression = lbrIsCounty_(actor) && filters.scopeBasis !== 'responsibility' ?
      "COALESCE(puskesmas_group_candidate, 'BELUM TERPETAKAN')" :
      "COALESCE(operational_desa, 'BELUM TERPETAKAN')";
    const areaRows = actor.role === MATNEO_V2_ROLES.BIDAN ? [] : queryMatneoObjects_(
      scoped + '\nSELECT ' + areaExpression + ' AS area, COUNT(*) AS total_episode_riwayat, ' +
      "COUNTIF(monitoring_group = '" + LBR_CANDIDATE_ + "') AS kandidat_kehamilan, " +
      "COUNTIF(monitoring_group = '" + LBR_CANDIDATE_ + "' AND latest_high_risk_evidence IS TRUE) AS kandidat_risiko_tinggi, " +
      "COUNTIF(monitoring_group IN ('" + LBR_OVERDUE_.join("','") + "')) AS lewat_hpl_belum_ada_luaran, " +
      "COUNTIF(monitoring_group = '" + LBR_CANDIDATE_ + "' AND " +
      '(last_anc_date IS NULL OR last_anc_date < DATE_SUB(risk_snapshot_date, INTERVAL 28 DAY))) AS anc_belum_tercatat_28hari, ' +
      'COUNTIF(bidan_assignment_valid_flag IS NOT TRUE) AS perlu_verifikasi_bidan, ' +
      'ANY_VALUE(operational_bidan_names) AS bidan_names ' +
      'FROM scoped GROUP BY area ORDER BY kandidat_risiko_tinggi DESC, lewat_hpl_belum_ada_luaran DESC LIMIT 500',
      params, { maxRows: 500, useQueryCache: false }
    );
    const factorParams = [];
    const factorScoped = lbrScopedSql_(actor, Object.assign({}, filters, { factor: null }), factorParams);
    const factors = queryMatneoObjects_(
      factorScoped + '\nSELECT factor_code, COUNT(DISTINCT pregnancy_episode_id) AS episodes, ' +
      "COUNT(DISTINCT IF(REGEXP_CONTAINS(TRIM(CAST(nik AS STRING)), r'^[0-9]{16}$'), " +
      'TRIM(CAST(nik AS STRING)), NULL)) AS unique_mothers, ' +
      "COUNT(DISTINCT IF(NOT REGEXP_CONTAINS(TRIM(CAST(nik AS STRING)), r'^[0-9]{16}$'), " +
      'pregnancy_episode_id, NULL)) AS episodes_without_valid_nik ' +
      'FROM scoped, UNNEST(latest_supported_risk_factors) AS factor_code ' +
      "WHERE monitoring_group = '" + LBR_CANDIDATE_ + "' " +
      'GROUP BY factor_code ORDER BY episodes DESC, factor_code',
      factorParams, { maxRows: 5000, useQueryCache: false }
    );
    const mapping = queryMatneoObjects_(
      scoped + '\nSELECT COALESCE(mapping_qa_status, \'BELUM TERSEDIA\') AS status, COUNT(*) AS episodes ' +
      'FROM scoped WHERE bidan_assignment_valid_flag IS NOT TRUE GROUP BY status ORDER BY episodes DESC LIMIT 30',
      params, { maxRows: 30, useQueryCache: false }
    );
    const areaCount = areaRows.reduce(function(total, row) {
      return total + Number(row.total_episode_riwayat || 0);
    }, 0);
    return { summary: summary, areas: areaRows, factors: factors, mapping: mapping,
      snapshotInconsistent: areaRows.length > 0 && summary &&
        areaCount !== Number(summary.total_episode_riwayat),
      freshness: lbrFreshness_(summary && summary.snapshot_date),
      areaBasis: lbrIsCounty_(actor) && filters.scopeBasis !== 'responsibility' ?
        'Puskesmas kandidat dari sumber' :
        'Desa operasional; beberapa bidan aktif ditampilkan bersama tanpa assignment individual',
      filters: filters };
  });
}

function lbrRequireBnba_(actor) {
  if (lbrIsCounty_(actor) && !actor.canViewClinicalDetail) {
    throw matneoClientError_('Akses BNBA kabupaten belum diizinkan.', 'BNBA_DENIED');
  }
}

function lbrOrderBy_(rawSortKey, rawSortDirection) {
  const sortKey = normalizeMatneoText_(rawSortKey, 'Kolom urutan', 40) || 'risk_snapshot_date';
  const sortDirection = (normalizeMatneoText_(rawSortDirection, 'Arah urutan', 4) || 'desc').toLowerCase();
  const columns = {
    nama_ibu: 'nama_ibu', nik: 'CAST(nik AS STRING)', puskesmas: 'operational_puskesmas',
    desa: 'operational_desa',
    bidan: "ARRAY_TO_STRING(IFNULL(operational_bidan_names, CAST([] AS ARRAY<STRING>)), ',')",
    tanggal_lahir: 'SAFE_CAST(tanggal_lahir_ibu AS DATE)',
    usia_saat_hpht: lbrMaternalAgeAtHphtSql_(),
    hpht: 'SAFE_CAST(hpht AS DATE)', hpl: 'SAFE_CAST(hpl AS DATE)',
    last_anc_date: 'last_anc_date', monitoring_group: 'monitoring_group',
    risk_factors: "ARRAY_TO_STRING(IFNULL(latest_supported_risk_factors, CAST([] AS ARRAY<STRING>)), ',')",
    risk_snapshot_date: 'risk_snapshot_date'
  };
  if (!columns[sortKey] || ['asc', 'desc'].indexOf(sortDirection) === -1) {
    throw matneoClientError_('Pengurutan tabel tidak valid.', 'INVALID_TABLE_SORT');
  }
  return columns[sortKey] + ' ' + sortDirection.toUpperCase() + ' NULLS LAST, pregnancy_episode_id';
}

function lbrMaternalAgeAtHphtSql_() {
  return 'CASE WHEN SAFE_CAST(tanggal_lahir_ibu AS DATE) IS NOT NULL ' +
    'AND SAFE_CAST(hpht AS DATE) IS NOT NULL ' +
    'AND SAFE_CAST(hpht AS DATE) >= SAFE_CAST(tanggal_lahir_ibu AS DATE) THEN ' +
    'DATE_DIFF(SAFE_CAST(hpht AS DATE), SAFE_CAST(tanggal_lahir_ibu AS DATE), YEAR) - ' +
    "IF(FORMAT_DATE('%m%d', SAFE_CAST(hpht AS DATE)) < " +
    "FORMAT_DATE('%m%d', SAFE_CAST(tanggal_lahir_ibu AS DATE)), 1, 0) END";
}

function getLbrBnba(token, rawFilters, page, pageSize, rawSearch, rawSortKey, rawSortDirection) {
  return runMatneoOperation_('getLbrBnba', function() {
    const actor = lbrActor_(token);
    lbrRequireBnba_(actor);
    const filters = lbrNormalizeFilters_(rawFilters);
    const pagination = matneoPageRequest_(page, pageSize);
    const params = [];
    const scoped = lbrScopedSql_(actor, filters, params);
    const search = normalizeMatneoText_(rawSearch, 'Pencarian nama', 80);
    let listCte = scoped;
    if (search) {
      listCte += ', searched AS (SELECT * FROM scoped WHERE STRPOS(LOWER(nama_ibu), LOWER(@lbr_search)) > 0)';
      params.push(toBQParam_('lbr_search', 'STRING', search));
    }
    const listSource = search ? 'searched' : 'scoped';
    const orderBy = lbrOrderBy_(rawSortKey, rawSortDirection);
    const totalRows = queryMatneoObjects_(listCte + '\nSELECT COUNT(*) AS total FROM ' + listSource,
      params, { maxRows: 1, useQueryCache: false });
    params.push(toBQParam_('lbr_limit', 'INT64', pagination.pageSize));
    params.push(toBQParam_('lbr_offset', 'INT64', pagination.offset));
    const rows = queryMatneoObjects_(listCte + '\nSELECT pregnancy_episode_id, nama_ibu, ' +
      (actor.canViewFullNik ? 'CAST(nik AS STRING)' : matneoMaskedIdentifierSql_('nik')) +
      ' AS nik_display, ' + (actor.canViewFullNik ? 'FALSE' : 'TRUE') + ' AS nik_is_masked, ' +
      (actor.canViewFullNik ? 'alamat' : 'CAST(NULL AS STRING) AS alamat') + ', ' +
      'SAFE_CAST(tanggal_lahir_ibu AS DATE) AS tanggal_lahir_ibu, ' +
      lbrMaternalAgeAtHphtSql_() + ' AS usia_ibu_saat_hpht, ' +
      'SAFE_CAST(hpht AS DATE) AS hpht, SAFE_CAST(hpl AS DATE) AS hpl, status_kehamilan, ' +
      'last_anc_date, risk_snapshot_date, monitoring_group, latest_high_risk_evidence, ' +
      'ever_critical_screening_signal, risk_summary_status, risk_evidence_coverage_status, ' +
      'has_latest_evidence_conflict, latest_supported_risk_factors, mapping_qa_status, ' +
      'puskesmas_penanggung_jawab, desa_penanggung_jawab, nama_bidan_penanggung_jawab, ' +
      'operational_puskesmas, operational_desa, operational_bidan_names, ' +
      'DATE_DIFF(risk_snapshot_date, SAFE_CAST(hpht AS DATE), DAY) AS ga_days_at_snapshot ' +
      'FROM ' + listSource + ' ORDER BY ' + orderBy + ' LIMIT @lbr_limit OFFSET @lbr_offset',
      params, { maxRows: pagination.pageSize, useQueryCache: false }
    );
    logMatneoAccess_(actor, 'LBR_BNBA_LIST', 'EPISODE_LIST', null, { resultCount: rows.length });
    return { rows: rows, total: totalRows[0] ? totalRows[0].total : 0,
      page: pagination.page, pageSize: pagination.pageSize, nikMasked: !actor.canViewFullNik };
  });
}

function getLbrBnbaExport(token, rawFilters, rawSearch, rawSortKey, rawSortDirection) {
  return runMatneoOperation_('getLbrBnbaExport', function() {
    const actor = lbrActor_(token);
    lbrRequireBnba_(actor);
    const filters = lbrNormalizeFilters_(rawFilters);
    const params = [];
    const scoped = lbrScopedSql_(actor, filters, params);
    const search = normalizeMatneoText_(rawSearch, 'Pencarian nama', 80);
    let listCte = scoped;
    if (search) {
      listCte += ', searched AS (SELECT * FROM scoped WHERE STRPOS(LOWER(nama_ibu), LOWER(@lbr_export_search)) > 0)';
      params.push(toBQParam_('lbr_export_search', 'STRING', search));
    }
    const listSource = search ? 'searched' : 'scoped';
    const orderBy = lbrOrderBy_(rawSortKey, rawSortDirection);
    const totalRows = queryMatneoObjects_(listCte + '\nSELECT COUNT(*) AS total FROM ' + listSource,
      params, { maxRows: 1, useQueryCache: false });
    const total = Number(totalRows[0] ? totalRows[0].total : 0);
    const exportLimit = 5000;
    if (total > exportLimit) {
      throw matneoClientError_('Data berjumlah ' + total +
        ' baris. Persempit daftar atau pencarian hingga maksimal ' + exportLimit + ' baris untuk ekspor.',
      'EXPORT_LIMIT');
    }
    params.push(toBQParam_('lbr_export_limit', 'INT64', exportLimit));
    const rows = queryMatneoObjects_(listCte + '\nSELECT nama_ibu, ' +
      (actor.canViewFullNik ? 'CAST(nik AS STRING)' : matneoMaskedIdentifierSql_('nik')) + ' AS nik_display, ' +
      'puskesmas_penanggung_jawab, desa_penanggung_jawab, nama_bidan_penanggung_jawab, ' +
      'operational_puskesmas, operational_desa, operational_bidan_names, ' +
      'SAFE_CAST(tanggal_lahir_ibu AS DATE) AS tanggal_lahir_ibu, ' +
      lbrMaternalAgeAtHphtSql_() + ' AS usia_ibu_saat_hpht, ' +
      'SAFE_CAST(hpht AS DATE) AS hpht, SAFE_CAST(hpl AS DATE) AS hpl, last_anc_date, ' +
      'monitoring_group, latest_supported_risk_factors, risk_snapshot_date ' +
      'FROM ' + listSource +
      ' ORDER BY ' + orderBy + ' LIMIT @lbr_export_limit',
      params, { maxRows: exportLimit, useQueryCache: false });
    logMatneoAccess_(actor, 'LBR_BNBA_EXPORT', 'EPISODE_TABLE', null,
      { resultCount: rows.length, filtersApplied: true });
    return { rows: rows, total: total, nikMasked: !actor.canViewFullNik };
  });
}

function getLbrEpisodeDetail(token, episodeId) {
  return runMatneoOperation_('getLbrEpisodeDetail', function() {
    const actor = lbrActor_(token);
    lbrRequireBnba_(actor);
    const params = [];
    const scoped = lbrScopedSql_(actor, lbrNormalizeFilters_({}), params);
    const normalizedEpisodeId = validateMatneoEpisodeId_(episodeId);
    params.push(toBQParam_('lbr_episode_id', 'STRING', normalizedEpisodeId));
    const rows = queryMatneoObjects_(scoped + '\nSELECT pregnancy_episode_id, nama_ibu, ' +
      matneoMaskedIdentifierSql_('nik') + ' AS nik_display, TRUE AS nik_is_masked, ' +
      (actor.canViewFullNik ? 'alamat' : 'CAST(NULL AS STRING) AS alamat') + ', ' +
      'SAFE_CAST(tanggal_lahir_ibu AS DATE) AS tanggal_lahir_ibu, ' +
      lbrMaternalAgeAtHphtSql_() + ' AS usia_ibu_saat_hpht, ' +
      'SAFE_CAST(hpht AS DATE) AS hpht, SAFE_CAST(hpl AS DATE) AS hpl, status_kehamilan, ' +
      'last_anc_date, recorded_anc_dates, linked_anc_source_encounters, risk_snapshot_date, monitoring_group, ' +
      'latest_high_risk_evidence, ever_high_risk_evidence, ever_critical_screening_signal, ' +
      'risk_summary_status, risk_evidence_coverage_status, has_latest_evidence_conflict, ' +
      'latest_supported_risk_factors, ever_risk_factors, mapping_qa_status, ' +
      'ARRAY(SELECT AS STRUCT e.anc_date, e.source_system, e.source_encounter_key, e.facility_name, ' +
      'e.risk_factors_in_encounter FROM UNNEST(risk_evidence_sample) AS e ' +
      'ORDER BY e.anc_date DESC LIMIT 25) AS risk_evidence_sample, ' +
      'puskesmas_penanggung_jawab, desa_penanggung_jawab, nama_bidan_penanggung_jawab, ' +
      'operational_puskesmas, operational_desa, operational_bidan_names ' +
      'FROM scoped WHERE pregnancy_episode_id = @lbr_episode_id LIMIT 2',
      params, { maxRows: 2, useQueryCache: false });
    if (rows.length !== 1) {
      throw matneoClientError_('Episode tidak ditemukan dalam cakupan izin akun.', 'EPISODE_NOT_FOUND');
    }
    const documentationRows = queryMatneoObjects_(
      'SELECT reported_k1_k6, anc_12t_documentation FROM ' + getMatneoTablePath_('ANC_APP_VIEW') +
      ' WHERE pregnancy_episode_id = @lbr_episode_id LIMIT 2',
      [toBQParam_('lbr_episode_id', 'STRING', normalizedEpisodeId)],
      { maxRows: 2, useQueryCache: false }
    );
    if (documentationRows.length > 1) throw new Error('Ringkasan ANC episode terduplikasi.');
    rows[0].anc12tDocumentation = documentationRows[0] ?
      documentationRows[0].anc_12t_documentation : null;
    rows[0].reportedK1K6 = documentationRows[0] ?
      documentationRows[0].reported_k1_k6 : null;
    const historyRows = queryMatneoObjects_(
      'SELECT e.source_encounter_key, e.anc_date, e.source_system, e.facility_name, ' +
      'f.source_encounter_key AS facility_enrichment_key, f.puskesmas_pelapor, ' +
      'f.tempat_pelayanan_tertulis, f.fasilitas_untuk_tampilan, ' +
      'f.status_pemetaan_pelapor, f.label_perlu_verifikasi, ' +
      'f.perlu_review_tempat_pelayanan, f.perlu_review_puskesmas_pelapor, ' +
      'e.k_visit_reported, e.k_visit_mapping_status, ' +
      'e.weight_kg, e.height_cm, e.lila_cm_recorded, e.sbp_mmhg, e.dbp_mmhg, ' +
      'e.hb_g_dl, e.djj_bpm, e.bp_category, e.hb_category, e.djj_category, e.usg_category, ' +
      'e.lila_12t_verified, ' +
      "IF(e.source_system = 'SIGIZI', e.clinical_detail_json, NULL) AS clinical_detail_json, " +
      "IF(e.source_system = 'EPUS', e.source_evidence_json, NULL) AS source_evidence_json " +
      'FROM ' + getMatneoTablePath_('ANC_ENCOUNTERS') + ' AS e ' +
      'LEFT JOIN (SELECT * FROM ' + getMatneoTablePath_('SIGIZI_ANC_FACILITY_DISPLAY') +
      ' QUALIFY COUNT(*) OVER (PARTITION BY source_encounter_key) = 1) AS f ' +
      "ON e.source_system = 'SIGIZI' AND e.source_encounter_key = f.source_encounter_key " +
      'WHERE e.pregnancy_episode_id = @lbr_episode_id ' +
      "AND e.pregnancy_linkage_status = 'DIRECT_LINKED' " +
      'ORDER BY e.anc_date DESC, e.source_system, e.source_encounter_key LIMIT 101',
      [toBQParam_('lbr_episode_id', 'STRING', normalizedEpisodeId)],
      { maxRows: 101, useQueryCache: false }
    );
    rows[0].ancHistoryTruncated = historyRows.length > 100;
    rows[0].ancHistory = historyRows.slice(0, 100).map(function(history) {
      history.clinical12t = lbrExtractClinical12t_(history);
      delete history.clinical_detail_json;
      delete history.source_evidence_json;
      return history;
    });
    logMatneoAccess_(actor, 'LBR_EPISODE_DETAIL', 'PREGNANCY_EPISODE', normalizedEpisodeId,
      { resultCount: 1 });
    return rows[0];
  });
}

/** Only approved clinical fields leave the server; raw provenance JSON never does. */
function lbrExtractClinical12t_(history) {
  const result = {};
  const allowed = [
    'first_exam', 'tt_last', 'tfu_category', 'fetal_presentation',
    'ttd_count', 'mms_count', 'blood_group', 'rhesus', 'hiv', 'hepatitis',
    'sifilis', 'protein_urin', 'glucose_category', 'other_lab',
    'anemia_management', 'preeclampsia_management', 'kek_status', 'kek_management',
    'other_risk_management', 'counseling', 'mental_health_screening'
  ];
  function safeValue(value) {
    if (value === null || value === undefined || typeof value === 'object') return null;
    const text = String(value).trim();
    return text && text.length <= 1000 ? text : null;
  }
  function parseJson(value) {
    try { return JSON.parse(value || 'null'); } catch (_) { return null; }
  }
  if (history.source_system === 'SIGIZI') {
    const clinical = parseJson(history.clinical_detail_json);
    if (clinical && !Array.isArray(clinical) && typeof clinical === 'object') {
      allowed.forEach(function(key) {
        const value = safeValue(clinical[key]);
        if (value !== null) result[key] = value;
      });
    }
  } else if (history.source_system === 'EPUS') {
    const evidence = parseJson(history.source_evidence_json);
    if (Array.isArray(evidence)) {
      const fields = {
        ANC_USG_PERFORMED: 'usg_performed',
        ANC_USG_GS: 'usg_gs_mm', ANC_USG_CRL: 'usg_crl_mm',
        ANC_USG_BPD: 'usg_bpd_mm', ANC_USG_HC: 'usg_hc_mm',
        ANC_USG_AC: 'usg_ac_mm', ANC_USG_FL: 'usg_fl_mm',
        ANC_USG_SDP: 'usg_sdp_cm', ANC_USG_GA: 'usg_ga_weeks',
        ANC_USG_EDD: 'usg_edd', ANC_PRESENTATION: 'fetal_presentation',
        ANC_NUMBER_OF_FETUSES: 'number_of_fetuses'
      };
      const values = {};
      evidence.forEach(function(item) {
        if (!item || typeof item !== 'object') return;
        if (item.event_datetime && String(item.event_datetime).slice(0, 10) !==
            String(history.anc_date).slice(0, 10)) return;
        const tfu = safeValue(item.tfu_cm);
        if (tfu !== null) (values.tfu_cm || (values.tfu_cm = {}))[tfu] = true;
        (Array.isArray(item.extra_fields) ? item.extra_fields : []).forEach(function(field) {
          const target = field && fields[String(field.field_name || '').toUpperCase()];
          const value = field && safeValue(field.field_value);
          if (target && value !== null) (values[target] || (values[target] = {}))[value] = true;
        });
      });
      Object.keys(values).forEach(function(key) {
        const distinct = Object.keys(values[key]);
        if (distinct.length === 1) result[key] = distinct[0];
      });
    }
  }
  return result;
}

/** Explicit, audited reveal after the same episode-scope and identity permission checks. */
function getLbrEpisodeNik(token, episodeId) {
  return runMatneoOperation_('getLbrEpisodeNik', function() {
    const actor = lbrActor_(token);
    lbrRequireBnba_(actor);
    if (!actor.canViewFullNik) {
      throw matneoClientError_('Akun belum diberi izin melihat NIK lengkap.', 'FULL_NIK_DENIED');
    }
    const params = [];
    const scoped = lbrScopedSql_(actor, lbrNormalizeFilters_({}), params);
    const normalizedEpisodeId = validateMatneoEpisodeId_(episodeId);
    params.push(toBQParam_('lbr_episode_id', 'STRING', normalizedEpisodeId));
    const rows = queryMatneoObjects_(scoped +
      '\nSELECT CAST(nik AS STRING) AS nik_full FROM scoped ' +
      'WHERE pregnancy_episode_id = @lbr_episode_id LIMIT 2',
      params, { maxRows: 2, useQueryCache: false });
    if (rows.length !== 1) {
      throw matneoClientError_('Episode tidak ditemukan dalam cakupan izin akun.', 'EPISODE_NOT_FOUND');
    }
    logMatneoAccess_(actor, 'LBR_NIK_REVEAL', 'PREGNANCY_EPISODE', normalizedEpisodeId,
      { resultCount: 1 });
    return rows[0].nik_full || null;
  });
}

/** Run only in an authorized development deployment. Returns schema metadata, no BNBA. */
function auditLbrDashboardSchema(token) {
  return runMatneoOperation_('auditLbrDashboardSchema', function() {
    const actor = lbrActor_(token);
    if (actor.role !== MATNEO_V2_ROLES.ADMIN) {
      throw matneoClientError_('Hanya admin yang dapat memeriksa schema.', 'PERMISSION_DENIED');
    }
    return queryMatneoObjects_(
      'SELECT table_name, column_name, data_type FROM `' + MATNEO_V2_CONFIG.PROJECT_ID + '.' +
      MATNEO_V2_CONFIG.DATASET_ID + '.INFORMATION_SCHEMA.COLUMNS` ' +
      'WHERE table_name IN (@lbr_view_bnba, @lbr_view_summary) ORDER BY table_name, ordinal_position',
      [toBQParam_('lbr_view_bnba', 'STRING', MATNEO_V2_CONFIG.TABLES.HIGH_RISK_DASHBOARD),
        toBQParam_('lbr_view_summary', 'STRING', MATNEO_V2_CONFIG.TABLES.BIDAN_SUMMARY)],
      { allowInformationSchema: true, maxRows: 300 }
    );
  });
}

/** Aggregate reconciliation only. Never includes names or identifiers. */
function auditLbrDashboardMetrics(token) {
  return runMatneoOperation_('auditLbrDashboardMetrics', function() {
    const actor = lbrActor_(token);
    if (actor.role !== MATNEO_V2_ROLES.ADMIN) {
      throw matneoClientError_('Hanya admin yang dapat memeriksa rekonsiliasi.', 'PERMISSION_DENIED');
    }
    const rows = queryMatneoObjects_([
      'SELECT',
      '(SELECT COUNT(*) FROM ' + getMatneoTablePath_('PREGNANCY_COHORT') + ') AS cohort_episodes,',
      '(SELECT COUNT(*) FROM ' + getMatneoTablePath_('HIGH_RISK') + ') AS high_risk_episodes,',
      '(SELECT COUNT(*) FROM ' + getMatneoTablePath_('HIGH_RISK_DASHBOARD') + ') AS dashboard_rows,',
      '(SELECT COUNT(DISTINCT pregnancy_episode_id) FROM ' + getMatneoTablePath_('HIGH_RISK_DASHBOARD') + ') AS dashboard_unique_episodes,',
      '(SELECT COUNTIF(pregnancy_episode_id IS NULL) FROM ' + getMatneoTablePath_('HIGH_RISK_DASHBOARD') + ') AS dashboard_missing_ids,',
      '(SELECT COUNTIF(bidan_assignment_valid_flag IS TRUE) FROM ' + getMatneoTablePath_('HIGH_RISK_DASHBOARD') + ') AS mapped_episodes,',
      '(SELECT COUNTIF(bidan_assignment_valid_flag IS NOT TRUE) FROM ' + getMatneoTablePath_('HIGH_RISK_DASHBOARD') + ') AS unmapped_episodes,',
      '(SELECT SUM(total_episode_riwayat) FROM ' + getMatneoTablePath_('BIDAN_SUMMARY') + ') AS bidan_summary_episodes,',
      '(SELECT COUNTIF(total_episode_riwayat = 0) FROM ' + getMatneoTablePath_('BIDAN_SUMMARY') + ') AS zero_case_bidan_rows,',
      '(SELECT MAX(risk_snapshot_date) FROM ' + getMatneoTablePath_('HIGH_RISK_DASHBOARD') + ') AS snapshot_date'
    ].join('\n'), [], { maxRows: 1 });
    const result = rows[0] || null;
    if (!result) throw new Error('Rekonsiliasi tidak menghasilkan baris.');
    result.grainOk = result.dashboard_rows === result.dashboard_unique_episodes &&
      result.dashboard_missing_ids === 0;
    result.mappingSumOk = result.dashboard_rows === result.mapped_episodes + result.unmapped_episodes;
    result.bidanSummaryOk = result.mapped_episodes === result.bidan_summary_episodes;
    result.pipelineCountsAgree = result.cohort_episodes === result.high_risk_episodes &&
      result.high_risk_episodes === result.dashboard_rows;
    return result;
  });
}
