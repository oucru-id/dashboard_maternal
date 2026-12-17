const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'MatneoAccessAdminService.gs'), 'utf8');
new vm.Script(source);
let allowed = true;
let legacy = { email: 'heri@example.org', nama: 'Heri', role: 'matneo_scoped', is_active: true };
let registry = { email: legacy.email, role: 'puskesmas', is_active: true,
  can_view_full_nik: false, can_view_clinical_detail: false, can_view_cross_region: false };
let scopes = [{ scope_type: 'PUSKESMAS', scope_id: 'BANYUMULEK',
  scope_label: 'BANYUMULEK', is_verified: true, is_active: true }];
let sourceMatches = 1;
const writes = [];
const reads = [];
const context = vm.createContext({
  console, JSON,
  ROLES: { MATNEO_SCOPED: 'matneo_scoped' },
  MATNEO_V2_ROLES: { PUSKESMAS: 'puskesmas', BIDAN: 'bidan' },
  requireAdminSession_: () => {
    if (!allowed) throw Error('Hanya admin');
    return { email: 'admin@example.org', role: 'admin' };
  },
  normalizeEmail_: (value) => String(value || '').trim().toLowerCase(),
  validateEmail_: (value) => /@/.test(value),
  getUserRecordByEmail_: () => legacy,
  getMatneoAllowedDomains_: () => ['example.org'],
  normalizeMatneoText_: (value, label, limit) => {
    const text = String(value || '').trim();
    if (text.length > limit) throw Error(label);
    return text || null;
  },
  matneoClientError_: (message, code) => Object.assign(Error(message), { code, clientSafe: true }),
  runMatneoOperation_: (_operation, callback) => callback(),
  getMatneoUserByEmail_: () => registry,
  getMatneoSecurityTablePath_: (key) => '`project.matneo_app_security.' +
    (key === 'USERS' ? 'users' : 'user_scopes') + '`',
  getMatneoTablePath_: (key) => '`project.matneo_matching.' +
    (key === 'BIDAN_SUMMARY' ? 'v_bidan_summary' : 'v_bnba') + '`',
  toBQParam_: (name, type, value) => ({ name, type, value }),
  hashText_: (value) => 'hash:' + value,
  queryMatneoObjects_: (sql, params) => {
    reads.push({ sql, params });
    if (sql.includes('user_scopes')) return scopes;
    if (sql.includes('SELECT role, is_active, can_view_full_nik')) return registry ? [registry] : [];
    if (sql.includes('COUNT(*) AS matches')) return [{ matches: sourceMatches }];
    if (sql.includes('SELECT puskesmas FROM (')) return [{ puskesmas: 'BANYUMULEK' }];
    if (sql.includes('SELECT DISTINCT puskesmas, desa, nama_bidan')) return [
      { puskesmas: 'BANYUMULEK', desa: 'DESA A', nama_bidan: 'BIDAN A' }
    ];
    return [];
  },
  runQuery_: (sql, params) => {
    writes.push({ sql, params });
    const values = Object.fromEntries(params.map((item) => [item.name, item.value]));
    registry = registry || { email: values.target_email, role: values.role };
    registry.is_active = values.is_active;
    registry.can_view_full_nik = values.full_nik;
    if (sql.includes('INSERT INTO')) {
      scopes = [{ scope_type: values.scope_type, scope_id: values.scope_id,
        scope_label: values.scope_label, is_verified: true, is_active: true }];
    }
    return {};
  },
  logMatneoAccess_: () => {}
});
vm.runInContext(source, context);

allowed = false;
assert.throws(() => context.getMatneoAccessAdmin('token', legacy.email), /Hanya admin/);
assert.throws(() => context.saveMatneoAccessAdmin('token', legacy.email, {}), /Hanya admin/);
allowed = true;
const settings = context.getMatneoAccessAdmin('token', legacy.email);
assert.equal(settings.registry.canViewFullNik, false);
assert.equal(settings.activeScopes.length, 1);
assert.equal(settings.facilities[0], 'BANYUMULEK');
assert.equal(settings.assignments[0].nama_bidan, 'BIDAN A');
assert(reads.every((item) => /^SELECT\b/.test(item.sql.trim())));

const puskesmasGrant = { role: 'puskesmas', puskesmas: 'BANYUMULEK',
  verified: true, isActive: true, canViewFullNik: true };
assert.throws(() => context.saveMatneoAccessAdmin('token', legacy.email,
  { ...puskesmasGrant, verified: false }), /mengonfirmasi/);
assert.throws(() => context.saveMatneoAccessAdmin('token', legacy.email,
  { ...puskesmasGrant, puskesmas: 'TEMPAT LAIN' }), /scope lama berbeda/);
assert.equal(writes.length, 0);
context.saveMatneoAccessAdmin('token', legacy.email, puskesmasGrant);
assert.equal(registry.can_view_full_nik, true);
assert.match(writes[0].sql, /^UPDATE `project\.matneo_app_security\.users`/);
assert.doesNotMatch(writes[0].sql, /can_view_clinical_detail\s*=/);
assert.doesNotMatch(writes[0].sql, /can_view_cross_region\s*=/);

legacy = { email: 'bidan@example.org', nama: 'Bidan A', role: 'matneo_scoped', is_active: true };
registry = null;
scopes = [];
writes.length = 0;
sourceMatches = 0;
const bidanGrant = { role: 'bidan', puskesmas: 'BANYUMULEK', desa: 'DESA A',
  namaBidan: 'BIDAN A', verified: true, isActive: true, canViewFullNik: false };
assert.throws(() => context.saveMatneoAccessAdmin('token', legacy.email, bidanGrant),
  /tidak cocok tepat satu kali/);
assert.equal(writes.length, 0);
sourceMatches = 1;
context.saveMatneoAccessAdmin('token', legacy.email, bidanGrant);
assert.match(writes[0].sql, /BEGIN TRANSACTION/);
assert.match(writes[0].sql, /ROLLBACK TRANSACTION/);
assert.match(writes[0].sql, /can_view_clinical_detail, can_view_cross_region/);
assert.equal(scopes[0].scope_type, 'BIDAN_DESA');
assert.deepEqual(JSON.parse(scopes[0].scope_id), {
  puskesmas: 'BANYUMULEK', desa: 'DESA A', nama_bidan: 'BIDAN A'
});
assert(reads.some((item) => item.sql.includes('nama_bidan = @nama_bidan') &&
  item.params.some((param) => param.name === 'nama_bidan' && param.value === 'BIDAN A')));

legacy.is_active = false;
writes.length = 0;
assert.throws(() => context.saveMatneoAccessAdmin('token', legacy.email, bidanGrant),
  /Aktifkan akun login/);
assert.equal(writes.length, 0);

const page = fs.readFileSync(path.join(__dirname, '..', 'PageAdmin.html'), 'utf8');
for (const id of ['matneoAccessDialog', 'matneoAccessRole', 'matneoAccessFacility',
  'matneoBidanAssignment', 'matneoFullNik', 'matneoScopeVerified']) {
  assert(page.includes(`id="${id}"`));
}
console.log('MATNEO_ACCESS_ADMIN_CONTRACT_OK admin_only scope_verified full_nik_explicit');
