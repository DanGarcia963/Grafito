'use client';
import IrfmReportesPdf from './IrfmReportesPdf';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { pedir, sesionActual } from '@/utils/api';
import { useSocket } from '@/context/SocketContext';
type Area='irfm'|'ventas'|'id';
type Catalogo={id:number;nombre:string;metodo:string|null;estandar_segundos:number|null;version:number;activo:boolean};
type Cliente={id_Persona:number;nombre:string};
type Ejecucion={id:number;nombre:string;metodo:string|null;inicio:string|null;fin:string|null;inicio_por:string|null;fin_por:string|null;estandar_segundos:number|null;observaciones:string|null};
type Tramo={id:number;etapa:string;inicio:string;fin:string|null};
type Evento={id:number;accion:string;fecha:string;detalle:string|null};
type Muestra={
 id:number;no_muestra:string;cliente_nombre:string;vendedor_nombre:string|null;solicitante_usuario:string;origen:string;marca:string;
 muestra_id_origen:number|null;muestra_origen?:{id_Muestra:number;no_Muestra:string|null}|null;
 tipo_aceite:string;lote:string;unidad_operativa:string|null;oilview:string|null;prioridad:'A'|'B'|'C';estado:string;
 cobrable:boolean;importe:string|null;moneda:string|null;id_laboratorio:string|null;observaciones:string|null;observaciones_irfm:string|null;disposicion:string|null;
 registrado_en:string;recibido_en:string|null;liberado_en:string|null;cancelado_en:string|null;motivo_cancelacion:string|null;
 ejecuciones:Ejecucion[];tramos?:Tramo[];eventos?:Evento[];
};
const base='/api/irfm';
const estados:Record<string,string>={SOLICITADA:'Solicitada',RECIBIDA:'Recibida · en espera',EN_ANALISIS:'En análisis',LISTA_LIBERACION:'Lista para liberar',LIBERADA:'Liberada',CANCELADA:'Cancelada'};
const prioridades={A:'Urgente',B:'Normal',C:'No prioritaria'};
const colores={A:'bg-red-100 text-red-800',B:'bg-amber-100 text-amber-800',C:'bg-slate-100 text-slate-700'};
const boton='rounded-md border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-100 disabled:opacity-50';
const primario='rounded-md bg-teal-700 text-white px-3 py-2 text-sm font-medium hover:bg-teal-800 disabled:opacity-50';
const campo='block w-full border border-slate-300 rounded-md px-3 py-2 mt-1 bg-white text-slate-900';
const tarjeta='rounded-xl border border-slate-200 bg-white p-4';
const fecha=(x:string|null|undefined)=>x?new Date(x).toLocaleString('es-MX',{timeZone:'America/Mexico_City'}):'—';
const horas=(inicio:string|null|undefined,fin:string|null|undefined,now:number)=>inicio?Math.max(0,((fin?Date.parse(fin):now)-Date.parse(inicio))/3600000):null;
const tiempo=(h:number|null)=>h==null?'—':h.toFixed(1)+' h';
const cerrada=(m:Muestra)=>['LIBERADA','CANCELADA'].includes(m.estado);
const displayPrecio=(m:Muestra)=>m.cobrable?new Intl.NumberFormat('es-MX',{style:'currency',currency:m.moneda||'MXN'}).format(Number(m.importe))+' '+m.moneda:'Sin cobro';

