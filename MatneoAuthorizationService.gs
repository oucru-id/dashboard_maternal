/** Google Workspace identity, role, permission, and scope gate for MATNEO 2.0. */

const MATNEO_PERMISSIONS_ = Object.freeze({
  VIEW_DASHBOARD: 'VIEW_DASHBOARD',
  SEARCH_EPISODES: 'SEARCH_EPISODES',
  VIEW_EPISODE: 'VIEW_EPISODE',
  VIEW_CLINICAL_DETAIL: 'VIEW_CLINICAL_DETAIL',
  VIEW_HIGH_RISK: 'VIEW_HIGH_RISK',
  VIEW_DATA_QUALITY: 'VIEW_DATA_QUALITY',
  VIEW_REVIEW_QUEUE: 'VIEW_REVIEW_QUEUE',
  MANAGE_USERS: 'MANAGE_USERS'
});

function matneoClientError_(message, code) {
  const error = new Error(message);
  error.clientSafe = true;
  error.code = code || 'MATNEO_ERROR';
  return error;
}

function runMatneoOperation_(operation, callback) {
  try {
    return callback();
  } catch (error) {
    if (error && error.clientSafe === true) throw error;
    console.error(JSON.stringify({
      severity: 'ERROR',
      component: 'matneo_v2',
      operation: operation,
      message: error && error.message ? error.message : String(error)
    }));
    throw new Error('Gagal mengambil data MATNEO 2.0. Silakan coba kembali.');
  }
}

function getMatneoAllowedDomains_() {
  const raw = PropertiesService.getScriptProperties().getProperty(
    MATNEO_V2_CONFIG.SECURITY.ALLOWED_DOMAINS_PROPERTY
  );
  const domains = String(raw || '').split(',').map(function(value) {
    return String(value || '').trim().toLowerCase().replace(/^@/, '');
  }).filter(Boolean);
  if (!domains.length) {
    throw matneoClientError_(
      'Konfigurasi domain MATNEO 2.0 belum tersedia.',
      'ALLOWED_DOMAINS_NOT_CONFIGURED'
    );
  }
  return domains;
}

function getMatneoActiveEmail_() {
  const email = normalizeEmail_(Session.getActiveUser().getEmail());
  if (!email) {
    throw matneoClientError_(
      'Identitas Google Workspace tidak dapat diverifikasi. Akses ditolak.',
      'IDENTITY_UNVERIFIED'
    );
  }
  const domain = email.split('@')[1] || '';
  if (getMatneoAllowedDomains_().indexOf(domain) === -1) {
    throw matneoClientError_('Domain akun tidak diizinkan untuk MATNEO 2.0.', 'DOMAIN_DENIED');
  }
  return email;
}

function getMatneoUserByEmail_(email) {
  const rows = queryMatneoObjects_([
    'SELECT email, display_name, role, is_active,',
    '  can_view_full_nik, can_view_clinical_detail, can_view_cross_region',
    'FROM ' + getMatneoSecurityTablePath_('USERS'),
    'WHERE LOWER(email) = LOWER(@email)',
    'LIMIT 2'
  ].join('\n'), [toBQParam_('email', 'STRING', email)], {
    allowSecurity: true,
    maxRows: 2
  });
  if (rows.length > 1) {
    throw matneoClientError_('Konfigurasi akun ganda terdeteksi. Akses ditolak.', 'DUPLICATE_ACCOUNT');
  }
  return rows.length ? rows[0] : null;
}

function getMatneoUserScopes_(email) {
  return queryMatneoObjects_([
    'SELECT DISTINCT scope_type, scope_id, scope_label, is_verified',
    'FROM ' + getMatneoSecurityTablePath_('USER_SCOPES'),
    'WHERE LOWER(email) = LOWER(@email)',
    '  AND is_active IS TRUE',
    'ORDER BY scope_type, scope_label, scope_id'
  ].join('\n'), [toBQParam_('email', 'STRING', email)], {
    allowSecurity: true,
    maxRows: 500
  });
}

function matneoRolePermissions_(role) {
  const common = [
    MATNEO_PERMISSIONS_.VIEW_DASHBOARD,
    MATNEO_PERMISSIONS_.SEARCH_EPISODES,
    MATNEO_PERMISSIONS_.VIEW_EPISODE,
    MATNEO_PERMISSIONS_.VIEW_HIGH_RISK
  ];
  if (role === MATNEO_V2_ROLES.ADMIN) {
    return common.concat([
      MATNEO_PERMISSIONS_.VIEW_CLINICAL_DETAIL,
      MATNEO_PERMISSIONS_.VIEW_DATA_QUALITY,
      MATNEO_PERMISSIONS_.VIEW_REVIEW_QUEUE,
      MATNEO_PERMISSIONS_.MANAGE_USERS
    ]);
  }
  if (role === MATNEO_V2_ROLES.KABUPATEN) {
    return common.concat([
      MATNEO_PERMISSIONS_.VIEW_CLINICAL_DETAIL,
      MATNEO_PERMISSIONS_.VIEW_DATA_QUALITY
    ]);
  }
  if (role === MATNEO_V2_ROLES.REVIEWER) {
    return common.concat([
      MATNEO_PERMISSIONS_.VIEW_CLINICAL_DETAIL,
      MATNEO_PERMISSIONS_.VIEW_DATA_QUALITY,
      MATNEO_PERMISSIONS_.VIEW_REVIEW_QUEUE
    ]);
  }
  if (role === MATNEO_V2_ROLES.PUSKESMAS) return common.slice();
  if (role === MATNEO_V2_ROLES.BIDAN) return [
    MATNEO_PERMISSIONS_.VIEW_DASHBOARD,
    MATNEO_PERMISSIONS_.VIEW_EPISODE,
    MATNEO_PERMISSIONS_.VIEW_HIGH_RISK
  ];
  return [];
}

