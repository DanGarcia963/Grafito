// Un detalle tiene una única selección vigente; una respuesta atrasada nunca
// cambia la selección, ni puede reabrir un panel que el usuario cerró.
export function crearControlDetalle(){
 let seleccionado:number|null=null,version=0;
 return {
  abrir(id:number){seleccionado=id;version++;},
  cerrar(){seleccionado=null;version++;},
  actual(){return seleccionado;},
  iniciar(id:number){return seleccionado===id?++version:null;},
  vigente(id:number,solicitud:number|null){return solicitud!==null&&seleccionado===id&&version===solicitud;}
 };
}
