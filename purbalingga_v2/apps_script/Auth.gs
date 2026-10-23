function requireAuthorizedUser_(requiredPermissions) {
  const email = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
  if (!email) throw new Error('Akses ditolak: identitas Google Workspace tidak tersedia.');

  const cfg = getRuntimeConfig_();
  if (!cfg.allowedDomains.length) throw new Error('Akses ditolak: MATNEO_ALLOWED_DOMAINS belum dikonfigurasi.');
  const domain = email.split('@')[1] || '';
  if (cfg.allowedDomains.indexOf(domain) < 0) throw new Error('Akses ditolak untuk domain akun ini.');

  const sql = 'SELECT email, display_name, UPPER(role) AS role, facility_scopes, village_scopes, permissions ' +
    'FROM ' + appTable_(MATNEO_CONFIG.USERS_TABLE) + ' ' +
    'WHERE LOWER(email)=@email AND is_active IS TRUE QUALIFY ROW_NUMBER() OVER(ORDER BY updated_at DESC)=1';
  const rows = queryRows_(sql, [bqScalarParam_('email', 'STRING', email)], { maxResults: 1 });
  if (!rows.length) throw new Error('Akses ditolak: akun belum terdaftar atau tidak aktif.');
  const user = rows[0];
  if (Object.keys(MATNEO_ROLES).map(function(key) { return MATNEO_ROLES[key]; }).indexOf(user.role) < 0) {
    throw new Error('Akses ditolak: peran akun tidak valid.');
  }
  user.facility_scopes = user.facility_scopes || [];
  user.village_scopes = user.village_scopes || [];
  user.permissions = user.permissions || [];

  (requiredPermissions || []).forEach(function(permission) {
    if (user.role !== MATNEO_ROLES.ADMIN && user.permissions.indexOf(permission) < 0) {
      throw new Error('Akses ditolak: izin ' + permission + ' diperlukan.');
    }
  });
  return user;
}

function addAuthorizationScope_(user, alias, clauses, params) {
  const prefix = alias ? alias + '.' : '';
  if (user.role === MATNEO_ROLES.PUSKESMAS && !user.facility_scopes.length) {
    throw new Error('Akses ditolak: cakupan Puskesmas belum ditetapkan.');
  }
  if (user.role === MATNEO_ROLES.PUSKESMAS || (user.role === MATNEO_ROLES.REVIEWER && user.facility_scopes.length)) {
    clauses.push(prefix + 'faskes_anc IN UNNEST(@authorized_facilities)');
    params.push(bqArrayParam_('authorized_facilities', 'STRING', user.facility_scopes));
  }
  if (user.village_scopes.length) {
    clauses.push(prefix + 'desakel IN UNNEST(@authorized_villages)');
    params.push(bqArrayParam_('authorized_villages', 'STRING', user.village_scopes));
  }
}

function canViewFullNik_(user) {
  return user.role === MATNEO_ROLES.ADMIN || user.permissions.indexOf('VIEW_FULL_NIK') >= 0;
}

function maskNik_(nik) {
  const value = String(nik || '').replace(/\D/g, '');
  if (!value) return '—';
  if (value.length <= 8) return value.slice(0, 2) + '••••' + value.slice(-2);
  return value.slice(0, 4) + '••••••••' + value.slice(-4);
}