function requireMatneoActor_(permission, options) {
  return requireMatneoRegisteredActor_(getMatneoActiveEmail_(), permission, options);
}

/** The LBR web app uses its existing password session as the user identity. */
function requireMatneoSessionActor_(token, permission, options) {
  const signedIn = requireSession_(token);
  const email = normalizeEmail_(signedIn.email);
  if (!email) {
    throw matneoClientError_('Identitas login aplikasi tidak tersedia.', 'SESSION_IDENTITY_UNVERIFIED');
  }
  if (getMatneoAllowedDomains_().indexOf(email.split('@')[1] || '') === -1) {
    throw matneoClientError_('Domain akun login tidak diizinkan untuk MATNEO 2.0.', 'DOMAIN_DENIED');
  }
  return {
    signedIn: signedIn,
    actor: requireMatneoRegisteredActor_(email, permission, options)
  };
}

function requireMatneoRegisteredActor_(email, permission, options) {
  const user = getMatneoUserByEmail_(email);
  if (!user || user.is_active !== true) {
    throw matneoClientError_('Akun tidak terdaftar atau tidak aktif.', 'ACCOUNT_DENIED');
  }
  const role = String(user.role || '').toLowerCase();
  if (Object.keys(MATNEO_V2_ROLES).map(function(key) {
    return MATNEO_V2_ROLES[key];
  }).indexOf(role) === -1) {
    throw matneoClientError_('Peran akun MATNEO 2.0 tidak valid.', 'ROLE_INVALID');
  }
  const permissions = matneoRolePermissions_(role);
  if (permission && permissions.indexOf(permission) === -1) {
    throw matneoClientError_('Akun tidak memiliki izin untuk operasi ini.', 'PERMISSION_DENIED');
  }
  const scopes = getMatneoUserScopes_(email);
  if (role === MATNEO_V2_ROLES.PUSKESMAS && MATNEO_V2_CONFIG.SECURITY.PUSKESMAS_SCOPE_ENABLED !== true &&
      !(options && options.allowLbrPuskesmas === true)) {
    throw matneoClientError_(
      'Akses Puskesmas belum diaktifkan karena mapping wilayah terverifikasi belum tersedia.',
      'VERIFIED_SCOPE_MODEL_REQUIRED'
    );
  }
  if (role === MATNEO_V2_ROLES.PUSKESMAS && !scopes.some(function(scope) {
    return scope.scope_type === 'PUSKESMAS' && scope.is_verified === true;
  })) {
    throw matneoClientError_('Cakupan Puskesmas terverifikasi tidak ditemukan.', 'VERIFIED_SCOPE_REQUIRED');
  }
  return {
    email: email,
    displayName: user.display_name || email,
    role: role,
    permissions: permissions,
    scopes: scopes,
    canViewFullNik: user.can_view_full_nik === true,
    canViewClinicalDetail: user.can_view_clinical_detail === true,
    canViewCrossRegion: user.can_view_cross_region === true
  };
}

function requireMatneoClinicalDetail_(actor) {
  if (!actor.canViewClinicalDetail) {
    throw matneoClientError_('Akun tidak memiliki izin untuk detail klinis.', 'CLINICAL_DETAIL_DENIED');
  }
}

function assertMatneoGeographicScope_(actor) {
  if (actor.role === MATNEO_V2_ROLES.ADMIN || actor.role === MATNEO_V2_ROLES.KABUPATEN) return;
  if (actor.role === MATNEO_V2_ROLES.REVIEWER && actor.canViewCrossRegion) return;
  throw matneoClientError_(
    'Cakupan wilayah terverifikasi dan filter baris belum dapat diterapkan untuk akun ini.',
    'GEOGRAPHIC_SCOPE_DENIED'
  );
}

function publicMatneoActor_(actor) {
  return {
    email: actor.email,
    displayName: actor.displayName,
    role: actor.role,
    permissions: actor.permissions.slice(),
    canViewFullNik: actor.canViewFullNik,
    canViewClinicalDetail: actor.canViewClinicalDetail,
    scopeLabels: actor.scopes.filter(function(scope) {
      return scope.is_verified === true;
    }).map(function(scope) {
      return { type: scope.scope_type, id: scope.scope_id, label: scope.scope_label };
    })
  };
}

function logMatneoAccess_(actor, action, subjectType, subjectKey, metadata) {
  const safeMetadata = metadata || {};
  console.info(JSON.stringify({
    severity: 'INFO',
    component: 'matneo_v2_access',
    actor: actor.email,
    role: actor.role,
    action: action,
    subject_type: subjectType || null,
    subject_key_hash: subjectKey ? hashText_(String(subjectKey)).slice(0, 24) : null,
    result_count: safeMetadata.resultCount == null ? null : safeMetadata.resultCount,
    timestamp: new Date().toISOString()
  }));
}

function getMatneoBootstrap() {
  return runMatneoOperation_('getMatneoBootstrap', function() {
    const actor = requireMatneoActor_();
    return {
      appTitle: MATNEO_V2_CONFIG.APP_TITLE,
      appVersion: MATNEO_V2_CONFIG.APP_VERSION,
      dateFilterBasis: MATNEO_V2_CONFIG.DATE_FILTER_BASIS,
      puskesmasScopeEnabled: MATNEO_V2_CONFIG.SECURITY.PUSKESMAS_SCOPE_ENABLED,
      user: publicMatneoActor_(actor)
    };
  });
}
