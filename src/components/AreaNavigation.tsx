'use client';
import { useEffect,useState } from 'react';
import { usePathname } from 'next/navigation';
import { sesionActual } from '@/utils/api';
import { AREAS,areasSesion,abrirArea,tieneLaboratorio,type Area } from '@/utils/areas';
export default function AreaNavigation(){
 const [sesion,setSesion]=useState<any>(null),[error,setError]=useState(''),[ocupado,setOcupado]=useState(false);
 const pathname=usePathname();
 useEffect(()=>{const refresh=()=>setSesion(sesionActual());refresh();window.addEventListener('sesion-cambiada',refresh);window.addEventListener('storage',refresh);return()=>{window.removeEventListener('sesion-cambiada',refresh);window.removeEventListener('storage',refresh);};},[]);
 if(!sesion?.token||sesion.area==='cliente'||['/','/login','/acceso-cliente'].includes(pathname))return null;
 const areas=areasSesion(sesion);
 if(areas.length<2)return null;
 const select=async(v:string)=>{setError('');setOcupado(true);try{if(v==='laboratorio'){await abrirArea(areas.includes('calidad')?'calidad':'irfm','/laboratorio');}else{await abrirArea(v as Area);}}catch(e){setError(e instanceof Error?e.message:'No se pudo cambiar de área.');setOcupado(false);}};
 return <nav aria-label="Áreas de trabajo" className="border-b bg-slate-50 px-4 py-2 text-slate-800"><div className="mx-auto max-w-7xl flex flex-wrap gap-3 items-center">
 <span className="font-semibold">{sesion.usuario}</span><label className="text-sm">Área de trabajo <select aria-label="Cambiar área" className="border rounded px-3 py-2 bg-white" value={pathname==='/laboratorio'?'laboratorio':sesion.area} disabled={ocupado} onChange={e=>void select(e.target.value)}>
 {areas.includes('calidad')&&areas.includes('irfm')&&<option value="laboratorio">Mi laboratorio · UST / IRFM</option>}
 {areas.map(a=><option key={a} value={a}>{AREAS[a].nombre}</option>)}</select></label>
 {tieneLaboratorio(sesion)&&pathname!=='/laboratorio'&&<button className="text-teal-800 font-medium text-sm underline" disabled={ocupado} onClick={()=>void select('laboratorio')}>Mi laboratorio</button>}
 {error&&<span role="alert" className="text-red-700 text-sm">{error}</span>}
 </div></nav>;
}
