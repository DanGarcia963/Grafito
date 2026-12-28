const { test } = require('node:test');
const assert = require('node:assert/strict');
const { CalidadService } = require('../dist/calidad/calidad.service');
async function calcular(categoria,nombre,entradas) {
 let resultado;
 const prisma={
  muestras:{findUnique:async()=>({producto_id:1,categoria_Muestra:categoria,productos_materiales:{nombre_Producto:'ORSA GRAFITO'},lotes_produccion:null})},
  parametros_laboratorio:{findUnique:async()=>({tipo_Dato:'NUMERICO',nombre_Parametro:nombre})},
  especificaciones_producto:{findFirst:async()=>null},
  resultado_analisis:{createMany:async({data})=>{resultado=data[0];return {count:data.length};}},
 };
 const servicio=new CalidadService(prisma,{},{});
 const res=await servicio.crearResultadosMuestraCalidad({ciclo_analisis:1,id_Muestra:1,mediciones:[{id_Parametro:2,entradas}]});
 return {res,resultado};
}
test('Calidad: humedad inicial ×10 y evaporación/desmetalización ×4',async()=>{
 const inicial=await calcular('MUESTRA_INICIAL','HUMEDAD',{medicion:'2.25'});
 const final=await calcular('MUESTRA_EVAPOR_DESMETAL','HUMEDAD',{medicion:'2.25'});
 assert.equal(inicial.resultado.valor_Obtenido_Num.toFixed(4),'22.5000');
 assert.equal(final.resultado.valor_Obtenido_Num.toFixed(4),'9.0000');
 assert.equal(inicial.resultado.calculo_aplicado.version,2);
 assert.equal(final.resultado.calculo_aplicado.version,2);
});
test('Calidad: GE captura peso lleno; no suma el picnómetro vacío',async()=>{
 const {res,resultado}=await calcular('MUESTRA_AJUSTADO','GRAVEDAD ESPECÍFICA',{picometroLleno:'150.5',picometroVacio:'65.2'});
 assert.equal(res.success,true);
 assert.equal(resultado.valor_Obtenido_Num.toFixed(4),(85.3/97.4729).toFixed(4));
 assert.deepEqual(resultado.calculo_aplicado.entradas,{picometroLleno:'150.5',picometroVacio:'65.2'});
 assert.equal(resultado.calculo_aplicado.version,2);
 assert.equal((await calcular('MUESTRA_AJUSTADO','GRAVEDAD ESPECIFICA',{picometroLleno:'50',picometroVacio:'65'})).res.success,false);
 assert.equal((await calcular('MUESTRA_AJUSTADO','GRAVEDAD ESPECIFICA',{masaMuestra:'85.3',picometroVacio:'65.2'})).res.success,false);
});
