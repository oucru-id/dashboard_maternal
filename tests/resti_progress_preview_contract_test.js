const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = name => fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const props = {MATNEO_ALLOWED_DOMAINS:'example.org'};
let account = {email:'preview@example.org',role:'admin',is_active:true,can_view_clinical_detail:true};
let signedIn = {email:account.email,role:'admin'};
let registryScopes = [];
let captured;
let calls = 0;
let result;
const warnings=[];
// Lexical regression guard; this is not a replacement for a BigQuery dry run.
function assertSqlParens(sql) {
  let depth=0, quote='';
  for (let i=0;i<sql.length;i++) {
    const c=sql[i];
    if (quote) {
      if (c==='\\') { i++; continue; }
      if (c===quote) { if (sql[i+1]===quote) i++; else quote=''; }
      continue;
    }
    if (c==="'" || c=== '\"' || c==='`') quote=c;
    else if(c==='(') depth++;
    else if(c===')') { depth--; assert.ok(depth>=0,'Unexpected SQL close parenthesis'); }
  }
  assert.equal(quote,'','Unterminated SQL literal');
  assert.equal(depth,0,'Unbalanced SQL parentheses');
}
// Check generated explicit aliases and CTE names against GoogleSQL reserved
// words. SELECT AS STRUCT is a grammar construct, not an alias.
// Reference: cloud.google.com/bigquery/docs/reference/standard-sql/lexical
const reservedGoogleSql = new Set((
  'ALL AND ANY ARRAY AS ASC ASSERT_ROWS_MODIFIED AT BETWEEN BY CASE CAST COLLATE CONTAINS CREATE CROSS CUBE CURRENT DEFAULT DEFINE DESC DISTINCT ELSE END ENUM ESCAPE EXCEPT EXCLUDE EXISTS EXTRACT FALSE FETCH FOLLOWING FOR FROM FULL GRAPH_TABLE GROUP GROUPING GROUPS HASH HAVING IF IGNORE IN INNER INTERSECT INTERVAL INTO IS JOIN LATERAL LEFT LIKE LIMIT LOOKUP MERGE NATURAL NEW NO NOT NULL NULLS OF ON OR ORDER OUTER OVER PARTITION PRECEDING PROTO QUALIFY RANGE RECURSIVE RESPECT RIGHT ROLLUP ROWS SELECT SET SOME STRUCT TABLESAMPLE THEN TO TREAT TRUE UNBOUNDED UNION UNNEST USING WHEN WHERE WINDOW WITH WITHIN'
).split(' '));
function assertSqlIdentifiers(sql) {
  // Omit quoted literals and identifiers from the lexical scan.
  const flat = sql.replace(/'(?:\\.|''|[^'])*'|"(?:\\.|""|[^"])*"|`[^`]*`/g,' ');
  const cleaned = flat.replace(/\bSELECT\s+AS\s+STRUCT\b/gi,'SELECT');
  for (const [,alias] of cleaned.matchAll(/\bAS\s+([A-Za-z_][A-Za-z0-9_]*)\b/gi)) {
    assert.ok(!reservedGoogleSql.has(alias.toUpperCase()),'Reserved SQL alias: '+alias);
  }
  for (const [,cte] of cleaned.matchAll(/(?:\bWITH|,)\s*([A-Za-z_][A-Za-z0-9_]*)\s+AS\s*\(/gi)) {
    assert.ok(!reservedGoogleSql.has(cte.toUpperCase()),'Reserved SQL CTE: '+cte);
  }
}
const ctx = vm.createContext({
  console:{info:()=>{},error:()=>{},warn:msg=>warnings.push(JSON.parse(msg))},
  PropertiesService:{getScriptProperties:()=>({getProperty:key=>props[key]})},
  normalizeEmail_:v=>String(v||'').trim().toLowerCase(),
  requireSession_:token=>{if(token!=='mock')throw Error('Expired session');return signedIn;},
  toBQParam_:(name,type,value)=>({name,type,value}),
  queryObjects_:(sql,params,opts)=>{
    if(sql.includes('matneo_app_security.users')) {
      assert.equal(params.find(p=>p.name==='email').value,signedIn.email);
      return [account];
    }
    if(sql.includes('matneo_app_security.user_scopes')) {
      assert.match(sql,/is_active IS TRUE/);
      return registryScopes.filter(s=>s.is_active===true);
    }
    assertSqlParens(sql);
    assertSqlIdentifiers(sql);
    calls++;captured={sql,params,opts};return [result];
  }
});
['Config.gs','MatneoServiceHelpers.gs','MatneoQueryPolicy.gs','MatneoAuthorizationService.gs',
 'MatneoHighRiskDashboardService.gs','MatneoRestiProgressPreviewService.gs'].forEach(name=>vm.runInContext(source(name),ctx));
