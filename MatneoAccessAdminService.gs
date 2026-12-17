/** Admin management for the separate MATNEO 2.0 registry. No patient rows leave this service. */

function matneoAdminTarget_(token, rawEmail) {
  const admin = requireAdminSession_(token);
  const email = normalizeEmail_(rawEmail);
  if (!validateEmail_(email)) {
    throw matneoClientError_('Email pengguna tidak valid.', 'INVALID_EMAIL');
  }
  const user = getUserRecordByEmail_(email, false);
  if (!user || user.role !== ROLES.MATNEO_SCOPED) {
    throw matneoClientError_(
      'Buat akun login dengan peran MATNEO 2.0 terbatas terlebih dahulu.',
      'MATNEO_LOGIN_REQUIRED'
    );
  }
  if (getMatneoAllowedDomains_().indexOf(email.split('@')[1] || '') === -1) {
    throw matneoClientError_('Domain email belum diizinkan untuk MATNEO 2.0.', 'DOMAIN_DENIED');
  }
  return { admin: admin, email: email, user: user };
}

function matneoAdminScopes_(email) {
  return queryMatneoObjects_(
    'SELECT scope_type, scope_id, scope_label, is_verified, is_active ' +
    'FROM ' + getMatneoSecurityTablePath_('USER_SCOPES') +
    ' WHERE LOWER(email) = LOWER(@target_email) ORDER BY created_at DESC LIMIT 21',
    [toBQParam_('target_email', 'STRING', email)],
    { allowSecurity: true, maxRows: 21 }
  );
}

function getMatneoAccessAdmin(token, rawEmail) {
  return runMatneoOperation_('getMatneoAccessAdmin', function() {
    const target = matneoAdminTarget_(token, rawEmail);
    const registry = getMatneoUserByEmail_(target.email);
    const scopes = matneoAdminScopes_(target.email);
    if (scopes.length > 20) {
      throw matneoClientError_('Terlalu banyak scope untuk diedit di form ini.', 'SCOPE_REVIEW_REQUIRED');
    }
    const activeScopes = scopes.filter(function(scope) { return scope.is_active === true; });
    const facilities = queryMatneoObjects_([
      'SELECT puskesmas FROM (',
      '  SELECT DISTINCT puskesmas_penanggung_jawab AS puskesmas',
      '  FROM ' + getMatneoTablePath_('HIGH_RISK_DASHBOARD'),
      '  WHERE puskesmas_penanggung_jawab IS NOT NULL',
      '  UNION DISTINCT',
      '  SELECT DISTINCT puskesmas FROM ' + getMatneoTablePath_('BIDAN_SUMMARY'),
      '  WHERE puskesmas IS NOT NULL',
      ') ORDER BY puskesmas LIMIT 501'
    ].join('\n'), [], { maxRows: 501 });
    const assignments = queryMatneoObjects_(
      'SELECT DISTINCT puskesmas, desa, nama_bidan FROM ' +
      getMatneoTablePath_('BIDAN_SUMMARY') +
      ' WHERE puskesmas IS NOT NULL AND desa IS NOT NULL AND nama_bidan IS NOT NULL ' +
      'ORDER BY puskesmas, desa, nama_bidan LIMIT 5001',
      [], { maxRows: 5001 }
    );
    if (facilities.length > 500 || assignments.length > 5000) {
      throw matneoClientError_('Daftar penugasan terlalu besar untuk form. Hubungi pengelola data.',
        'ROSTER_TOO_LARGE');
    }
    logMatneoAccess_({ email: target.admin.email, role: target.admin.role },
      'MATNEO_ACCESS_ADMIN_READ', 'USER_ACCOUNT', target.email, { resultCount: 1 });
    return {
      email: target.email, name: target.user.nama, loginActive: target.user.is_active === true,
      registry: registry ? {
        role: registry.role, isActive: registry.is_active === true,
        canViewFullNik: registry.can_view_full_nik === true
      } : null,
      activeScopes: activeScopes,
      facilities: facilities.map(function(row) { return row.puskesmas; }),
      assignments: assignments
    };
  });
}

function matneoAdminScopeMatches_(scope, role, puskesmas, desa, namaBidan) {
  if (scope.scope_type !== (role === MATNEO_V2_ROLES.BIDAN ? 'BIDAN_DESA' : 'PUSKESMAS') ||
      scope.is_verified !== true) return false;
  if (role === MATNEO_V2_ROLES.PUSKESMAS) return scope.scope_id === puskesmas;
  let value;
  try { value = JSON.parse(String(scope.scope_id || '')); } catch (error) { return false; }
  return value.puskesmas === puskesmas && value.desa === desa &&
    value.nama_bidan === namaBidan;
}

