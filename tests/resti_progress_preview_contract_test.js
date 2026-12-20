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
assert.equal(captured.params.find(p=>p.name==='pr_scope').value,'');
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
assert.match(markup,/<select id="rpScope">\s*<option value="" selected>Semua kelompok<\/option>/);
// Reset must restore all baseline groups even after a user chose one group.
{
 const nodes=new Map();
 const element=()=>({value:'',textContent:'',replaceChildren(){},appendChild(){}});
 const document={addEventListener(){},createElement:element,getElementById(id){
   if(!nodes.has(id)) nodes.set(id,element()); return nodes.get(id);
 }};
 const ui=vm.createContext({document});
 vm.runInContext(script.replace('<script>','').replace('</script>',''),ui);
 document.getElementById('rpScope').value='01_KANDIDAT_AKTIF_SEBELUM_HPL';
 vm.runInContext('rpResetFilters()',ui);
 assert.equal(document.getElementById('rpScope').value,'');
 assert.equal(vm.runInContext('rpFilters().scope',ui),'');
}
for (const [,id] of script.matchAll(/rpEl\('([^']+)'\)/g)) assert.ok(markup.includes('id="'+id+'"'),id);
assert.match(source('ScriptsLbrTable.html'),/resetLbrRestiProgress\(\)/);
assert.match(script,/token!==AppState.token/);
assert.match(script,/textContent/);
assert.ok(!script.includes('innerHTML'));
assert.match(script,/ANC terbaru dalam cakupan/);
assert.match(source('index.html'),/include\('ScriptsLbrRestiProgress'\)/);
console.log('RESTI_PROGRESS_PREVIEW_CONTRACT_OK access=admin+verified-regional role-gates scope=server no-global-counts pagination=50 failures=closed');

// CSV export contract: same server-side scope, full filtered count (not 50),
// one candidate run, safe evidence flattening, no silent truncated output.
props.LBR_RESTI_PROGRESS_DEV_PREVIEW='true';
props.LBR_RESTI_PROGRESS_PREVIEW_EMAILS='preview@example.org';
props.LBR_RESTI_PROGRESS_SCOPED_MODE='ALL_VERIFIED';
ctx.Utilities={formatDate:()=> '2026-12-20 21:00:00'};
const runId='test-run-123';
const exportRows=Array.from({length:123},(_,i)=>({
 pregnancy_episode_id:'MATNEO_TEST_'+i,nama_ibu:i===0?'  =BAD("x")':'Mock, "Ibu" '+i,
 nik_display:'1234********5678',puskesmas:'GERUNG',desa:'Desa A',factor_code:'ANEMIA',
 hpht:'2026-06-01',first_positive_date:'2026-08-08',last_evidence_date:'2026-11-12',
 first_evidence_count:2,latest_evidence_count:1,
 first_positive_values:[
  {source_system:'EPUS',value_text:'Hb 9.2 g/dL',positive:true},
  {source_system:'SIGIZI',value_text:'Anemia ringan',positive:true,source_review_required:true}
 ],
 latest_values:[{source_system:'EPUS',value_text:'Hb 11.8 g/dL',negative:true}],
 evidence_presentation_color:'YELLOW',review_required:true,quality_label:'Review'
})).map(r=>({...r,display_first_date:r.first_positive_date,display_latest_date:r.last_evidence_date,
 display_first_count:r.first_evidence_count,display_latest_count:r.latest_evidence_count,
 display_first_values:r.first_positive_values,display_latest_values:r.latest_values}));
const expValid={...valid,source_factor_count:250,unique_factor_count:250,mapped_factor_count:250,scoped_factor_count:123,scoped_unique_factor_count:123,
 snapshot:{...valid.snapshot,candidate_run_id:runId,assessed_at:'1797771600',release_review_status:'HOLD_MANUAL_ADJUDICATION'},
 total:123,total_episodes:123,result_rows:exportRows};
const exp=(filters={puskesmas:'GERUNG'},run=runId,total=123,token='mock')=>ctx.getLbrRestiProgressExport(token,filters,run,total);
role('puskesmas',[pkmScope('GERUNG')]);
result=expValid;
const csvResult=exp();
assert.equal(csvResult.total,123);
assert.equal(csvResult.candidateRunId,runId);
assert.equal(Object.hasOwn(csvResult,'rows'),false);
assert.equal(csvResult.csv.trimEnd().split('\r\n').length,124);
assert.match(csvResult.csv,/"Hasil bukti awal","Sumber bukti awal"/);
assert.match(csvResult.csv,/"Hasil bukti terakhir","Sumber bukti terakhir"/);
assert.match(csvResult.csv,/EPUS · Hb 9\.2 g\/dL/);
assert.match(csvResult.csv,/SIGIZI · Anemia ringan · review sumber/);
assert.match(csvResult.csv,/EPUS \| SIGIZI/);
assert.match(csvResult.csv,/EPUS · Hb 11\.8 g\/dL/);
const expectedHeaders = [
 'Nama ibu','NIK','Puskesmas','Desa','Faktor risiko','HPHT','HPL',
 'Tanggal bukti awal positif','Hasil bukti awal','Sumber bukti awal',
 'Tanggal bukti terakhir','Hasil bukti terakhir','Sumber bukti terakhir',
 'Warna','ANC terakhir','Status kehamilan','Kelompok baseline','Episode kehamilan'
];
const parseLine = line => Array.from(line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g), m=>m[1].replace(/""/g,'"'));
assert.deepEqual(parseLine(csvResult.csv.split('\r\n')[0]),expectedHeaders);
for(const line of csvResult.csv.trimEnd().split('\r\n')) assert.equal(parseLine(line).length,18);
assert.equal(parseLine(csvResult.csv.split('\r\n')[1])[17],'MATNEO_TEST_0');
assert.equal(parseLine(csvResult.csv.split('\r\n')[1])[4],'Anemia terindikasi');
assert.match(captured.sql,/display_first_date,display_latest_date,display_first_values,display_latest_values/);
assert.doesNotMatch(csvResult.csv,/INDIKASI RISIKO|BUKTI NEGATIF|Nilai ukur tidak tersedia/);
assert.equal(csvResult.nikMasked,true);
assert.doesNotMatch(captured.sql,/CAST\(d\.nik AS STRING\) AS nik_display/);
assert.match(csvResult.csv,/1234\*\*\*\*\*\*\*\*5678/);
assert.match(csvResult.csv,/"'  =BAD\(""x""\)"/);
assert.match(csvResult.csv,/"Mock, ""Ibu"" 1"/);
assert.equal(captured.params.find(p=>p.name==='pr_offset').value,0);
assert.equal(captured.params.find(p=>p.name==='pr_limit').value,123);
assert.equal(captured.params.find(p=>p.name==='lbr_facility_0').value,'GERUNG');
assert.match(captured.sql,/ARRAY\(SELECT AS STRUCT pregnancy_episode_id,nama_ibu,nik_display/);
assert.match(captured.sql,/d\.puskesmas_penanggung_jawab = @lbr_facility_0/);
assert.match(captured.sql,/FROM scope_rows WHERE \(@pr_pkm='' OR puskesmas=@pr_pkm\)/);
assert.match(captured.sql,/AS result_rows$/);
const scopedExportSQL=captured;
for (const cell of ['=IMPORTXML("x","y")',' +1','\t@foo','\n-1','\uFEFF=1']) {
 assert.ok(ctx.lbrRestiCsvCell_(cell).startsWith('"\''),cell);
}
assert.equal(ctx.lbrRestiCsvCell_('Mawar, "A"'),'"Mawar, ""A"""');
assert.equal(ctx.lbrRestiCsvCell_(12.3),'"12.3"');
assert.throws(()=>exp({},runId,5001),/Maksimal 5.000/);
assert.throws(()=>exp({},'',123),/Tampilkan hasil filter/);
assert.throws(()=>exp({},runId,0),/Tampilkan hasil filter/);
assert.throws(()=>exp({},runId,123,'expired'));
for(const bad of [
 {...expValid,total:124},
 {...expValid,result_rows:exportRows.slice(0,122)},
 {...expValid,snapshot:{...expValid.snapshot,candidate_run_id:'new-run'}},
 {...expValid,result_rows:[...exportRows.slice(0,122),exportRows[0]]},
 {...expValid,display_violations:1},
 {...expValid,mapped_factor_count:249}
]) {result=bad;assert.throws(()=>exp(),/berubah|belum lulus|belum memenuhi/);}
result=expValid;
assert.throws(()=>exp({},'old-run',123),/Data berubah/);
role('puskesmas',[pkmScope('GERUNG',false)]);
assert.throws(()=>exp(),/belum diizinkan|terverifikasi/);
role('puskesmas',[pkmScope('GERUNG')]);
props.LBR_RESTI_PROGRESS_DEV_PREVIEW='false';
assert.throws(()=>exp(),/belum diizinkan/);
props.LBR_RESTI_PROGRESS_DEV_PREVIEW='true';
role('bidan',[bidanScope('GERUNG','Desa A','Bidan A')]);result=expValid;
assert.equal(exp().total,123);
assert.match(captured.sql,/d\.puskesmas_penanggung_jawab = @lbr_bidan_0_p AND d\.desa_penanggung_jawab = @lbr_bidan_0_d AND d\.nama_bidan_penanggung_jawab = @lbr_bidan_0_b/);
assert.equal(captured.params.find(p=>p.name==='lbr_bidan_0_d').value,'Desa A');
role('admin');result={...expValid,scoped_factor_count:250,scoped_unique_factor_count:250};
const beforeNoPkm=calls;
assert.throws(()=>exp({}),/Pilih satu Puskesmas/);
assert.equal(calls,beforeNoPkm);
assert.equal(exp().total,123);
// Full-NIK permission must come from the registry, for all authorized roles.
// Synthetic NIK includes leading zero and exceeds spreadsheet-safe precision.
const testNik='0123456789012345';
const fullRows=exportRows.map(r=>({...r,nik_display:testNik}));
for (const [r, scopes] of [
 ['admin',[]],['puskesmas',[pkmScope('GERUNG')]],['bidan',[bidanScope('GERUNG','Desa A','Bidan A')]]
]) {
 role(r,scopes); account.can_view_full_nik=true;
 result={...expValid,result_rows:fullRows,...(r==='admin'?{scoped_factor_count:250,scoped_unique_factor_count:250}:{})};
 const full=exp();
 assert.equal(full.nikMasked,false);
 assert.equal(parseLine(full.csv.split('\r\n')[1])[1],testNik);
 assert.match(captured.sql,/CAST\(d\.nik AS STRING\) AS nik_display/);
 if (r==='puskesmas') assert.match(captured.sql,/d\.puskesmas_penanggung_jawab = @lbr_facility_0/);
 if (r==='bidan') assert.match(captured.sql,/d\.nama_bidan_penanggung_jawab = @lbr_bidan_0_b/);
 // The paginated preview honors the same registry permission as export.
 result={...result,result_rows:fullRows.slice(0,50)};
 const fullPreview=query({puskesmas:'GERUNG'});
 assert.equal(fullPreview.nikMasked,false);
 assert.equal(fullPreview.rows[0].nik_display,testNik);
 assert.match(captured.sql,/CAST\(d\.nik AS STRING\) AS nik_display/);
 // Revoking the full-NIK permission takes effect on the next request.
 account.can_view_full_nik=false;
 result={...result,result_rows:exportRows};
 const masked=exp({puskesmas:'GERUNG',canViewFullNik:true});
 assert.equal(masked.nikMasked,true);
 assert.equal(parseLine(masked.csv.split('\r\n')[1])[1],'1234********5678');
 assert.doesNotMatch(captured.sql,/CAST\(d\.nik AS STRING\) AS nik_display/);
 result={...result,result_rows:exportRows.slice(0,50)};
 const maskedPreview=query({puskesmas:'GERUNG',canViewFullNik:true});
 assert.equal(maskedPreview.nikMasked,true);
 assert.equal(maskedPreview.rows[0].nik_display,'1234********5678');
 assert.doesNotMatch(captured.sql,/CAST\(d\.nik AS STRING\) AS nik_display/);
}
assert.match(ctx.lbrRestiCsvEvidence_([{source_system:'EPUS',positive:true}],3),/2 bukti lain/);
// Requesting outside the actor's geography cannot expand the SELECT, and
// a zero intersection cannot be exported as a nonempty file.
role('puskesmas',[pkmScope('GERUNG')]);
result={...expValid,total:0,total_episodes:0,result_rows:[]};
assert.throws(()=>exp({puskesmas:'NARMADA'}),/Data berubah/);
assert.equal(captured.params.find(p=>p.name==='pr_pkm').value,'NARMADA');
assert.equal(captured.params.find(p=>p.name==='lbr_facility_0').value,'GERUNG');
assert.match(script,/callServer\('getLbrRestiProgressExport',token,context.filters,context.runId,context.total\)/);
assert.match(script,/context.total/);
assert.match(script,/if \(!stillCurrent\(\)\) return/);
assert.match(script,/URL\.createObjectURL\(blob\)/);
assert.match(markup,/id="rpExport"/);
assert.match(markup,/id="rpNikHeader"/);
assert.match(script,/const nikMasked = data.nikMasked !== false/);
assert.match(script,/rpDetail\(row,nikMasked\)/);
assert.match(script,/add\(nikMasked === false \? 'NIK' : 'NIK tersamar'/);
assert.match(script,/rpEl\('rpNikHeader'\)\.textContent = 'Nama ibu \/ NIK tersamar'/);
console.log('RESTI_CSV_EXPORT_CONTRACT_OK 123-over-page-size rows one-run exact-count duplicate-denied exact-18-headers permission-gated-full-NIK-preview-and-export escaped-formulas pkm-and-bidan-scopes');

// Cross-check the display dictionary against the actual web-app factor labels.
const labelsSource=source('ScriptsLbrDashboard.html').match(/const LBR_FACTOR_LABELS = (\{[\s\S]*?\});/)[1];
const labels=new Function('return '+labelsSource)();
for (const [k,v] of Object.entries(labels)) assert.equal(ctx.lbrRestiFactorLabel_(k),v,k);
assert.equal(ctx.lbrRestiFactorLabel_('NON_CEPHALIC_36W_PLUS_RECORDED'),'Posisi janin bukan kepala pada usia ≥36 minggu (tercatat)');
const frontendContext=vm.createContext({document:{addEventListener:()=>{}},lbrFactorLabel:code=>labels[code]||'Faktor tercatat: '+code});
vm.runInContext(script.replace('<script>','').replace('</script>',''),frontendContext);
for (const [k,v] of Object.entries(labels)) assert.equal(vm.runInContext('rpLabel('+JSON.stringify(k)+')',frontendContext),v,k);
const proofExamples=[
 {source_system:'SIGIZI',value_text:'Kategori: Risiko KEK',positive:true},
 {source_system:'SIGIZI',value_text:'Kategori: Tidak KEK',negative:true},
 {source_system:'SIGIZI',value_text:'Kategori TD: Hipertensi · Status: Hipertensi dalam kehamilan',positive:true,source_review_required:true},
 {source_system:'EPUS',value_text:'TD 136/90 mmHg',positive:true},
 {source_system:'SIGIZI',value_text:'Hb 11.8 g/dL · Anemia ringan',positive:true,within_encounter_conflict:true},
 {source_system:'EPUS',value_text:'Tinggi badan 140 cm (bukti positif historis)',positive:true},
 {source_system:'KOHORT_KEHAMILAN',value_text:'Usia saat HPHT 36 tahun (konteks kohort)',positive:true},
 {source_system:'SIGIZI',positive:true}
];
for(const v of proofExamples) {
 const csvText=ctx.lbrRestiCsvEvidence_([v],1);
 const uiText=vm.runInContext('rpEvidence('+JSON.stringify([v])+',1)',frontendContext);
 assert.equal(csvText,uiText);
 assert.ok(csvText.includes(v.value_text||'detail hasil tidak tersedia'));
}
const contextCsv=ctx.lbrRestiProgressCsv_([{
 nama_ibu:'Mock',factor_code:'AGE_GT35',display_first_date:null,display_first_values:[proofExamples[6]],display_first_count:1,
 display_latest_date:null,display_latest_values:[],display_latest_count:0,evidence_presentation_color:'YELLOW',pregnancy_episode_id:'MATNEO_TEST_CONTEXT'
}]);
const contextCells=parseLine(contextCsv.split('\r\n')[1]);
assert.equal(contextCells[7],'');assert.equal(contextCells[9],'KOHORT_KEHAMILAN');assert.equal(contextCells[10],'');assert.equal(contextCells[11],'');
console.log('RESTI_EVIDENCE_PRESENTATION_CONTRACT_OK labels-match-web-app category-only evidence conflict-marker historical context no-invented-date');
// The preview query and installed read view must be byte-identical; no writes
// to materialized clinical data or schedule definitions are allowed here.
const evidenceViewScript = source('SQL_RestiG22EvidenceDisplay.sql');
const evidencePreviewBody = evidenceViewScript.split('CREATE TEMP TABLE _after AS\n')[1].split('\n;\n')[0];
const evidenceInstallBody = 'WITH last_run AS (' + evidenceViewScript.split('AS\nWITH last_run AS (').at(-1).split('\n;\n')[0];
assert.equal(evidencePreviewBody,evidenceInstallBody);
assertSqlParens(evidencePreviewBody.replace(/^\s*--.*$/gm,''));
assertSqlIdentifiers(evidencePreviewBody.replace(/^\s*--.*$/gm,''));
assert.equal((evidenceViewScript.match(/CREATE OR REPLACE VIEW/g)||[]).length,1);
assert.doesNotMatch(evidenceViewScript,/CREATE OR REPLACE TABLE/);
assert.match(evidenceViewScript,/STOP: original clinical flags, dates, or membership changed/);
console.log('RESTI_EVIDENCE_VIEW_STATIC_CONTRACT_OK identical preview/install, candidate view only');
