const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = name => fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const props = {};
let actor = {email:'preview@example.org',role:'admin',canViewClinicalDetail:true,scopes:[]};
let captured;
let calls = 0;
let result;
const ctx = vm.createContext({
  console,
  PropertiesService:{getScriptProperties:()=>({getProperty:key=>props[key]})},
  runMatneoOperation_:(_,fn)=>fn(),
  matneoClientError_:(msg,code)=>Object.assign(Error(msg),{code}),
  toBQParam_:(name,type,value)=>({name,type,value}),
  logMatneoAccess_:()=>{},
  queryObjects_:(sql,params,opts)=>{calls++;captured={sql,params,opts};return [result];}
});
['Config.gs','MatneoServiceHelpers.gs','MatneoQueryPolicy.gs','MatneoHighRiskDashboardService.gs','MatneoRestiProgressPreviewService.gs'].forEach(name=>vm.runInContext(source(name),ctx));
ctx.lbrActor_ = ()=>actor;
const query = (filters={},page=1,size=50)=>ctx.getLbrRestiProgressPreview('mock',filters,page,size);
assert.equal(ctx.getLbrRestiProgressAccess('mock').allowed,false);
assert.throws(()=>query(),/belum diizinkan/);
props.LBR_RESTI_PROGRESS_DEV_PREVIEW='true';
props.LBR_RESTI_PROGRESS_PREVIEW_EMAILS='other@example.org';
assert.throws(()=>query(),/belum diizinkan/);
props.LBR_RESTI_PROGRESS_PREVIEW_EMAILS='preview@example.org';
for (const role of ['kabupaten','puskesmas','bidan','reviewer']) {
 actor.role=role; assert.throws(()=>query(),/belum diizinkan/);
}
actor.role='admin';actor.canViewClinicalDetail=false;
assert.throws(()=>query(),/belum diizinkan/);
actor.canViewClinicalDetail=true;
assert.equal(calls,0);
assert.equal(ctx.getLbrRestiProgressAccess('mock').allowed,true);
assert.throws(()=>query({color:'invalid'}),/Warna tidak valid/);
assert.throws(()=>query({scope:'invalid'}),/Status pemantauan tidak valid/);
const valid={source_factor_count:2,unique_factor_count:2,scoped_factor_count:2,run_count:1,display_violations:0,snapshot:{publication_status:'CANDIDATE_ONLY_NOT_PUBLISHED'},summary:{},rows:[],facilities:[],factors:[],total:0,total_episodes:0};
result=valid;
const pkm="X' OR 1=1 --";
const out=query({puskesmas:pkm,scope:'01_KANDIDAT_AKTIF_SEBELUM_HPL'},2,200);
assert.equal(out.pageSize,50);
assert.equal(out.page,2);
assert.equal(captured.params.find(p=>p.name==='pr_offset').value,50);
assert.equal(captured.params.find(p=>p.name==='pr_pkm').value,pkm);
assert.ok(!captured.sql.includes(pkm));
assert.match(captured.sql,/LIMIT @pr_limit OFFSET @pr_offset/);
assert.match(captured.sql,/GROUP BY puskesmas/);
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
for(const invalid of [{source_factor_count:0},{unique_factor_count:1},{scoped_factor_count:1},{run_count:2},{display_violations:1},{snapshot:{publication_status:'PUBLISHED'}}]) {
 result={...valid,...invalid};assert.throws(()=>query(),/belum memenuhi/);
}
const markup=source('PageLbrTable.html'), script=source('ScriptsLbrRestiProgress.html');
new Function(script.replace('<script>','').replace('</script>',''));
for (const [,id] of script.matchAll(/rpEl\('([^']+)'\)/g)) assert.ok(markup.includes('id="'+id+'"'),id);
assert.match(source('ScriptsLbrTable.html'),/resetLbrRestiProgress\(\)/);
assert.match(script,/token!==AppState.token/);
assert.match(script,/textContent/);
assert.ok(!script.includes('innerHTML'));
assert.match(source('index.html'),/include\('ScriptsLbrRestiProgress'\)/);
console.log('RESTI_PROGRESS_PREVIEW_CONTRACT_OK access=explicit-admin-allowlist read-only scope=server pagination=50 failures=closed');
