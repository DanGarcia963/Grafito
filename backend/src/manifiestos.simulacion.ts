import { camposDocumentoUST, camposUST, pdfRecoleccion, type Datos, type Firma } from './recoleccion.pdf';
import { declararResiduos } from './manifiestos.residuos';
import { DESTINO_UST, FORMATO_FIJO_UST } from './manifiestos.emision';
import simulacion from './manifiestos.simulacion.json';

type Caso = (typeof simulacion.casos)[number];
type Marca = 'generador' | 'operador' | 'destinatario' | 'sello';
type Avance = Partial<Record<'emitido'|'vinculada'|'declarado'|'firmasTraslado'|'enPlanta'|'pesado'|'corregido'|'validado'|'firmado'|'resguardado', boolean>>;
export const trazosSimulacion: Record<Marca, number[][]> = {
  generador: [[60,98,92,35,105,28,120,90,140,55,170,96,195,53,230,81,278,42,300,76,330,47,362,70,420,39],[65,112,190,103,305,99,420,92]],
  operador: [[52,95,105,40,125,30,138,65,100,106,160,75,190,44,210,83,240,50,275,95,302,52,340,77,365,42,421,69],[90,114,250,104,414,106]],
  destinatario: [[53,100,105,32,132,90,154,48,180,102,208,53,227,70,250,55,280,96,312,42,344,75,391,34,422,81],[65,113,230,103,414,94]],
  sello: [[78,25,402,25,402,119,78,119,78,25],[106,42,374,42,374,102,106,102,106,42],[133,57,133,86,149,86,157,71,149,57,133,57],[172,57,172,86,193,86],[172,71,190,71],[172,57,193,57],[209,86,209,57,224,73,238,57,238,86],[252,57,276,57,276,86,252,86,252,57]],
};

// Misma geometría de marcas que usa el PDF real; los trazos son ficticios.
function mascara(marca: Marca) {
  const bits = Buffer.alloc(8640);
  const punto=(x:number,y:number)=>{
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
      const px=Math.round(x)+dx,py=Math.round(y)+dy;
      if(px>=0&&px<480&&py>=0&&py<144){const i=py*480+px;bits[i>>3]|=128>>(i%8);}
    }
  };
  for(const t of trazosSimulacion[marca])for(let i=2;i<t.length;i+=2){
    const dx=t[i]-t[i-2],dy=t[i+1]-t[i-1],n=Math.max(1,Math.ceil(Math.hypot(dx,dy)));
    for(let k=0;k<=n;k++)punto(t[i-2]+dx*k/n,t[i-1]+dy*k/n);
  }
  return bits.toString('base64');
}
const firma=(marca:Marca,nombre:string,cargo:string):Firma=>({
  nombre,cargo,imagen:mascara(marca),metodo:'SIMULACION',fecha:'2026-12-17T00:00:00Z',recibido:'2026-12-17T00:00:00Z',
});

export function estadoSimulacion(caso: Caso, indice: number) {
  const pasos=caso.pasos.slice(0,indice+1).map(id=>simulacion.eventos[id as keyof typeof simulacion.eventos]);
  return pasos.reduce<Avance>((prev,p)=>({...prev,...('cambios' in p?p.cambios:{})}),{});
}

export function documentoSimulacion(caso: Caso, indice:number) {
  const avance=estadoSimulacion(caso,indice);
  const ejemplo=simulacion.ejemplo;
  const datos:Datos={
    Folio:avance.emitido?caso.folio:'',
    Generador:caso.cliente, Residuo:'',
    'Peso previsto (kg)':String(caso.previsto),
    'Peso recibido (kg)':avance.pesado?String(caso.recibido):'',
    'Fecha de recepción':avance.enPlanta?ejemplo.fecha:'',
    Destino:DESTINO_UST.destino_razon_social,'SEMARNAT destino':DESTINO_UST.destino_autorizacion,
    'Dirección del destinatario':FORMATO_FIJO_UST.direccion_destinatario,'Instrucciones especiales':FORMATO_FIJO_UST.instrucciones,
    Transportista:avance.emitido?ejemplo.transportista:'',
    'Registro SCT':avance.emitido?ejemplo.registroSCT:'',
    'SEMARNAT transporte':avance.emitido?ejemplo.autorizacion:'',
    Operador:avance.emitido?(caso.operador||''):'',
    Placas:avance.emitido?(avance.corregido?caso.placasCorregidas||'':caso.placas||''):'',
    'Fecha de embarque':avance.firmasTraslado||avance.corregido?'2026-12-17':'',
    Ruta:avance.emitido?ejemplo.ruta:'',
    'Tipo de vehículo':avance.emitido?ejemplo.vehiculo:'',
  };
  if (avance.declarado) {
    const declaracion=declararResiduos(caso.residuos,{});
    datos.Residuo=declaracion.nombre_residuo;
    for(const [clave,valor] of Object.entries(declaracion.formato_ust)) datos[camposUST[clave]]=valor;
  }
  const op=avance.firmasTraslado?firma('operador',caso.operador||'Operador de prueba','Operador'):undefined;
  const gen=avance.firmasTraslado||caso.pasos[indice]==='declarar'?firma('generador',ejemplo.responsable,'Generador'):undefined;
  const dest=avance.firmado?firma('destinatario',ejemplo.receptor,'Responsable de recepción'):undefined;
  const sello=dest?mascara('sello'):undefined;
  const campos=camposDocumentoUST(datos,op,gen,dest);
  const marcas:Marca[]=[...(gen?['generador' as const]:[]),...(op?['operador' as const]:[]),...(dest?['destinatario' as const,'sello' as const]:[])];
  return {campos,marcas,datos,op,gen,dest,sello,avance};
}

export function vistasSimulacion() {
  return Object.fromEntries(simulacion.casos.filter(c=>c.id!=='gkn').map(c=>[c.id,c.pasos.map((_,i)=>{
    const {campos,marcas}=documentoSimulacion(c,i);
    return {campos,marcas};
  })]));
}

export function pdfSimulacion(caso: Caso, indice:number) {
  const d=documentoSimulacion(caso,indice);
  return pdfRecoleccion(d.datos,'simulacion',d.op,d.gen,d.dest,d.sello,true);
}