const query = (filters={},page=1,size=50)=>ctx.getLbrRestiProgressPreview('mock',filters,page,size);
const allowed = ()=>ctx.getLbrRestiProgressAccess('mock').allowed;
const role = (value,scopes=[],legacyRole=value==='admin'?'admin':'matneo_scoped')=>{
  account={email:'preview@example.org',role:value,is_active:true,can_view_clinical_detail:value==='admin',can_view_cross_region:false};
  signedIn={email:account.email,role:legacyRole};
  registryScopes=scopes;
};
const pkmScope=(name,verified=true,active=true)=>({scope_type:'PUSKESMAS',scope_id:name,is_verified:verified,is_active:active});
const bidanScope=(puskesmas,desa,nama_bidan,verified=true,active=true)=>({scope_type:'BIDAN_DESA',scope_id:JSON.stringify({puskesmas,desa,nama_bidan}),is_verified:verified,is_active:active});
assert.equal(allowed(),false);
assert.throws(()=>query(),/belum diizinkan/);
props.LBR_RESTI_PROGRESS_DEV_PREVIEW='true';
props.LBR_RESTI_PROGRESS_PREVIEW_EMAILS='other@example.org';
assert.throws(()=>query(),/belum diizinkan/);
props.LBR_RESTI_PROGRESS_PREVIEW_EMAILS='preview@example.org';
assert.equal(allowed(),true);
account.can_view_clinical_detail=false;
assert.throws(()=>query(),/belum diizinkan/);
account.can_view_clinical_detail=true;
for (const [r,scopes] of [['kabupaten',[]],['puskesmas',[pkmScope('GERUNG')]],['bidan',[bidanScope('GERUNG','A','Bidan A')]],['reviewer',[]]]) {
 role(r,scopes);assert.throws(()=>query(),/belum diizinkan|Peran tidak diizinkan/);
}
role('admin');
assert.equal(calls,0);
assert.throws(()=>query({color:'invalid'}),/Warna tidak valid/);
assert.throws(()=>query({scope:'invalid'}),/Status pemantauan tidak valid/);
const valid={source_factor_count:100,unique_factor_count:100,mapped_factor_count:100,scoped_factor_count:100,scoped_unique_factor_count:100,
 run_count:1,display_violations:0,snapshot:{publication_status:'CANDIDATE_ONLY_NOT_PUBLISHED'},summary:{},result_rows:[],facilities:[],factors:[],total:0,total_episodes:0};
result=valid;
const pkm="X' OR 1=1 --";
const out=query({puskesmas:pkm,scope:'01_KANDIDAT_AKTIF_SEBELUM_HPL'},2,200);
assert.equal(out.pageSize,50);
assert.equal(out.page,2);
assert.equal(out.scopeMode,'KABUPATEN');
assert.equal(captured.params.find(p=>p.name==='pr_offset').value,50);
assert.equal(captured.params.find(p=>p.name==='pr_pkm').value,pkm);
assert.ok(!captured.sql.includes(pkm));
assert.match(captured.sql,/LIMIT @pr_limit OFFSET @pr_offset/);
assert.match(captured.sql,/OFFSET @pr_offset\) AS result_rows$/);
assert.throws(()=>assertSqlIdentifiers(captured.sql.replace(/AS result_rows$/,'AS rows')),/Reserved SQL alias: rows/);
assert.ok(Array.isArray(out.rows));
assert.equal(Object.hasOwn(out,'result_rows'),false);
// Non-empty BigQuery array maps to the existing browser-facing rows field.
result={...valid,total:1,total_episodes:1,result_rows:[{factor_code:'ANEMIA'}]};
const populated=query();
assert.equal(populated.rows.length,1);
assert.equal(populated.rows[0].factor_code,'ANEMIA');
assert.equal(Object.hasOwn(populated,'result_rows'),false);
result=valid;

