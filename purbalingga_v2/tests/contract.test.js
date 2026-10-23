const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.resolve(__dirname, '..');
const appDir = path.join(root, 'apps_script');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const gsFiles = fs.readdirSync(appDir).filter(file => file.endsWith('.gs')).sort();
const htmlFiles = fs.readdirSync(appDir).filter(file => file.endsWith('.html')).sort();
const sqlFiles = fs.readdirSync(path.join(root, 'sql')).filter(file => file.endsWith('.sql')).sort();

assert(gsFiles.length >= 10, 'Backend harus tetap modular.');
assert(htmlFiles.length >= 5, 'Frontend harus tetap modular.');

for (const file of gsFiles) {
  new vm.Script(fs.readFileSync(path.join(appDir, file), 'utf8'), { filename: file });
}
for (const file of htmlFiles.filter(file => file !== 'Index.html' && file !== 'Styles.html')) {
  const source = fs.readFileSync(path.join(appDir, file), 'utf8').replace(/^\s*<script>/, '').replace(/<\/script>\s*$/, '');
  new vm.Script(source, { filename: file });
}

const allGs = gsFiles.map(file => fs.readFileSync(path.join(appDir, file), 'utf8')).join('\n');
const allHtml = htmlFiles.map(file => fs.readFileSync(path.join(appDir, file), 'utf8')).join('\n');
const allSql = sqlFiles.map(file => fs.readFileSync(path.join(root, 'sql', file), 'utf8')).join('\n');

assert(allGs.includes('parameterMode: \'NAMED\''), 'BigQuery harus memakai named parameters.');
assert(allGs.includes('addAuthorizationScope_'), 'Scope fasilitas backend wajib tersedia.');
assert(allGs.includes('is_auto_linked IS TRUE'), 'Timeline harus membatasi ANC auto-linked.');
assert(allGs.includes('linked_episode_key=@detail_episode'), 'Timeline harus memakai integration key episode.');
assert(allGs.includes('EXPORT_BNBA'), 'Ekspor harus memerlukan permission.');
assert(!allGs.includes('11928') && !allGs.includes('14293'), 'Baseline historis tidak boleh di-hardcode ke aplikasi.');
assert(allHtml.includes('Berpotensi masih hamil'), 'UI wajib memakai istilah Indonesia yang aman.');
assert(!allHtml.includes('CONFIRMED_ACTIVE'), 'UI tidak boleh mengklaim kehamilan aktif terkonfirmasi.');
assert(allSql.includes('MERGE `stellar-orb-451904-d9.maternal_high_risk.t_high_risk_daily_snapshot`'), 'Snapshot harus idempotent.');
assert(allSql.includes('COUNT(DISTINCT pregnancy_episode_id)'), 'SQL harus menjaga grain episode saat UNNEST.');
assert(allSql.includes('ASSERT'), 'QA BigQuery wajib menyediakan assertion.');

const manifest = JSON.parse(read('apps_script/appsscript.json'));
assert(manifest.runtimeVersion === 'V8');
assert(manifest.dependencies.enabledAdvancedServices.some(service => service.serviceId === 'bigquery'));

console.log(`OK: ${gsFiles.length} file backend, ${htmlFiles.length} file frontend, ${sqlFiles.length} file SQL.`);

