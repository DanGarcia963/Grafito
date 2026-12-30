import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ExcelJS from "exceljs";
import ts from "typescript";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
function cargar(path) {
  const code = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
    },
  }).outputText;
  const exports = {};
  new Function("exports", "require", "fetch", code)(
    exports,
    require,
    async (url) => new Response(readFileSync("public" + url)),
  );
  return exports;
}
test("Plantillas de bitácora · cabeceras, fórmulas, marcas y folios individuales", async () => {
  const { libroID } = cargar("src/components/libroID.ts");
  const { plantillaIrfm } = cargar("src/utils/bitacorasLaboratorio.ts");
  const dia = "2026-12-30T16:15:00.000Z";
  const contenido = await libroID({
    periodo: "Diciembre",
    kpi: {},
    personas: [],
    equipos: [],
    frecuencia: [],
    solicitudes: [
      {
        folio: "SID-2026-0001",
        trabajo: "SERVICIO",
        prioridad: "BAJA",
        creado_en: dia,
        envio_ventas_en: dia,
        muestras: [true, false].map((id_cobrable, i) => ({
          no_Muestra: "ID-2026-000" + (i + 1),
          id_cobrable,
          productos_materiales: { nombre_Producto: "Aceite" },
          fecha_ingreso_laboratorio: dia,
          id_ejecuciones: [
            {
              nombre: "Análisis",
              tramos: [],
              pruebas: [],
              inicio: dia,
              fin: dia,
              valor: 0,
            },
          ],
        })),
      },
    ],
  });
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(contenido);
  const hoja = libro.worksheets[0];
  assert.equal(hoja.getImages().length, 1);
  assert.equal(hoja.getCell("A9").text, "VENDEDOR");
  assert.equal(hoja.getCell("D11").text, "ID-2026-0002");
  assert.equal(hoja.getCell("G10").text, "AA");
  assert.equal(hoja.getCell("G11").text, "C");
  assert.equal(
    hoja.getCell("S10").value.toISOString(),
    "2026-12-30T10:15:00.000Z",
  );
  assert.match(hoja.getCell("M10").formula, /COUNT/);
  assert.equal(libro.worksheets[2].getCell("Q4").value, 0);
  assert.doesNotMatch(hoja.getCell("A1").text, /IRFM/);
  const wb = new ExcelJS.Workbook();
  await plantillaIrfm(wb, "IRFM", [
    { no_muestra: "001-UST-IDI-A", registrado_en: dia, ejecuciones: [] },
  ]);
  const copia = new ExcelJS.Workbook();
  await copia.xlsx.load(await wb.xlsx.writeBuffer());
  const irfm = copia.worksheets[0];
  assert.equal(irfm.getImages().length, 2);
  assert.match(irfm.getCell("A1").text, /UST\/IRFM\/FO-12-02/);
  assert.equal(irfm.getCell("I9").text, "RECEPCIÓN DE LABORATORIO");
  assert.equal(
    irfm.getCell("H10").value.toISOString(),
    "2026-12-30T10:15:00.000Z",
  );
  assert.match(irfm.getCell("M10").formula, /COUNT/);
  assert.deepEqual(
    Buffer.from(libro.model.media[0].buffer),
    readFileSync("public/brand/bitacora-ust.jpg"),
  );
});