function saveMatneoAccessAdmin(token, rawEmail, rawSettings) {
  return runMatneoOperation_('saveMatneoAccessAdmin', function() {
    const target = matneoAdminTarget_(token, rawEmail);
    const settings = rawSettings || {};
    const role = String(settings.role || '').toLowerCase();
    if (role !== MATNEO_V2_ROLES.PUSKESMAS && role !== MATNEO_V2_ROLES.BIDAN) {
      throw matneoClientError_('Pilih peran Puskesmas atau Bidan Desa.', 'INVALID_ROLE');
    }
    const puskesmas = normalizeMatneoText_(settings.puskesmas, 'Puskesmas', 200);
    const desa = role === MATNEO_V2_ROLES.BIDAN ?
      normalizeMatneoText_(settings.desa, 'Desa', 200) : null;
    const namaBidan = role === MATNEO_V2_ROLES.BIDAN ?
      normalizeMatneoText_(settings.namaBidan, 'Nama bidan', 200) : null;
    if (!puskesmas || (role === MATNEO_V2_ROLES.BIDAN && (!desa || !namaBidan))) {
      throw matneoClientError_('Pilih penugasan wilayah yang lengkap.', 'SCOPE_REQUIRED');
    }
    if (settings.verified !== true) {
      throw matneoClientError_('Admin harus mengonfirmasi penugasan terhadap roster.',
        'VERIFICATION_REQUIRED');
    }
    const fullNik = settings.canViewFullNik === true;
    const active = settings.isActive === true;
    if (active && target.user.is_active !== true) {
      throw matneoClientError_('Aktifkan akun login terlebih dahulu sebelum mengaktifkan izin MATNEO.',
        'LOGIN_INACTIVE');
    }
    const registry = getMatneoUserByEmail_(target.email);
    const scopes = matneoAdminScopes_(target.email);
    if (scopes.length > 20) {
      throw matneoClientError_('Terlalu banyak scope untuk diedit di form ini.', 'SCOPE_REVIEW_REQUIRED');
    }
    const activeScopes = scopes.filter(function(scope) { return scope.is_active === true; });
    if (activeScopes.length > 1 || (registry && registry.role !== role) ||
        (!registry && scopes.length > 0) ||
        (activeScopes.length === 1 && !matneoAdminScopeMatches_(
          activeScopes[0], role, puskesmas, desa, namaBidan))) {
      throw matneoClientError_('Peran atau scope lama berbeda. Perlu telaah sebelum mengubah penugasan.',
        'SCOPE_CHANGE_REVIEW_REQUIRED');
    }
    const sourceRows = role === MATNEO_V2_ROLES.BIDAN ? queryMatneoObjects_(
      'SELECT COUNT(*) AS matches FROM ' + getMatneoTablePath_('BIDAN_SUMMARY') +
      ' WHERE puskesmas = @puskesmas AND desa = @desa AND nama_bidan = @nama_bidan',
      [toBQParam_('puskesmas', 'STRING', puskesmas),
        toBQParam_('desa', 'STRING', desa),
        toBQParam_('nama_bidan', 'STRING', namaBidan)], { maxRows: 1 }
    ) : queryMatneoObjects_([
      'SELECT COUNT(*) AS matches FROM (',
      '  SELECT DISTINCT puskesmas_penanggung_jawab AS puskesmas',
      '  FROM ' + getMatneoTablePath_('HIGH_RISK_DASHBOARD'),
      '  WHERE puskesmas_penanggung_jawab = @puskesmas',
      '  UNION DISTINCT',
      '  SELECT DISTINCT puskesmas FROM ' + getMatneoTablePath_('BIDAN_SUMMARY'),
      '  WHERE puskesmas = @puskesmas',
      ')'
    ].join('\n'), [toBQParam_('puskesmas', 'STRING', puskesmas)], { maxRows: 1 });
    if (!sourceRows[0] || Number(sourceRows[0].matches) !== 1) {
      throw matneoClientError_('Penugasan tidak cocok tepat satu kali dengan read model.',
        'ROSTER_MISMATCH');
    }
    const scopeType = role === MATNEO_V2_ROLES.BIDAN ? 'BIDAN_DESA' : 'PUSKESMAS';
    const scopeId = role === MATNEO_V2_ROLES.BIDAN ? JSON.stringify({
      puskesmas: puskesmas, desa: desa, nama_bidan: namaBidan
    }) : puskesmas;
    const scopeLabel = role === MATNEO_V2_ROLES.BIDAN ?
      puskesmas + ' / ' + desa + ' / ' + namaBidan : puskesmas;
    if (!registry) {
      runQuery_([
        'BEGIN',
        '  BEGIN',
        '    BEGIN TRANSACTION;',
        '    ASSERT (SELECT COUNT(*) = 0 FROM ' + getMatneoSecurityTablePath_('USERS') +
          ' WHERE LOWER(email) = LOWER(@target_email)) AS \'Registry user sudah ada.\';',
        '    ASSERT (SELECT COUNT(*) = 0 FROM ' + getMatneoSecurityTablePath_('USER_SCOPES') +
          ' WHERE LOWER(email) = LOWER(@target_email)) AS \'Scope lama perlu ditelaah.\';',
        '    INSERT INTO ' + getMatneoSecurityTablePath_('USERS') +
          ' (email, display_name, role, is_active, can_view_full_nik, can_view_clinical_detail, ' +
          'can_view_cross_region, created_at, updated_at) VALUES ' +
          '(@target_email, @display_name, @role, @is_active, @full_nik, FALSE, FALSE, ' +
          'CURRENT_TIMESTAMP(), CURRENT_TIMESTAMP());',
        '    INSERT INTO ' + getMatneoSecurityTablePath_('USER_SCOPES') +
          ' (email, scope_type, scope_id, scope_label, is_verified, is_active, ' +
          'verified_by, verified_at, created_at, updated_at) VALUES ' +
          '(@target_email, @scope_type, @scope_id, @scope_label, TRUE, TRUE, ' +
          '@verified_by, CURRENT_TIMESTAMP(), CURRENT_TIMESTAMP(), CURRENT_TIMESTAMP());',
        '    COMMIT TRANSACTION;',
        '  EXCEPTION WHEN ERROR THEN',
        '    ROLLBACK TRANSACTION;',
        '    RAISE;',
        '  END;',
        'END;'
      ].join('\n'), [
        toBQParam_('target_email', 'STRING', target.email),
        toBQParam_('display_name', 'STRING', target.user.nama),
        toBQParam_('role', 'STRING', role),
        toBQParam_('is_active', 'BOOL', active),
        toBQParam_('full_nik', 'BOOL', fullNik),
        toBQParam_('scope_type', 'STRING', scopeType),
        toBQParam_('scope_id', 'STRING', scopeId),
        toBQParam_('scope_label', 'STRING', scopeLabel),
        toBQParam_('verified_by', 'STRING', target.admin.email)
      ]);
    } else {
      if (!activeScopes.length) {
        throw matneoClientError_('Scope aktif tidak ditemukan. Perlu telaah sebelum mengaktifkan akun.',
          'SCOPE_REVIEW_REQUIRED');
      }
      runQuery_(
        'UPDATE ' + getMatneoSecurityTablePath_('USERS') +
        ' SET can_view_full_nik = @full_nik, is_active = @is_active, ' +
        'updated_at = CURRENT_TIMESTAMP() ' +
        'WHERE LOWER(email) = LOWER(@target_email) AND role = @role',
        [toBQParam_('full_nik', 'BOOL', fullNik),
          toBQParam_('is_active', 'BOOL', active),
          toBQParam_('target_email', 'STRING', target.email),
          toBQParam_('role', 'STRING', role)]
      );
    }
    const updatedRows = queryMatneoObjects_(
      'SELECT role, is_active, can_view_full_nik FROM ' + getMatneoSecurityTablePath_('USERS') +
      ' WHERE LOWER(email) = LOWER(@target_email) LIMIT 2',
      [toBQParam_('target_email', 'STRING', target.email)],
      { allowSecurity: true, maxRows: 2, useQueryCache: false }
    );
    const updated = updatedRows.length === 1 ? updatedRows[0] : null;
    if (!updated || updated.role !== role || updated.is_active !== active ||
        updated.can_view_full_nik !== fullNik) {
      throw new Error('Perubahan registry tidak cocok saat dibaca ulang.');
    }
    console.info(JSON.stringify({
      severity: 'INFO', component: 'matneo_access_admin', actor: target.admin.email,
      target_hash: hashText_(target.email).slice(0, 24),
      role: role, scope_hash: hashText_(scopeId).slice(0, 24),
      can_view_full_nik: fullNik, is_active: active,
      timestamp: new Date().toISOString()
    }));
    logMatneoAccess_({ email: target.admin.email, role: target.admin.role },
      'MATNEO_ACCESS_ADMIN_WRITE', 'USER_ACCOUNT', target.email, { resultCount: 1 });
    return { success: true, role: role, isActive: active, canViewFullNik: fullNik,
      scopeLabel: scopeLabel };
  });
}
