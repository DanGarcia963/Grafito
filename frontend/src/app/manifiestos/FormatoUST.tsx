'use client';
import {useRef,useState,useEffect} from 'react';
import {API_URL,apiFetch} from '@/utils/api';
const campos:Record<string,string>={"registro_ambiental":"Registro ambiental","domicilio_generador":"Domicilio del generador","municipio":"Municipio o delegación","telefono_generador":"Teléfono del generador","estado":"Estado del generador","cretib":"Características CRETIB del residuo 1","capacidad_1":"Capacidad 1 (con unidad)","tipo_1":"Tipo de envase 1","cantidad_1":"Cantidad declarada 1","unidad_1":"Unidad 1","residuo_2":"Residuo 2 y CRETIB","capacidad_2":"Capacidad 2 (con unidad)","tipo_2":"Tipo de envase 2","cantidad_2":"Cantidad declarada 2","unidad_2":"Unidad 2","residuo_3":"Residuo 3 y CRETIB","capacidad_3":"Capacidad 3 (con unidad)","tipo_3":"Tipo de envase 3","cantidad_3":"Cantidad declarada 3","unidad_3":"Unidad 3","domicilio_transportista":"Domicilio del transportista","telefono_transportista":"Teléfono del transportista","fecha_embarque":"Fecha de embarque","ruta":"Ruta","vehiculo":"Tipo de vehículo"};
export type DatosFijosUST = {
  destino_razon_social: string;
  destino_autorizacion: string;
  formato_ust: { direccion_destinatario: string; instrucciones: string };
};

export function DestinatarioUST({ datos }: { datos?: DatosFijosUST }) {
  if (!datos) return null;
  return <section className="space-y-2 rounded-lg border border-teal-900 bg-teal-950/30 p-3 text-xs sm:col-span-2">
    <h3 className="font-semibold text-teal-200">Destinatario e instrucciones · Datos automáticos</h3>
    <dl className="grid gap-2 text-slate-200 sm:grid-cols-2">
      <div><dt className="text-slate-400">Razón social</dt><dd>{datos.destino_razon_social}</dd></div>
      <div><dt className="text-slate-400">Autorización SEMARNAT</dt><dd>{datos.destino_autorizacion}</dd></div>
      <div className="sm:col-span-2"><dt className="text-slate-400">Dirección</dt><dd>{datos.formato_ust.direccion_destinatario}</dd></div>
      <div className="sm:col-span-2"><dt className="text-slate-400">Instrucciones especiales</dt><dd>{datos.formato_ust.instrucciones}</dd></div>
    </dl>
  </section>;
}

