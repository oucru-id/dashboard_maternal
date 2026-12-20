'use strict';
// Offline DOM contract test. Deliberately no browser/network dependency.
// CSS, actual browser accessibility and layout still require a browser smoke test.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, 'RESTI_G22_dashboard_preview.html'),'utf8');
const source = html.match(/<script>([\s\S]*?)<\/script>/)[1];
new Function(source); // JS syntax
class Element {
  constructor(tag) { this.tagName=tag; this.children=[]; this.attributes={}; this.listeners={}; this.dataset={}; this.value=''; this.className=''; this._text=''; this.open=false; }
  set textContent(value) { this._text=String(value);this.children=[]; }
  get textContent() { return this._text+this.children.map(x=>x.textContent).join(' '); }
  appendChild(child) { this.children.push(child);return child; }
  replaceChildren(...children) { this._text='';this.children=[...children]; }
  setAttribute(name,value) { this.attributes[name]=String(value); }
  addEventListener(name,fn) { (this.listeners[name]??=[]).push(fn); }
  trigger(name) { for(const fn of this.listeners[name]??[])fn(); }
  showModal() { this.open=true; }
  close() { this.open=false; }
}
const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
assert.equal(ids.length,new Set(ids).size);
const elements=new Map(ids.map(id=>[id,new Element('mock')]));
elements.get('color').value='ALL';
const cards=['ALL','RED','GREEN','YELLOW'].map(color=>{const n=new Element('button');n.dataset.card=color;return n});
const document={
  getElementById:id=>elements.get(id),
  createElement:tag=>new Element(tag),
  querySelectorAll:selector=>{assert.equal(selector,'[data-card]');return cards;}
};
const context=vm.createContext({document,Intl,Date,Set,Map});
vm.runInContext(source,context);
const get=id=>elements.get(id);
const rows=()=>get('rows').children;
const walk=(n)=>[n,...n.children.flatMap(walk)];
const detailButton=label=>walk(get('rows')).find(n=>n.attributes['aria-label']===label);
assert.equal(rows().length,11);
assert.equal(get('nAll').textContent,'11');
assert.equal(get('nEpisodes').textContent,'10 episode fiktif');
assert.equal(get('nRed').textContent,'5');
assert.equal(get('nGreen').textContent,'2');
assert.equal(get('nYellow').textContent,'4');
function detail(label) { const b=detailButton(label);assert(b,label);b.trigger('click');assert.equal(get('detail').open,true);return get('detailBody').textContent; }
assert.match(detail('Detail Ibu Contoh E Anemia'),/Review sumber/);
assert.match(get('detailBody').textContent,/Belum dapat dipastikan/); // original safety color
get('detailClose').trigger('click');
assert.equal(get('detail').open,false);
assert.match(detail('Detail Ibu Contoh F Hipertensi'),/Bukti negatif lebih baru/);
assert(walk(get('detailBody')).some(n=>n.className==='badge yellow'));
get('detailClose').trigger('click');
assert.match(detail('Detail Ibu Contoh G KEK (ANC)'),/Bukti positif baseline/);
assert.match(get('detailBody').textContent,/Riwayat perlu rekonsiliasi/);
get('detailClose').trigger('click');
assert.match(detail('Detail Ibu Contoh A Anemia'),/Bukti risiko episode masih didukung/);
assert(walk(get('detailBody')).some(n=>n.className==='badge green'));
get('detailClose').trigger('click');
cards[2].trigger('click');assert.equal(rows().length,2);
assert.equal(cards[2].attributes['aria-pressed'],'true');
get('review').value='YES';get('review').trigger('change');
assert.match(get('rows').textContent,/Tidak ada sasaran/);
get('reset').trigger('click');assert.equal(rows().length,11);
get('search').value='Contoh A';get('search').trigger('input');assert.equal(rows().length,2);
get('reset').trigger('click');
get('factor').value='HYPERTENSION';get('factor').trigger('change');assert.equal(rows().length,3);
get('reset').trigger('click');
get('facility').value='PKM Contoh 1';get('facility').trigger('change');assert.equal(rows().length,6);
get('reset').trigger('click');
assert.equal(rows().length,11);
assert(!/<(?:script|link)[^>]+(?:src|href)=/i.test(html),'No external assets');
assert(!/google\.script\.run|https?:\/\/|\bfetch\s*\(|XMLHttpRequest|WebSocket/.test(source),'No network code');
console.log('RESTI G2.2 OFFLINE UI CONTRACT: PASS (synthetic fixtures, status/QA separation, filters, empty, details, episode independence, no network)');
