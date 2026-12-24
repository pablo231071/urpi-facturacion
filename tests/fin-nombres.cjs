const assert = require('node:assert/strict');
const Module = require('node:module');
const crypto = require('node:crypto');
let db;
function fakeDB(fixtures) {
  const map=new Map(fixtures.map(x=>['huespedes/'+x.id,{...x}]));
  const ref=(c,id)=>({path:c+'/'+id,id});
  const snap=(key)=>({exists:map.has(key),id:key.split('/')[1],ref:ref(...key.split('/')),data:()=>map.get(key)});
  return {map,collection(c){return {doc:id=>ref(c,id),where:(k,op,v)=>({c,k,v})}},
    async runTransaction(fn){const staged=[];const tx={
      async get(r){if(r.path)return snap(r.path);
        return {docs:[...map.keys()].filter(k=>k.startsWith(r.c+'/')&&map.get(k)[r.k]===r.v).map(snap)}
      },update(r,p){staged.push(()=>map.set(r.path,{...map.get(r.path),...p}))},
      set(r,p){staged.push(()=>map.set(r.path,{...p}))},delete(r){staged.push(()=>map.delete(r.path))}};
      const result=await fn(tx);staged.forEach(f=>f());return result;
    }};
}
const fstore=()=>({runTransaction:f=>db.runTransaction(f),collection:c=>db.collection(c)});
fstore.FieldValue={serverTimestamp:()=>new Date(0)};
const orig=Module._load;
Module._load=function(name,...args){if(name==='firebase-admin')return {apps:[{}],firestore:fstore};return orig.call(this,name,...args)};
const handler=require('../api/movimiento.js');Module._load=orig;
process.env.AUTOMATION_SECRET='test-only';
const date='2026-12-21';const name='Ana Ejemplo';const birth='1990-01-01';
const p={nombre:name,fnac:birth};
function src(id='a',o={}){return {id,estancia_id:id,nombre:name,fnac:birth,hostal:'Mencey',quincena:'2026_12_2',fecha_entrada:'2026-12-16',fecha_salida:'',cabeza:true,...o}}
function body(personas=[p],o={}){return {tipo:'TRASLADO',hostalOrigen:'Mencey',hostal:'Milema',fecha:date,personas,...o}}
async function run(b,secret='test-only'){let code,output;const res={setHeader(){},status(s){code=s;return this},json(x){output=x;return this},end(){return this}};await handler({method:'POST',headers:{'x-automation-secret':secret},body:b},res);return {code,output}}
function rows(){return [...db.map.entries()].filter(([k])=>k.startsWith('huespedes/')).map(([,v])=>v)}

async function main(){
 db=fakeDB([src('a',{nombre:'ANA EJEMPLO *'})]);
 let r=await run({tipo:'FIN',hostal:'Mencey',fecha:date,personas:[{...p,nombre:'ANA EJEMPLO'}]});
 assert.equal(r.code,200);
 assert.equal(rows()[0].fecha_salida,date);
 assert.equal(r.output.procesados[0].accion,'salida registrada');
 console.log('FIN con asterisco: cierre correcto');
 db=fakeDB([src('a',{nombre:'ANA EJEMPLO *'}),src('b',{nombre:'ANA EJEMPLO',fnac:'2014-01-01'})]);
 r=await run({tipo:'FIN',hostal:'Mencey',fecha:date,personas:[p]});
 assert.equal(r.code,200);
 assert.equal(rows().find(x=>x.id==='a').fecha_salida,date);
 assert.equal(rows().find(x=>x.id==='b').fecha_salida,'');
 console.log('FIN con homónimo: conserva la otra estancia');
}
main().catch(e=>{console.error(e);process.exitCode=1});