export default function IrfmPanel({area,origen}:{area:Area;origen?:{id:number;folio:string;cliente:string;producto:string}}){
 const router=useRouter(),socket=useSocket();
 const [sesion,setSesion]=useState(false),[lista,setLista]=useState<Muestra[]>([]),[catalogo,setCatalogo]=useState<Catalogo[]>([]),[clientes,setClientes]=useState<Cliente[]>([]);
 const [total,setTotal]=useState(0),[pagina,setPagina]=useState(1),[conteos,setConteos]=useState<{estado:string;prioridad:string;_count:{_all:number}}[]>([]);
 const [historial,setHistorial]=useState(false),[busqueda,setBusqueda]=useState(''),[filtro,setFiltro]=useState('');
 const [crear,setCrear]=useState(false),[token,setToken]=useState(''),[seleccion,setSeleccion]=useState<number[]>([]),[cobrable,setCobrable]=useState(false);
 const [detalle,setDetalle]=useState<Muestra|null>(null),[accion,setAccion]=useState(''),[ejecucion,setEjecucion]=useState<number|null>(null);
 const [verCatalogo,setVerCatalogo]=useState(false),[editCat,setEditCat]=useState<Catalogo|null>(null),[verReporte,setVerReporte]=useState(false);
 const [desde,setDesde]=useState(''),[hasta,setHasta]=useState(''),[reporte,setReporte]=useState<Muestra[]|null>(null);
 const [ocupado,setOcupado]=useState(false),[error,setError]=useState(''),[mensaje,setMensaje]=useState(''),[now,setNow]=useState(0);
 useEffect(()=>{const s=sesionActual();if(s?.area===area&&s?.token)setSesion(true);else if(area==='irfm')router.replace('/');setNow(Date.now());const t=setInterval(()=>setNow(Date.now()),30000);return()=>clearInterval(t);},[area,router]);
 const cargar=useCallback(async()=>{
  const q=new URLSearchParams({pagina:String(pagina),historial:String(historial)});
  if(busqueda)q.set('q',busqueda);if(filtro)q.set('prioridad',filtro);if(origen)q.set('muestra_id_origen',String(origen.id));
  const [r,c]=await Promise.all([pedir(base+'/muestras?'+q,undefined,'GET'),pedir(base+'/catalogos',undefined,'GET')]);
  setLista(r.data);setTotal(r.total);setConteos(r.conteos);setCatalogo(c.analisis);setClientes(c.clientes);
 },[pagina,historial,busqueda,filtro,origen?.id]);
 const detalleId=detalle?.id;
 const refrescar=useCallback(async()=>{try{await cargar();if(detalleId){const r=await pedir(base+'/muestras/'+detalleId,undefined,'GET');setDetalle(r.data);}}catch(e){setError(e instanceof Error?e.message:'No se pudo actualizar.');}},[cargar,detalleId]);
 useEffect(()=>{if(!sesion)return;void refrescar();const actualizar=()=>void refrescar();socket?.on('IRFM_ACTUALIZADO',actualizar);socket?.on('connect',actualizar);const t=setInterval(actualizar,60000);return()=>{socket?.off('IRFM_ACTUALIZADO',actualizar);socket?.off('connect',actualizar);clearInterval(t);};},[sesion,refrescar,socket]);
 const ejecutar=async(fn:()=>Promise<void>,confirmacion='Guardado correctamente')=>{
  if(ocupado)return;setOcupado(true);setError('');setMensaje('');
  try{await fn();await cargar();setMensaje(confirmacion);}catch(e){setError(e instanceof Error?e.message:'No se pudo completar la operación.');}finally{setOcupado(false);}
 };
 const abrir=async(id:number)=>{setError('');try{const r=await pedir(base+'/muestras/'+id,undefined,'GET');setDetalle(r.data);setAccion('');setEjecucion(null);}catch(e){setError(e instanceof Error?e.message:'No se pudo abrir.');}};
 useEffect(()=>{if(area!=='irfm'||!sesion)return;const id=Number(new URLSearchParams(window.location.search).get('muestra'));if(Number.isSafeInteger(id)&&id>0)void abrir(id); // abrir una vez al entrar desde Mi laboratorio
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[area,sesion]);
 const iniciarRegistro=()=>{setToken(crypto.randomUUID());setSeleccion([]);setCobrable(false);setCrear(true);setMensaje('');};
 const registrar=(e:FormEvent<HTMLFormElement>)=>{
  e.preventDefault();const f=new FormData(e.currentTarget);
  if(!seleccion.length){setError('Selecciona los análisis que IRFM deberá realizar.');return;}
  void ejecutar(async()=>{const r=await pedir(base+'/muestras',{solicitud_token:token,cliente_id:f.get('cliente_id'),muestra_id_origen:origen?.id,tipo_aceite:f.get('tipo_aceite'),lote:f.get('lote'),unidad_operativa:f.get('unidad_operativa'),oilview:f.get('oilview'),prioridad:f.get('prioridad'),cobrable,importe:f.get('importe'),moneda:f.get('moneda'),observaciones:f.get('observaciones'),analisis:seleccion});setCrear(false);setSeleccion([]);setHistorial(false);setPagina(1);await abrir(r.data.id);},'Solicitud registrada y enviada a IRFM.');
 };
 const accionDirecta=(id:number,eid:number)=>void ejecutar(async()=>{await pedir(base+`/muestras/${id}/analisis/${eid}/iniciar`,{});const r=await pedir(base+'/muestras/'+id,undefined,'GET');setDetalle(r.data);},'Análisis iniciado.');
 const confirmarAccion=(e:FormEvent<HTMLFormElement>)=>{
  e.preventDefault();if(!detalle)return;const f=new FormData(e.currentTarget);
  const body=Object.fromEntries(f.entries());
  void ejecutar(async()=>{await pedir(base+`/muestras/${detalle.id}/`+(accion==='terminar'?`analisis/${ejecucion}/terminar`:accion),accion==='cobro'?{...body,cobrable:body.cobrable==='si'}:body);setAccion('');setEjecucion(null);const d=await pedir(base+'/muestras/'+detalle.id,undefined,'GET');setDetalle(d.data);});
 };
 const guardarCatalogo=(e:FormEvent<HTMLFormElement>)=>{
  e.preventDefault();const f=new FormData(e.currentTarget);
  void ejecutar(async()=>{await pedir(base+'/catalogo',{id:editCat?.id,nombre:f.get('nombre'),metodo:f.get('metodo'),estandar_segundos:f.get('minutos')?Math.round(Number(f.get('minutos'))*60):null,activo:f.get('activo')==='on'},'PUT');setEditCat(null);},'Catálogo actualizado.');
 };
 const consultarReporte=()=>void ejecutar(async()=>{
  if(!desde||!hasta)throw new Error('Selecciona el periodo.');
  const inicio=new Date(desde+'T00:00:00-06:00'),fin=new Date(hasta+'T00:00:00-06:00');fin.setUTCDate(fin.getUTCDate()+1);
  if(inicio>=fin)throw new Error('Periodo inválido.');
  const all:Muestra[]=[];let p=1,n=0;do{const q=new URLSearchParams({desde:inicio.toISOString(),hasta:fin.toISOString(),pagina:String(p++)});const r=await pedir(base+'/reporte?'+q,undefined,'GET');all.push(...r.data);n=r.total;if(!r.data.length)break;}while(all.length<n);setReporte(all);
 },'Reporte actualizado.');
 const exportar=()=>void ejecutar(async()=>{
  if(!reporte)return;const ExcelJS=(await import('exceljs')).default;const wb=new ExcelJS.Workbook();const ws=wb.addWorksheet('Bitácora IRFM');
  ws.addRow(['No. muestra','ID laboratorio','Vendedor','Marca','Cliente','Unidad operativa','Origen','Muestra I+D','Oilview','Tipo de aceite / residuo','Lote','Prioridad','Estado','Registro (UTC)','Recepción (UTC)','Liberación (UTC)','Horas recepción a liberación','Análisis solicitados','Cobro','Importe','Moneda','Observaciones','Observaciones IRFM','Disposición']);
  reporte.forEach(m=>{const r=ws.addRow([m.no_muestra,m.id_laboratorio,m.vendedor_nombre,'IRFM',m.cliente_nombre,m.unidad_operativa,m.origen,m.muestra_id_origen,m.oilview,m.tipo_aceite,m.lote,m.prioridad,estados[m.estado],new Date(m.registrado_en),m.recibido_en?new Date(m.recibido_en):null,m.liberado_en?new Date(m.liberado_en):null,null,m.ejecuciones.map(x=>x.nombre).join('; '),m.cobrable?'Sí':'No',m.importe==null?null:Number(m.importe),m.moneda,m.observaciones,m.observaciones_irfm,m.disposicion]);r.getCell(17).value={formula:`IF(AND(ISNUMBER(O${r.number}),ISNUMBER(P${r.number})),(P${r.number}-O${r.number})*24,"")`};r.getCell(17).numFmt='0.00';});
  [14,15,16].forEach(c=>ws.getColumn(c).numFmt='dd/mm/yyyy hh:mm');ws.getRow(1).font={bold:true,color:{argb:'FFFFFFFF'}};ws.getRow(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF0F766E'}};ws.views=[{state:'frozen',ySplit:1}];ws.autoFilter={from:'A1',to:'X1'};ws.columns.forEach(c=>c.width=22);
  const summary=wb.addWorksheet('Resumen mensual');summary.addRow(['Mes de registro (México)','VENTAS','ID','IRFM directo','Total']);const meses=Array.from(new Set(reporte.map(m=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Mexico_City',year:'numeric',month:'2-digit'}).format(new Date(m.registrado_en))))).sort();
  meses.forEach(mes=>{const r=summary.addRow([mes,...['VENTAS','ID','IRFM'].map(origen=>reporte.filter(m=>m.origen===origen&&new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Mexico_City',year:'numeric',month:'2-digit'}).format(new Date(m.registrado_en))===mes).length),null]);r.getCell(5).value={formula:`SUM(B${r.number}:D${r.number})`};});
  summary.columns.forEach(c=>c.width=25);summary.getRow(1).font={bold:true};
  const vendedores=wb.addWorksheet('Por vendedor');vendedores.addRow(['Vendedor / origen','Solicitudes','Liberadas']);const nombres=Array.from(new Set(reporte.map(m=>m.vendedor_nombre||m.origen))).sort();for(const n of nombres){const rows=reporte.filter(m=>(m.vendedor_nombre||m.origen)===n);vendedores.addRow([n,rows.length,rows.filter(m=>m.estado==='LIBERADA').length]);}vendedores.columns.forEach(c=>c.width=26);vendedores.getRow(1).font={bold:true};
  const buffer=await wb.xlsx.writeBuffer(),url=URL.createObjectURL(new Blob([new Uint8Array(buffer)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));const a=document.createElement('a');a.href=url;a.download='Bitacora_IRFM.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 },'Bitácora exportada.');
 if(!sesion)return null;
 const activas=conteos.filter(x=>!['LIBERADA','CANCELADA'].includes(x.estado));
 const totalActivo=activas.reduce((n,x)=>n+x._count._all,0);
 const principal=area==='irfm';
 return <section className={principal?'max-w-[1600px] mx-auto p-4 md:p-7 space-y-4':'space-y-3'}>
  <header className="flex flex-wrap items-center justify-between gap-3">
   <div><h1 className={principal?'text-3xl font-bold text-teal-900':'text-xl font-bold text-teal-900'}>{principal?'Laboratorio IRFM':origen?'Análisis complementarios IRFM':'Mis muestras IRFM'}</h1><p className="text-sm text-slate-600">{origen?`Muestra original: ${origen.folio} · ${origen.cliente}`:'Solicitudes, prioridad, recepción y tiempos de análisis.'}</p></div>
   <div className="flex flex-wrap gap-2"><button className={primario} onClick={iniciarRegistro}>+ {origen?'Solicitar análisis':'Registrar muestra'}</button><button className={boton} onClick={()=>void refrescar()}>Actualizar</button>{principal&&<><button className={boton} onClick={()=>{setVerCatalogo(!verCatalogo);setVerReporte(false);}}>Catálogo</button><button className={boton} onClick={()=>{setVerReporte(!verReporte);setVerCatalogo(false);}}>Reportes</button><button className={boton} onClick={async()=>{try{await pedir('/api/auth/salir',{});}finally{localStorage.removeItem('sesion');window.dispatchEvent(new Event('sesion-cambiada'));router.replace('/');}}}>Salir</button></>}</div>
  </header>
  {error&&<p role="alert" className="rounded bg-red-50 text-red-800 p-3">{error}</p>}
  {mensaje&&<p role="status" className="rounded bg-emerald-50 text-emerald-800 p-3">{mensaje}</p>}
  {!origen&&<div className="grid grid-cols-2 md:grid-cols-4 gap-3">{[{label:'Activas',value:totalActivo,cl:'text-teal-800'},...(['A','B','C'] as const).map(p=>({label:p+' · '+prioridades[p],value:activas.filter(x=>x.prioridad===p).reduce((n,x)=>n+x._count._all,0),cl:'text-slate-800'}))].map(x=><div key={x.label} className={tarjeta}><p className="text-sm text-slate-600">{x.label}</p><p className={'text-3xl font-semibold '+x.cl}>{x.value}</p></div>)}</div>}
  {verCatalogo&&principal&&<section className={tarjeta+' space-y-3'}><h2 className="text-lg font-semibold">Catálogo de análisis IRFM</h2><form key={editCat?.id??'nuevo'} onSubmit={guardarCatalogo} className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end"><label>Nombre<input name="nombre" required maxLength={180} defaultValue={editCat?.nombre} className={campo}/></label><label>Método<input name="metodo" maxLength={100} defaultValue={editCat?.metodo??''} className={campo}/></label><label>Estándar (min)<input name="minutos" type="number" min="0.02" step="any" defaultValue={editCat?.estandar_segundos?editCat.estandar_segundos/60:''} className={campo}/></label><div className="flex gap-2 items-center"><label><input name="activo" type="checkbox" defaultChecked={editCat?.activo??true}/> Activo</label><button className={primario} disabled={ocupado}>{editCat?'Guardar':'Agregar'}</button>{editCat&&<button type="button" className={boton} onClick={()=>setEditCat(null)}>Nuevo</button>}</div></form><div className="grid gap-2 md:grid-cols-2 lg:grid-cols-3">{catalogo.map(c=><button key={c.id} type="button" className={boton+' text-left'} onClick={()=>setEditCat(c)}>{c.nombre} {c.metodo?' · '+c.metodo:''}<span className="block text-xs text-slate-500">{c.activo?'Activo':'Inactivo'} · {c.estandar_segundos?c.estandar_segundos/60+' min':'Sin estándar'} · v{c.version}</span></button>)}</div></section>}
  {verReporte&&principal&&<section className={tarjeta+' space-y-3'}><h2 className="text-lg font-semibold">Bitácora y reporte de muestras</h2><div className="flex flex-wrap items-end gap-3"><label>Registro desde<input type="date" value={desde} onChange={e=>setDesde(e.target.value)} className={campo}/></label><label>Registro hasta<input type="date" value={hasta} onChange={e=>setHasta(e.target.value)} className={campo}/></label><button className={primario} disabled={ocupado} onClick={consultarReporte}>Consultar</button>{reporte&&<button className={boton} disabled={ocupado} onClick={exportar}>Exportar Excel</button>}</div>{reporte&&<><p>{reporte.length} solicitudes registradas · {reporte.filter(m=>m.estado==='LIBERADA').length} liberadas · Indicadores exclusivos IRFM</p><p className="text-xs text-slate-500">Cohorte por fecha de registro; los tiempos son calendario, sin descontar fines de semana. Excel conserva fechas UTC para cálculo.</p></>}</section>}
  {crear&&<form onSubmit={registrar} className={tarjeta+' space-y-4'}><div className="flex justify-between"><h2 className="font-semibold text-lg">Nueva solicitud IRFM</h2><button type="button" className={boton} onClick={()=>setCrear(false)}>Cerrar</button></div>
   <div className="grid gap-3 md:grid-cols-3">
    {origen?<><label>Cliente<input disabled value={origen.cliente} className={campo}/></label><label>Tipo de aceite / residuo<input disabled value={origen.producto} className={campo}/></label></>:<><label>Cliente<select required name="cliente_id" className={campo}><option value="">Seleccionar cliente</option>{clientes.map(c=><option key={c.id_Persona} value={c.id_Persona}>{c.nombre}</option>)}</select></label><label>Tipo de aceite / residuo<input required name="tipo_aceite" maxLength={200} className={campo}/></label></>}
    <label>Lote<input required name="lote" maxLength={100} placeholder="Lote o SIN LOTE IDENTIFICADO" className={campo}/></label>
    <label>Unidad operativa<input name="unidad_operativa" maxLength={150} className={campo}/></label><label>Oilview (si aplica)<input name="oilview" maxLength={100} className={campo}/></label>
    <label>Prioridad<select name="prioridad" defaultValue="B" className={campo}><option value="A">A · Urgente</option><option value="B">B · Normal</option><option value="C">C · No prioritaria</option></select></label>
    <label className="flex items-center gap-2"><input type="checkbox" checked={cobrable} onChange={e=>setCobrable(e.target.checked)}/> Se cobra el análisis</label>
    {cobrable&&<><label>Importe<input required name="importe" type="number" min="0.01" step="0.01" className={campo}/></label><label>Moneda<select name="moneda" className={campo}><option>MXN</option><option>USD</option><option>EUR</option></select></label></>}
   </div><fieldset className="space-y-2"><legend className="font-semibold">Análisis solicitados ({seleccion.length})</legend><div className="grid gap-2 md:grid-cols-2 lg:grid-cols-3">{catalogo.filter(c=>c.activo).map(c=><label key={c.id} className={'border rounded-md p-2 flex items-center gap-2 '+(seleccion.includes(c.id)?'bg-teal-50 border-teal-500':'border-slate-200')}><input type="checkbox" checked={seleccion.includes(c.id)} onChange={e=>setSeleccion(v=>e.target.checked?[...v,c.id]:v.filter(x=>x!==c.id))}/><span>{c.nombre}{c.metodo&&<small className="block text-slate-500">{c.metodo}</small>}</span></label>)}</div>{!catalogo.some(c=>c.activo)&&<p className="text-sm text-amber-700">IRFM debe habilitar análisis en su catálogo antes de registrar la solicitud.</p>}</fieldset>
   <label>Observaciones / instrucciones específicas<textarea name="observaciones" maxLength={4000} className={campo} rows={3}/></label><button disabled={ocupado||!seleccion.length} className={primario}>Registrar y enviar a IRFM</button></form>}
  <section className={tarjeta+' space-y-3'}>
   <div className="flex flex-wrap gap-2 items-center"><button className={!historial?primario:boton} onClick={()=>{setHistorial(false);setPagina(1);}}>Activas</button><button className={historial?primario:boton} onClick={()=>{setHistorial(true);setPagina(1);}}>Historial</button><input className="border rounded-md px-3 py-2 text-sm flex-1 min-w-36" placeholder="Buscar folio, cliente, lote o ID laboratorio" value={busqueda} onChange={e=>{setBusqueda(e.target.value);setPagina(1);}}/><select className="border rounded-md p-2 text-sm" value={filtro} onChange={e=>{setFiltro(e.target.value);setPagina(1);}}><option value="">Todas las prioridades</option><option>A</option><option>B</option><option>C</option></select></div>
   <div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead className="bg-slate-50 text-slate-600"><tr>{['Folio / ID laboratorio','Cliente / aceite','Prioridad','Estado','Registro','Avance','Tiempo desde recepción',''].map(x=><th key={x} className="p-3 whitespace-nowrap">{x}</th>)}</tr></thead><tbody>{lista.map(m=><tr key={m.id} className="border-t border-slate-200 hover:bg-slate-50"><td className="p-3"><strong>{m.no_muestra}</strong><p className="text-xs text-slate-500">{m.id_laboratorio||'Sin ID IRFM'} · {m.origen}</p></td><td className="p-3">{m.cliente_nombre}<p className="text-xs text-slate-500">{m.tipo_aceite} · {m.lote}</p></td><td className="p-3"><span className={'rounded-full px-2 py-1 font-semibold '+colores[m.prioridad]}>{m.prioridad}</span></td><td className="p-3">{estados[m.estado]}</td><td className="p-3 whitespace-nowrap">{fecha(m.registrado_en)}</td><td className="p-3 whitespace-nowrap">{m.ejecuciones.filter(e=>e.fin).length}/{m.ejecuciones.length}</td><td className="p-3">{tiempo(horas(m.recibido_en,m.liberado_en||m.cancelado_en,now))}</td><td className="p-3"><button className={boton} onClick={()=>void abrir(m.id)}>Ver</button></td></tr>)}</tbody></table>{!lista.length&&<p className="p-6 text-center text-slate-500">No hay solicitudes en esta vista.</p>}</div>
   <div className="flex justify-between items-center text-sm"><span>{total} solicitudes · {historial?'Más recientes primero':'Prioridad A → B → C; dentro de cada prioridad, registro más antiguo primero'}</span><div className="flex gap-2"><button className={boton} disabled={pagina===1} onClick={()=>setPagina(p=>p-1)}>Anterior</button><button className={boton} disabled={pagina*50>=total} onClick={()=>setPagina(p=>p+1)}>Siguiente</button></div></div>
  </section>
  {detalle&&<section className={tarjeta+' space-y-4'}><header className="flex justify-between flex-wrap gap-3"><div><h2 className="text-xl font-bold">{detalle.no_muestra} <span className={'text-sm rounded-full px-2 py-1 '+colores[detalle.prioridad]}>{prioridades[detalle.prioridad]}</span></h2><p>{estados[detalle.estado]} · ID IRFM: {detalle.id_laboratorio||'Pendiente'}</p></div><button className={boton} onClick={()=>{setDetalle(null);setAccion('');}}>Cerrar detalle</button></header>
    <div className="grid gap-3 md:grid-cols-3 text-sm">{[['Cliente',detalle.cliente_nombre],['Tipo de aceite / residuo',detalle.tipo_aceite],['Lote',detalle.lote],['Vendedor / solicitante',detalle.vendedor_nombre||detalle.solicitante_usuario],['Origen',detalle.origen+(detalle.muestra_origen?' · '+(detalle.muestra_origen.no_Muestra||detalle.muestra_id_origen):'')],['Unidad / Oilview',[detalle.unidad_operativa,detalle.oilview].filter(Boolean).join(' · ')||'—'],['Cobro',displayPrecio(detalle)],['Registro',fecha(detalle.registrado_en)],['Recepción',fecha(detalle.recibido_en)],['Liberación',fecha(detalle.liberado_en)],['Tiempo recepción a cierre',tiempo(horas(detalle.recibido_en,detalle.liberado_en||detalle.cancelado_en,now))],['Disposición',detalle.disposicion||'—']].map(([k,v])=><div key={k}><p className="text-slate-500">{k}</p><p className="font-medium break-words">{v}</p></div>)}</div>
    {detalle.observaciones&&<p><b>Instrucciones:</b> {detalle.observaciones}</p>}{detalle.observaciones_irfm&&<p><b>Observaciones IRFM:</b> {detalle.observaciones_irfm}</p>}{detalle.motivo_cancelacion&&<p><b>Cancelación:</b> {detalle.motivo_cancelacion}</p>}
    {principal&&!cerrada(detalle)&&<div className="flex flex-wrap gap-2">{detalle.estado==='SOLICITADA'&&<button className={primario} onClick={()=>setAccion('recibir')}>Recibir muestra</button>}{detalle.estado==='LISTA_LIBERACION'&&<button className={primario} onClick={()=>setAccion('liberar')}>Liberar resultados</button>}<button className={boton} onClick={()=>setAccion('prioridad')}>Cambiar prioridad</button><button className={boton} onClick={()=>setAccion('cobro')}>Actualizar cobro</button><button className={boton+' text-red-700'} onClick={()=>setAccion('cancelar')}>Cancelar</button></div>}
    <h3 className="font-semibold">Análisis solicitados</h3><div className="overflow-x-auto"><table className="text-sm w-full text-left"><thead className="bg-slate-50"><tr>{['Análisis','Inicio','Fin','Duración','Estado','Acción'].map(x=><th key={x} className="p-2">{x}</th>)}</tr></thead><tbody>{detalle.ejecuciones.map(e=><tr key={e.id} className="border-t"><td className="p-2">{e.nombre}{e.metodo&&<p className="text-xs text-slate-500">{e.metodo}</p>}{e.observaciones&&<p className="text-xs">{e.observaciones}</p>}</td><td>{fecha(e.inicio)}</td><td>{fecha(e.fin)}</td><td>{tiempo(horas(e.inicio,e.fin||detalle.cancelado_en,now))}</td><td>{e.fin?'Terminado':cerrada(detalle)?'No terminado':e.inicio?'En proceso':'Pendiente'}</td><td>{principal&&['RECIBIDA','EN_ANALISIS'].includes(detalle.estado)&&(!e.inicio?<button className={boton} disabled={ocupado} onClick={()=>accionDirecta(detalle.id,e.id)}>Iniciar</button>:!e.fin?<button className={boton} onClick={()=>{setAccion('terminar');setEjecucion(e.id);}}>Terminar</button>:null)}</td></tr>)}</tbody></table></div>
    {accion&&principal&&<form onSubmit={confirmarAccion} key={accion+ejecucion} className="rounded border border-teal-200 p-3 bg-teal-50 space-y-3"><h3 className="font-semibold">{({recibir:'Confirmar recepción',liberar:'Liberar muestra',prioridad:'Cambiar prioridad',cobro:'Actualizar el importe',cancelar:'Cancelar solicitud',terminar:'Terminar análisis'} as Record<string,string>)[accion]}</h3>
      {accion==='recibir'&&<><label>ID laboratorio<input name="id_laboratorio" required maxLength={100} className={campo}/></label><label>Oilview<input name="oilview" defaultValue={detalle.oilview||''} maxLength={100} className={campo}/></label></>}
      {accion==='prioridad'&&<><label>Prioridad<select name="prioridad" defaultValue={detalle.prioridad} className={campo}><option>A</option><option>B</option><option>C</option></select></label><label>Motivo<input name="motivo" required maxLength={1000} className={campo}/></label></>}
      {accion==='cobro'&&<><label>¿Se cobra?<select name="cobrable" defaultValue={detalle.cobrable?'si':'no'} className={campo}><option value="no">No</option><option value="si">Sí</option></select></label><label>Importe (si aplica)<input type="number" name="importe" min="0.01" step="0.01" defaultValue={detalle.importe||''} className={campo}/></label><label>Moneda<select name="moneda" defaultValue={detalle.moneda||'MXN'} className={campo}><option>MXN</option><option>USD</option><option>EUR</option></select></label></>}
      {accion==='cancelar'&&<label>Motivo de cancelación<textarea required name="motivo" maxLength={2000} className={campo}/></label>}
      {['liberar','terminar'].includes(accion)&&<label>Observaciones (opcional)<textarea name="observaciones" maxLength={4000} className={campo}/></label>}
      {accion==='liberar'&&<label>Disposición<input name="disposicion" maxLength={150} className={campo}/></label>}
      <div className="flex gap-2"><button className={primario} disabled={ocupado}>Confirmar</button><button type="button" className={boton} onClick={()=>setAccion('')}>Volver</button></div>
    </form>}
    <IrfmReportesPdf key={detalle.id} id={detalle.id} estado={detalle.estado} editar={principal} onActualizado={()=>void refrescar()}/>
    <h3 className="font-semibold">Tiempos por etapa</h3><div className="grid md:grid-cols-4 gap-2">{detalle.tramos?.map(t=><div key={t.id} className="border rounded p-2 text-sm"><b>{estados[t.etapa]??t.etapa}</b><p>{tiempo(horas(t.inicio,t.fin,now))}</p><p className="text-xs text-slate-500">{fecha(t.inicio)} → {fecha(t.fin)}</p></div>)}</div>
    <details><summary className="cursor-pointer font-semibold">Bitácora de acciones ({detalle.eventos?.length||0})</summary><div className="space-y-2 mt-2">{detalle.eventos?.map(ev=>{let d:Record<string,unknown>={};try{d=JSON.parse(ev.detalle||'{}');}catch{}return <div key={ev.id} className="border-b pb-2 text-sm"><b>{ev.accion.replaceAll('_',' ')}</b> · {fecha(ev.fecha)} · {String(d.usuario??'')} {d.motivo?String(d.motivo):''}</div>;})}</div></details>
   </section>}
 </section>;
}

