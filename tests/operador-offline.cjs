const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const script=fs.readFileSync(require('node:path').join(__dirname,'../frontend/public/operador/viajes.js'),'utf8').split('if(navigator.locks)')[0];
const nodes={},s=JSON.stringify({area:'operador',personaId:6,usuario:'op-6',token:'sim',expira:Date.now()+600000});
const sandbox={localStorage:{getItem:k=>k==='sesion'?s:'https://sample.invalid'},document:{getElementById:id=>nodes[id]??={getContext:()=>({})}},navigator:{onLine:false},addEventListener(){},setInterval(){},structuredClone,crypto,TextEncoder,TextDecoder,assert,console,atob,btoa};
vm.runInNewContext(script+`
(async()=>{
 let disk,posted=0;
 render=()=>{};
 write=async(k,v)=>{disk=v};
 key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
 ready=true;
 const v={id:42,version:'test',estado:'RECOLECCION'};state.viajes=[v];
 await enqueue(v,{generador:{metodo:'PNG',imagen:'prueba'}});
 await sync();assert.equal(posted,0);
 await enqueue(v,{operador:{metodo:'PERFIL',imagen:'otra'}});
 await enqueue(v,{confirmar:true});await sync();
 assert(!new TextDecoder().decode(disk.data).includes('prueba'));
 state=JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:disk.iv},key,disk.data)));
 navigator.onLine=true;
 call=async()=>{throw Error('Fallo de red')};await sync();assert(state.queue[42]);
 call=async(path,item)=>{if(!item)return {viajes:[]};posted++;assert.equal(item.operador.metodo,'PERFIL');assert.equal(item.generador.metodo,'PNG');assert(item.confirmar)};
 await sync();await sync();assert.equal(posted,1);assert(!state.queue[42]);console.log('PASS: cifrado, restauración, fallo de red y reenvío');
})()`,sandbox)