export function CamposUST({datos,peso,conResiduos=true}:{datos?:Record<string,string>;peso?:string|null;conResiduos?:boolean}){
 return <details open className="rounded-lg border border-teal-800 p-3">
  <summary className="cursor-pointer text-teal-200">{conResiduos?'Formato UST · Generador, envases y ruta':'Formato UST · Generador y ruta'}</summary>
  <p className="my-2 text-xs">{conResiduos
    ? 'El primer residuo corresponde al producto seleccionado. Registra hasta tres residuos. Si son varios, desglosa la cantidad de cada uno. Usa las unidades del documento de origen.'
    : 'La empresa generadora captura los residuos, envases y cantidades en el portal del operador al firmar.'}</p>
  <div className="grid gap-3 sm:grid-cols-2">{Object.entries(campos).filter(([k])=>conResiduos || (k!=='cretib'&&!/_[123]$/.test(k))).map(([k,title])=>
   <label key={k}>{title}<input className="field" name={'ust_'+k} type={k==='fecha_embarque'?'date':k.startsWith('cantidad_')?'number':'text'} min={k.startsWith('cantidad_')?'0.0001':undefined} step={k.startsWith('cantidad_')?'0.0001':undefined}
    defaultValue={datos?.[k]??(k==='cantidad_1'?peso||'':k==='unidad_1'&&peso?'kg':'')} maxLength={180}/></label>)}</div>
 </details>
}
export function VisorUST({id,version,adjunto=false}:{id:number;version?:number;adjunto?:boolean}){
 const [url,setUrl]=useState(''),[error,setError]=useState('');
 useEffect(()=>{
  let mounted=true,src='';
  apiFetch(adjunto ? API_URL+'/api/manifiestos/'+id+'/documento/manifiesto' : API_URL+'/api/operador/'+id+(version?'/version/'+version:'/pdf')).then(async r=>{
   if(!r.ok)throw Error('No se pudo abrir el PDF.');
   const blob=await r.blob();if(mounted){src=URL.createObjectURL(blob);setUrl(src);}
  }).catch(()=>{if(mounted)setError('No se pudo abrir el PDF.');});
  return ()=>{mounted=false;if(src)URL.revokeObjectURL(src)};
 },[id,version,adjunto]);
 return url?<div><a href={url} download={'Manifiesto-UST-'+id+'.pdf'} className="text-teal-300 underline">Descargar PDF</a>
 <iframe src={url} className="mt-2 h-[58vh] w-full rounded" title="Manifiesto UST"/></div>:<p>{error||'Cargando documento…'}</p>
}
function mascara(c:HTMLCanvasElement){
 const p=c.getContext('2d')!.getImageData(0,0,480,144).data,out=new Uint8Array(8640);
 for(let i=0;i<480*144;i++){const j=i*4;if(p[j+3]>45&&p[j]+p[j+1]+p[j+2]<650)out[i>>3]|=128>>(i%8)}
 if(out.filter(Boolean).length<12)throw Error('Falta una firma o un sello legible.');
 return btoa(String.fromCharCode(...out));
}
export function FirmaUST({onConfirm,busy}:{onConfirm:(body:Record<string,unknown>)=>Promise<void>;busy:boolean}){
 const firma=useRef<HTMLCanvasElement>(null),sello=useRef<HTMLCanvasElement>(null),dibujando=useRef(false);
 const [error,setError]=useState(''),[metodo,setMetodo]=useState('TRAZO');
 async function cargar(file:File|undefined,c:HTMLCanvasElement|null){
  if(!file||!c)return;
  try{
   if(file.type!=='image/png'||file.size>2000000)throw Error();
   const img=await createImageBitmap(file),ctx=c.getContext('2d')!,f=Math.min(478/img.width,142/img.height);
   ctx.clearRect(0,0,480,144);ctx.drawImage(img,(480-img.width*f)/2,(144-img.height*f)/2,img.width*f,img.height*f);img.close();
   mascara(c);if(c===firma.current)setMetodo('PNG');setError('');
  }catch{c.getContext('2d')!.clearRect(0,0,480,144);setError('Selecciona un PNG legible de hasta 2 MB.')}
 }
 return <form className="mt-4 space-y-3" onSubmit={async e=>{
  e.preventDefault();setError('');
  try{const form=new FormData(e.currentTarget);await onConfirm({nombre:form.get('nombre'),cargo:form.get('cargo'),acepto:true,metodo,imagen:mascara(firma.current!),sello:mascara(sello.current!)})}
  catch(err){setError(err instanceof Error?err.message:'Revisa los datos.')}
 }}>
 <label>Nombre de quien recibe<input className="field" name="nombre" maxLength={150} required/></label>
 <label>Cargo<input className="field" name="cargo" maxLength={100} required/></label>
 <p>Dibuja la firma del destinatario o importa un PNG.</p>
 <canvas className="w-full max-w-lg rounded bg-white touch-none" width={480} height={144} ref={firma}
 onPointerDown={e=>{const c=e.currentTarget,x=c.getContext('2d')!;c.setPointerCapture(e.pointerId);if(metodo==='PNG')x.clearRect(0,0,480,144);setMetodo('TRAZO');dibujando.current=true;x.beginPath();x.moveTo(e.nativeEvent.offsetX*480/c.clientWidth,e.nativeEvent.offsetY*144/c.clientHeight)}}
 onPointerMove={e=>{if(!dibujando.current)return;const c=e.currentTarget,x=c.getContext('2d')!;x.lineWidth=2.5;x.lineTo(e.nativeEvent.offsetX*480/c.clientWidth,e.nativeEvent.offsetY*144/c.clientHeight);x.stroke()}}
 onPointerUp={()=>{dibujando.current=false}} onPointerCancel={()=>{dibujando.current=false}}/>
 <button type="button" className="block text-teal-200" onClick={()=>firma.current?.getContext('2d')?.clearRect(0,0,480,144)}>Limpiar firma</button>
 <label>Firma PNG<input className="field" type="file" accept="image/png" onChange={e=>void cargar(e.target.files?.[0],firma.current)}/></label>
 <label>Sello del destinatario (PNG obligatorio)<input className="field" type="file" required accept="image/png" onChange={e=>void cargar(e.target.files?.[0],sello.current)}/></label>
 <canvas className="block w-52 rounded bg-white" width={480} height={144} ref={sello}/>
 <label className="block"><input type="checkbox" required/> Confirmo la recepción y mi autorización para firmar y sellar este manifiesto.</label>
 {error&&<p role="alert" className="text-red-300">{error}</p>}
 <button className="rounded bg-teal-700 p-3" disabled={busy}>Firmar PDF y enviar a Resguardo</button></form>
}
