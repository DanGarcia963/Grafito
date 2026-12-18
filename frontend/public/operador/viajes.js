'use strict';
const $=id=>document.getElementById(id), pad=$('pad'),ctx=pad.getContext('2d',{willReadFrequently:true});
const session=JSON.parse(localStorage.getItem('sesion')||'null'),api=localStorage.getItem('operadorApi');
if(session?.area!=='operador'||!api||session.expira<=Date.now()){location.replace('/');throw Error('Inicia sesión');}
const owner=api+'|'+session.personaId,roles=['generador','operador'];
let db,key,state={viajes:[],queue:{}},active,role,method,point,busy=false,ready=false,offline=false;
const status=t=>$('status').textContent=t;
const check=()=>{
 if(localStorage.getItem('sesion')!==JSON.stringify(session)||session.expira<=Date.now()){location.replace('/');throw Error('Vuelve a iniciar sesión');}
};
addEventListener('storage',check);setInterval(check,15000);
function req(r){return new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})}
function write(k,v){return new Promise((ok,no)=>{
 const t=db.transaction('viajes','readwrite');t.objectStore('viajes').put(v,k);
 t.oncomplete=ok;t.onabort=()=>no(Error('No se pudo guardar en el dispositivo.'));
})}
async function save(next=state){
 check();const iv=crypto.getRandomValues(new Uint8Array(12));
 const data=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(JSON.stringify(next)));
 await write(owner,{iv,data});state=next;
}
async function call(path='',body,blob=false){
 check();
 const r=await fetch(api+'/api/operador'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+session.token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store',signal:AbortSignal.timeout(18000)});
 if(r.status===401){location.replace('/');throw Error('Vuelve a iniciar sesión.');}
 if(!r.ok)throw Error((await r.json()).message||'No se pudo guardar');
 return blob?r.blob():r.json();
}
function el(parent,tag,t='',cls=''){const n=document.createElement(tag);n.textContent=t;n.className=cls;parent.append(n);return n}
function button(p,t,fn,cls=''){const b=el(p,'button',t,cls);b.onclick=async()=>{try{await fn()}catch(e){status(e.message)}};return b}
function conResiduos(v,filas){
 return {...v,datos:window.residuosUST.aplicar(v.datos,filas)};
}
async function verPDF(v){
 const blob=await window.vistaUST(v,state.queue[v.id]||{});
 const url=URL.createObjectURL(blob),a=document.createElement('a');
 a.target='_blank';a.rel='noopener';a.href=url;a.click();setTimeout(()=>URL.revokeObjectURL(url),120000);
}
function details(p,v,captura=false){
 if(!captura)button(p,'Abrir formato UST · PDF',()=>verPDF(v));
 const dl=el(p,'dl');
 for(const [k,val] of Object.entries(v.datos)){
  if(window.residuosUST.esResiduo(k)&&(captura||!val))continue;
  el(dl,'dt',k);el(dl,'dd',val||'Pendiente');
 }
}
function paint(canvas,encoded){
 const c=canvas.getContext('2d'),im=c.createImageData(480,144),s=atob(encoded);
 for(let i=0;i<480*144;i++)if(s.charCodeAt(i>>3)&(128>>(i%8)))im.data[i*4+3]=255;
 c.putImageData(im,0,0);
}
function mask(){
 const pixels=ctx.getImageData(0,0,480,144).data,bits=new Uint8Array(8640);
 for(let i=0;i<480*144;i++){
  const j=i*4;if(pixels[j+3]>45&&pixels[j]+pixels[j+1]+pixels[j+2]<650)bits[i>>3]|=128>>(i%8);
 }
 if(bits.filter(n=>n).length<12||bits.filter(n=>n===255).length>7000)throw Error('Dibuja una firma legible o importa un PNG con fondo claro.');
 return btoa(String.fromCharCode(...bits));
}
function clear(){ctx.clearRect(0,0,480,144);method='TRAZO';$('png').value='';$('acepto').checked=false;point=null}
function pos(e){const r=pad.getBoundingClientRect();return [(e.clientX-r.left)*480/r.width,(e.clientY-r.top)*144/r.height]}
pad.onpointerdown=e=>{if(method!=='TRAZO')clear();point=pos(e);pad.setPointerCapture(e.pointerId);$('acepto').checked=false};
pad.onpointermove=e=>{if(!point)return;const p=pos(e);ctx.beginPath();ctx.moveTo(...point);ctx.lineTo(...p);ctx.lineWidth=2.6;ctx.lineCap='round';ctx.stroke();point=p};
pad.onpointerup=pad.onpointercancel=()=>point=null;
$('png').onchange=async e=>{
 const f=e.target.files[0],token=active,who=role;
 if(!f)return;
 try{
  if(f.type!=='image/png'||f.size>2000000||new DataView(await f.slice(0,4).arrayBuffer()).getUint32(0)!==0x89504e47)throw Error();
  const img=await createImageBitmap(f);if(token!==active||who!==role||!$('panel').open){img.close();return}
  clear();const scale=Math.min(470/img.width,136/img.height),w=img.width*scale,h=img.height*scale;
  ctx.drawImage(img,(480-w)/2,(144-h)/2,w,h);img.close();method='PNG';paint(pad,mask());
 }catch{$('msg').textContent='Usa un PNG de firma legible de hasta 2 MB.'}
};
$('limpiar').onclick=clear;
$('usar').onclick=()=>{if(role==='operador'&&state.firma){clear();paint(pad,state.firma);method='PERFIL'}};
$('cerrarArriba').onclick=$('cerrar').onclick=()=>$('panel').close();
$('panel').onclose=()=>{clear();active=null;role=null;$('documento').replaceChildren();$('renglones').replaceChildren();$('catalogo').replaceChildren();$('responsable').value=$('cargo').value=''};
$('vistaResiduos').onclick=async()=>{
 try{
  $('msg').textContent='';
  await verPDF(conResiduos(active,window.residuosUST.leer()));
 }catch(e){$('msg').textContent=e.message}
};
function open(v,r){
 if(!ready||busy)return status('Espera a que termine la sincronización.');
 check();active=v;role=r;clear();$('msg').textContent='';
 const profile=r==='perfil',gen=r==='generador';
 $('titulo').textContent=profile?'Mi firma personal':gen?'Firma del generador':'Firma del operador · '+state.nombre;
 const captura=gen&&!v.operador&&!state.queue[v.id]?.operador;
 $('viajeActual').textContent=v?[v.datos.Folio,v.datos.Generador].filter(Boolean).join(' · '):'';
 $('persona').hidden=!gen;$('documento').replaceChildren();$('residuos').hidden=!captura;
 if(captura){
  const datos=el($('documento'),'details');
  el(datos,'summary','Revisar datos del viaje');
  details(datos,v,true);
  window.residuosUST.abrir(v.datos,state.productos||[],()=>{clear();$('msg').textContent=''});
 }else if(v)details($('documento'),v);
 $('usar').hidden=r!=='operador'||!state.firma;$('borrar').hidden=!profile||!state.firma;
 $('declaracion').textContent=profile?'Dibuja o importa tu firma para usarla con confirmación individual.':gen?'Entrego los residuos descritos al transportista.':'Recibo los residuos descritos para su transporte.';
 $('consentimiento').textContent=profile?'Guardar mi firma personal en el perfil.':'He revisado estos datos y autorizo mi firma en este documento.';
 $('guardar').textContent=profile?'Guardar en mi perfil':'Confirmar firma';
 if(profile&&state.firma){paint(pad,state.firma);method='PERFIL'}
 $('panel').showModal();$('panel').scrollTop=0;
}
$('perfil').onclick=()=>open(null,'perfil');
async function enqueue(v,patch){
 const next=structuredClone(state);
 next.queue[v.id]={...next.queue[v.id],version:v.version,...patch};
 await save(next);render();
}
$('guardar').onclick=async()=>{
 if(busy)return;
 const profile=role==='perfil',gen=role==='generador';
 try{
  const residuos=gen&&!$('residuos').hidden?window.residuosUST.leer():undefined;
  const nombre=gen?$('responsable').value.trim():state.nombre,cargo=gen?$('cargo').value.trim():'Operador';
  if(!nombre||!cargo||!$('acepto').checked)throw Error('Completa los datos y confirma tu aceptación.');
  const imagen=mask();
  busy=true;
  if(profile){
   await call('/perfil',{imagen});await save({...state,firma:imagen});
  }else{
   const other=gen?'operador':'generador';
   if((state.queue[active.id]?.[other]||active[other])?.imagen===imagen)throw Error('Cada participante debe firmar por separado.');
   await enqueue(active,{...(residuos?{residuos}:{}),[role]:{nombre,cargo,metodo:method,imagen,acepto:true,fecha:new Date().toISOString()}});
  }
  $('panel').close();busy=false;await sync();
 }catch(e){$('msg').textContent=e.message;busy=false}
};
$('borrar').onclick=async()=>{if(!busy&&confirm('¿Eliminar la firma del perfil?'))try{await call('/perfil',{imagen:null});await save({...state,firma:null});$('panel').close()}catch(e){$('msg').textContent=e.message}};
function render(){
 $('nombre').textContent=state.nombre||session.usuario;
 const list=$('lista');list.replaceChildren();
 if(!state.viajes.length)el(list,'section','Sin viajes asignados en este dispositivo.');
 for(const viaje of state.viajes){
  const p=el(list,'section'),q=state.queue[viaje.id]||{},done=viaje.estado==='EN_TRANSITO';
  const v=conResiduos(viaje,q.version===viaje.version?q.residuos:null);
  el(p,'small',(done?'EN TRÁNSITO':v.rectificacion?'RECTIFICACIÓN · SIN NUEVO VIAJE':'RECOLECCIÓN')+'   /   '+(v.datos.Folio||'#'+v.id));
  el(p,'h2',v.datos.Generador||'Generador pendiente');
  const nombres=[v.datos.Residuo,v.datos['Residuo 2 y CRETIB'],v.datos['Residuo 3 y CRETIB']].filter(Boolean);
  el(p,'p',nombres.length?nombres.join(' / '):'Residuos pendientes de declaración');
  if(v.datos['Peso previsto (kg)'])el(p,'small','Peso previsto · '+v.datos['Peso previsto (kg)']+' kg');
  const d=el(p,'details');el(d,'summary','Ver manifiesto');details(d,v);
  const mismatch=v.conflicto||q.version&&q.version!==v.version;
  if(mismatch){el(p,'p','Cambió el documento. Contacta a Logística.','tag');continue}
  for(const r of roles){
   const sig=q[r]||v[r],row=el(p,'p','','row');
   el(row,'b',r==='generador'?'Generador':'Operador');
   if(sig){
    el(row,'span',q[r]?'Guardada en dispositivo':'Registrada','tag '+(q[r]?'':'ok'));
    el(d,'small',sig.nombre+' · '+new Date(sig.fecha).toLocaleString('es-MX'));
    const c=document.createElement('canvas');c.width=480;c.height=144;paint(c,sig.imagen);el(d,'img').src=c.toDataURL();
   }else if(!done){
    if(r==='operador'&&!q.generador&&!v.generador)el(row,'small','En espera del generador');
    else if(r==='generador'&&!v.operador&&!q.operador){
     if(!state.productos?.length&&!v.datos.Residuo)el(row,'small','Sincroniza para cargar el catálogo de residuos.');
     else button(row,'Capturar residuos y firmar',()=>open(v,r));
    }else button(row,'Firmar',()=>open(v,r));
   }
  }
  if(!done){
   const b=button(p,q.confirmar?'Confirmación pendiente de sincronización':v.rectificacion?'Confirmar rectificación':'Confirmar recolección',async()=>{
    if(busy||!confirm(v.rectificacion?'¿Confirmar las nuevas firmas y continuar con el destino elegido por Logística?':'¿Confirmar la entrega y el inicio del traslado?'))return;
    busy=true;try{await enqueue(v,{confirmar:true})}finally{busy=false}await sync();
   },'go');b.disabled=q.confirmar||!roles.every(r=>q[r]||v[r]);
  }
 if(!state.queue[v.id]&&navigator.onLine)button(d,'Descargar PDF del servidor',async()=>{
   const blob=await call('/'+v.id+'/pdf',null,true),a=document.createElement('a');
   a.href=URL.createObjectURL(blob);a.download='Recoleccion-'+v.id+'.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  });
 }
}
async function sync(){
 if(!ready||busy||$('panel').open)return;
 busy=true;status('Sincronizando…');
 const errors=[];
 try{
  if(!navigator.onLine)throw Error('Sin conexión');
  const sent=[];
  for(const [id,item] of Object.entries(state.queue)){
   try{await call('/'+id+'/guardar',item);sent.push(id)}catch(e){errors.push('#'+id+' '+e.message)}
  }
  const fresh=await call(),queue={...state.queue};
  sent.forEach(id=>delete queue[id]);
  await save({...fresh,queue});
 }catch(e){errors.push(navigator.onLine?e.message:'Sin conexión')}
 finally{
  busy=false;render();const n=Object.keys(state.queue).length;
  status((errors.join(' · ')||'Sincronizado')+' · '+n+' viajes pendientes de envío'+(offline?' · Disponible sin conexión':' · Mantén abierta esta pantalla'));
 }
}
$('sync').onclick=sync;addEventListener('online',sync);addEventListener('offline',sync);
$('salir').onclick=async()=>{
 if(busy||!ready)return;
 if(Object.keys(state.queue).length&&!confirm('Hay firmas pendientes. Para enviarlas tendrás que volver a entrar en este dispositivo. ¿Salir?'))return;
 check();if(!Object.keys(state.queue).length)await save({viajes:[],queue:{}});
 fetch(api+'/api/auth/salir',{method:'POST',headers:{Authorization:'Bearer '+session.token},keepalive:true}).catch(()=>{});
 localStorage.removeItem('sesion');location.replace('/');
};
async function start(){
 const r=indexedDB.open('ust-operador-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('viajes');db=await req(r);
 const get=k=>req(db.transaction('viajes').objectStore('viajes').get(k));
 key=await get(owner+':key');
 if(!key){key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);await write(owner+':key',key)}
 const cached=await get(owner);
 if(cached)state=JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:cached.iv},key,cached.data)));
 if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').then(()=>navigator.serviceWorker.ready).then(()=>{offline=true;if(!busy)sync();else setTimeout(sync,900)}).catch(()=>{});
 ready=true;render();await sync();
 setInterval(()=>{if(navigator.onLine&&document.visibilityState==='visible')sync()},60000);
}
if(navigator.locks)navigator.locks.request(owner,{ifAvailable:true},async lock=>{
 if(!lock)return status('Ya tienes otra ventana de viajes abierta. Ciérrala y recarga aquí.');
 await start();await new Promise(()=>{});
}).catch(e=>status(e.message));else start().catch(e=>status(e.message));