assert.match(captured.sql,/GROUP BY puskesmas/);
assert.match(captured.sql,/ANY_VALUE\(candidate_latest_anc\) AS latest_anc/);
// Reproduce the exact live failure: COUNTIF's outer close was missing
// immediately before FROM progress in the display-violation scalar subquery.
assert.match(captured.sql,/SOURCE_REVIEW_ONLY'\)\)\)\s+FROM progress\) AS display_violations/);
const broken=captured.sql.replace("SOURCE_REVIEW_ONLY')))","SOURCE_REVIEW_ONLY'))");
assert.notEqual(broken,captured.sql);
assert.throws(()=>assertSqlParens(broken),/Unbalanced SQL parentheses/);

// Same canonical labels feed SQL grouping, rows, and bound filters.
for (const name of ['GUNUNGSARI','LINGSAR','MENINTING','SEKOTONG']) {
  const alias = 'Puskesmas ' + name.toLowerCase();
  query({puskesmas:alias});
  assert.equal(captured.params.find(p=>p.name==='pr_pkm').value,name);
  assert.ok(captured.sql.includes("WHEN 'PUSKESMAS "+name+"' THEN '"+name+"'"));
  assert.equal(ctx.lbrRestiProgressPkmLabel_(name),name);
}
assert.equal(ctx.lbrRestiProgressPkmLabel_('BELUM TERPETAKAN'),'BELUM TERPETAKAN');
assert.equal(ctx.lbrRestiProgressPkmLabel_('Puskesmas UNKNOWN'),'Puskesmas UNKNOWN');
assert.equal(ctx.lbrRestiProgressPkmLabel_(''),'');
assert.match(captured.sql,/ELSE COALESCE\(NULLIF\(TRIM\(/);
assert.match(captured.sql,/REPEAT\('\*'/);
assert.equal(captured.opts.maxRows,1);
assert.equal(captured.opts.useQueryCache,false);
const candidate='SELECT * FROM `spheres-lombok-barat.matneo_matching.v_anc_resti_progress_dashboard_candidate_g22`';
assert.throws(()=>ctx.assertMatneoReadOnlySql_(candidate),/tidak diizinkan/);
assert.equal(ctx.assertMatneoReadOnlySql_(candidate,{allowRestiProgressPreview:true}),candidate);
assert.throws(()=>ctx.assertMatneoReadOnlySql_('SELECT * FROM `spheres-lombok-barat.matneo_matching.t_high_risk_maternal_longitudinal_hr04_candidate_archive_v1`',{allowRestiProgressPreview:true}),/tidak diizinkan/);
for(const invalid of [{source_factor_count:0},{unique_factor_count:1},{mapped_factor_count:99},{scoped_factor_count:99,scoped_unique_factor_count:99},
 {run_count:2},{display_violations:1},{snapshot:{publication_status:'PUBLISHED'}}]) {
 result={...valid,...invalid};assert.throws(()=>query(),/belum memenuhi/);
 assert.ok(warnings.at(-1).checks.length);
 assert.deepEqual(Object.keys(warnings.at(-1)).sort(),['checks','component','operation','severity']);
}
// Regional accounts cannot enter without a separate deployment setting.
role('puskesmas',[pkmScope('GERUNG')]);
result={...valid,scoped_factor_count:2,scoped_unique_factor_count:2};
assert.equal(allowed(),false);
props.LBR_RESTI_PROGRESS_SCOPED_MODE='ALLOWLIST';
props.LBR_RESTI_PROGRESS_PREVIEW_EMAILS='other@example.org';
assert.equal(allowed(),false);
assert.throws(()=>query(),/belum diizinkan/);
props.LBR_RESTI_PROGRESS_PREVIEW_EMAILS='preview@example.org';
assert.equal(allowed(),true);
const regional=query({puskesmas:'NARMADA',desa:'Other Village',scope:'01_KANDIDAT_AKTIF_SEBELUM_HPL'});
assert.equal(regional.scopeMode,'PUSKESMAS');
assert.equal(regional.total,0);
assert.equal(captured.params.find(p=>p.name==='pr_pkm').value,'NARMADA');
assert.equal(captured.params.find(p=>p.name==='lbr_facility_0').value,'GERUNG');
assert.match(captured.sql,/d\.puskesmas_penanggung_jawab = @lbr_facility_0/);
assert.match(captured.sql,/mapping_qa_status = '04_MULTIPLE_BIDAN'/);
assert.match(captured.sql,/puskesmas_mapping_status = 'MATCHED_PUSKESMAS_NAME'/);
assert.match(captured.sql,/d\.puskesmas_penanggung_jawab IS NULL OR d\.puskesmas_penanggung_jawab IN \(@lbr_facility_0\)/);
assert.match(captured.sql,/FROM progress p JOIN geo g USING\(pregnancy_episode_id\)/);
assert.match(captured.sql,/FROM scope_rows GROUP BY puskesmas/);
assert.match(captured.sql,/FROM selected ORDER BY puskesmas/);
assert.match(captured.sql,/\(SELECT MAX\(last_anc_date\) FROM joined\) AS latest_anc/);
assert.doesNotMatch(captured.sql,/ANY_VALUE\(candidate_latest_anc\) AS latest_anc/);
for(const key of ['source_factor_count','mapped_factor_count','scoped_factor_count','scoped_unique_factor_count']) assert.equal(Object.hasOwn(regional,key),false);
// Geographic filters can only narrow the scoped join, not select a new scope.
assert.match(captured.sql,/FROM scope_rows WHERE \(@pr_pkm='' OR puskesmas=@pr_pkm\)/);
const pkmSQL=captured;
for(const invalid of [{scoped_factor_count:101,scoped_unique_factor_count:101},{scoped_unique_factor_count:1},{mapped_factor_count:98},{total:3},{total:1,total_episodes:2}]) {
 result={...valid,scoped_factor_count:2,scoped_unique_factor_count:2,...invalid};assert.throws(()=>query(),/belum memenuhi/);
}
// Zero cases is a successful empty view, not an integrity failure or fallback.
result={...valid,scoped_factor_count:0,scoped_unique_factor_count:0};
assert.equal(query().total,0);
role('bidan',[bidanScope('GERUNG','Desa A','Bidan A')]);
result={...valid,scoped_factor_count:1,scoped_unique_factor_count:1};
assert.equal(query({puskesmas:'NARMADA',bidan:'OTHER'}).scopeMode,'BIDAN_DESA');
assert.equal(captured.params.find(p=>p.name==='lbr_bidan_0_p').value,'GERUNG');
assert.equal(captured.params.find(p=>p.name==='lbr_bidan_0_d').value,'Desa A');
assert.equal(captured.params.find(p=>p.name==='lbr_bidan_0_b').value,'Bidan A');
assert.match(captured.sql,/d\.bidan_assignment_valid_flag IS TRUE/);
assert.match(captured.sql,/d\.puskesmas_penanggung_jawab = @lbr_bidan_0_p AND d\.desa_penanggung_jawab = @lbr_bidan_0_d AND d\.nama_bidan_penanggung_jawab = @lbr_bidan_0_b/);
const bidanSQL=captured;
// Opt-in all verified is still restricted to scoped roles and active registry.
props.LBR_RESTI_PROGRESS_SCOPED_MODE='ALL_VERIFIED';
props.LBR_RESTI_PROGRESS_PREVIEW_EMAILS='';
assert.equal(allowed(),true);
role('admin');assert.equal(allowed(),false);
role('kabupaten');assert.equal(allowed(),false);
role('puskesmas',[pkmScope('GERUNG'),pkmScope('LINGSAR',false),pkmScope('NARMADA',true,false),bidanScope('SEKOTONG','X','Y')]);
assert.equal(allowed(),true);
query();
assert.equal(captured.params.filter(p=>/^lbr_facility_\d+$/.test(p.name)).map(p=>p.value).join(','),'GERUNG');
const beforeDenied=calls;
for(const scopes of [[],[pkmScope('GERUNG',false)],[pkmScope('GERUNG',true,false)]]) {
 role('puskesmas',scopes);assert.throws(()=>query(),/terverifikasi/);
}
role('bidan',[]);assert.equal(allowed(),false);assert.throws(()=>query(),/belum diizinkan/);
role('bidan',[{scope_type:'BIDAN_DESA',scope_id:'broken',is_verified:true,is_active:true}]);
assert.throws(()=>query(),/Scope bidan desa tidak valid/);
role('bidan',[bidanScope('GERUNG','Desa A','Bidan A')],'user');
assert.throws(()=>query(),/login MATNEO 2.0 terbatas/);
role('bidan',[bidanScope('GERUNG','Desa A','Bidan A')]);account.is_active=false;
assert.throws(()=>query(),/tidak aktif/);
role('puskesmas',[pkmScope('GERUNG')]);signedIn.email='outside@outside.org';
assert.throws(()=>query(),/Domain akun login/);
role('puskesmas',[pkmScope('GERUNG')]);assert.throws(()=>ctx.getLbrRestiProgressPreview('expired',{},1,50));
props.LBR_RESTI_PROGRESS_DEV_PREVIEW='false';assert.equal(allowed(),false);assert.throws(()=>query(),/belum diizinkan/);
assert.equal(calls,beforeDenied);

// Exercise the actual generated geographic WHERE in a local SQL fixture
// where Node provides SQLite. Only dialect-specific RE2 literals are adapted.
// BigQuery execution and IAM still need deployment smoke tests.
let sqlite;
try {sqlite=require('node:sqlite');} catch (_) {}
if(sqlite) {
 const db=new sqlite.DatabaseSync(':memory:');
 db.function('REGEXP_REPLACE',(v,p,r)=>String(v??'').replace(new RegExp(p,'g'),r));
 db.exec(`CREATE TABLE geo(id INT, puskesmas_penanggung_jawab TEXT, desa_penanggung_jawab TEXT, nama_bidan_penanggung_jawab TEXT,
 bidan_assignment_valid_flag INT, mapping_qa_status TEXT, puskesmas_mapping_status TEXT,puskesmas_group_candidate TEXT);
 INSERT INTO geo VALUES
 (1,'GERUNG','Desa A','Bidan A',1,'OK','MATCHED_PUSKESMAS_NAME','GERUNG'),
 (2,'GERUNG','Desa A','Bidan B',1,'OK','MATCHED_PUSKESMAS_NAME','GERUNG'),
 (3,'GERUNG','Desa B','Bidan A',1,'OK','MATCHED_PUSKESMAS_NAME','GERUNG'),
 (4,'NARMADA','Desa A','Bidan A',1,'OK','MATCHED_PUSKESMAS_NAME','NARMADA'),
 (5,NULL,NULL,NULL,0,'04_MULTIPLE_BIDAN','MATCHED_PUSKESMAS_NAME','Puskesmas Gerung'),
 (6,NULL,NULL,NULL,0,'04_MULTIPLE_BIDAN','MATCHED_PUSKESMAS_NAME','NARMADA'),
 (7,NULL,NULL,NULL,0,'04_MULTIPLE_BIDAN','UNMATCHED','GERUNG'),
 (8,NULL,NULL,NULL,0,'02_NO_ROSTER_MATCH','MATCHED_PUSKESMAS_NAME','GERUNG'),
 (9,'NARMADA','Desa A','Bidan A',0,'04_MULTIPLE_BIDAN','MATCHED_PUSKESMAS_NAME','GERUNG'),
 (10,'GERUNG','Desa A','Bidan A',0,'OK','MATCHED_PUSKESMAS_NAME','GERUNG'),
 (11,NULL,NULL,NULL,0,'UNKNOWN','UNKNOWN',NULL);`);
 const actualGeo=(capturedQuery)=>{
  let predicate=capturedQuery.sql.split(' d WHERE ')[1].split(' QUALIFY ')[0];
  predicate=predicate.replace(/\br'/g,"'");
  const bindings=Object.fromEntries(capturedQuery.params.filter(p=>p.name.startsWith('lbr_')).map(p=>[p.name,p.value]));
  return db.prepare('SELECT id FROM geo d WHERE '+predicate+' ORDER BY id').all(bindings).map(r=>r.id);
 };
 assert.deepEqual(actualGeo(pkmSQL),[1,2,3,5,10]);
 assert.deepEqual(actualGeo(bidanSQL),[1]);
 db.close();
 console.log('RESTI_SCOPE_SQL_FIXTURE_OK exact-assignment cross-facility cross-village multiple-bidan contradictory-fallback unresolved');
}
const markup=source('PageLbrTable.html'), script=source('ScriptsLbrRestiProgress.html');
new Function(script.replace('<script>','').replace('</script>',''));
for (const [,id] of script.matchAll(/rpEl\('([^']+)'\)/g)) assert.ok(markup.includes('id="'+id+'"'),id);
assert.match(source('ScriptsLbrTable.html'),/resetLbrRestiProgress\(\)/);
assert.match(script,/token!==AppState.token/);
assert.match(script,/textContent/);
assert.ok(!script.includes('innerHTML'));
assert.match(script,/ANC terbaru dalam cakupan/);
assert.match(source('index.html'),/include\('ScriptsLbrRestiProgress'\)/);
console.log('RESTI_PROGRESS_PREVIEW_CONTRACT_OK access=admin+verified-regional role-gates scope=server no-global-counts pagination=50 failures=closed');
