import type { Workbook, Worksheet } from "exceljs";

export function fechaMX(v?: string | null) {
  if (!v) return null;
  const partes = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Mexico_City",
    dateStyle: "short",
    timeStyle: "medium",
  }).format(new Date(v));
  return new Date(partes.replace(" ", "T") + "Z");
}
function cabecera(ws: Worksheet, n: number) {
  const row = ws.getRow(n);
  row.height = n === 9 ? 52 : 34;
  row.eachCell((c) => {
    c.font = {
      name: "Calibri",
      bold: true,
      size: n === 9 ? 14 : 11,
      color: { argb: "FFFFFFFF" },
    };
    c.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: n === 9 ? "FF00B0F0" : "FF155974" },
    };
    c.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
  });
  ws.views = [{ state: "frozen", xSplit: n === 9 ? 2 : 1, ySplit: n }];
  ws.autoFilter = {
    from: { row: n, column: 1 },
    to: { row: Math.max(n, ws.rowCount), column: row.cellCount },
  };
  ws.columns.forEach((c, i) => {
    c.width =
      n === 9
        ? [22, 32, 24, 26, 22, 32, 25, 23, 23, 22, 23, 17, 19, 24, 48][i] || 24
        : 25;
  });
  ws.eachRow((r, i) => {
    if (i <= n) return;
    r.height = n === 9 ? 42 : 30;
    r.eachCell((c) => {
      c.alignment = { vertical: "middle", wrapText: true };
      if (i % 2 === 0)
        c.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFEFF8FC" },
        };
      if (c.value instanceof Date) c.numFmt = "dd/mm/yyyy hh:mm";
    });
  });
}
async function logo(wb: Workbook, ws: Worksheet, marca: "ust" | "irfm") {
  const response = await fetch("/brand/bitacora-" + marca + ".jpg");
  if (!response.ok)
    throw new Error("No se pudo cargar el logotipo de " + marca.toUpperCase());
  const bytes = new Uint8Array(await response.arrayBuffer());
  let binary = "";
  for (const n of bytes) binary += String.fromCharCode(n);
  const id = wb.addImage({
    extension: "jpeg",
    base64: "data:image/jpeg;base64," + btoa(binary),
  });
  ws.addImage(id, {
    tl: { col: marca === "ust" ? 14.25 : 0.12, row: 1 },
    ext:
      marca === "ust" ? { width: 240, height: 88 } : { width: 186, height: 87 },
  });
}
// La primera hoja sigue la referencia FO-12-02. No se incorporan sus registros de ejemplo.
export async function plantilla(wb: Workbook, marca: string, filas: any[][]) {
  const irfm = marca === "IRFM";
  const ws = wb.addWorksheet("Bitácora " + marca, {
    pageSetup: {
      orientation: "landscape",
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: "1:9",
    },
  });
  ws.mergeCells("A1:J8");
  const t = ws.getCell("A1");
  t.value =
    "BITÁCORA DE CONTROL DE ANÁLISIS Y ENTREGA DE RESULTADOS\n" +
    (irfm ? "UST/IRFM/FO-12-02\nRev. 02" : "LABORATORIO UST");
  t.font = {
    name: "Calibri",
    size: 14,
    bold: true,
    color: { argb: "FF0070C0" },
  };
  t.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
  ws.getRow(9).values = [
    "VENDEDOR",
    "CLIENTE",
    "UNIDAD OPERATIVA",
    "ID LABORATORIO",
    "OILVIEW",
    "TIPO DE ACEITE",
    "LOTE",
    "REGISTRO",
    "RECEPCIÓN DE LABORATORIO",
    "SPECTROIL",
    "LIBERACIÓN",
    "DÍA",
    "TOTAL DE HORAS",
    "DISPOSICIÓN",
    "OBSERVACIONES",
    "NO. MUESTRA",
    "PRIORIDAD",
    "ESTADO",
    "MUESTRA I+D",
  ];
  filas.forEach((f) => {
    const row = ws.addRow(f),
      i = row.number;
    row.getCell(12).value = {
      formula: `IF(COUNT(K${i}),TEXT(K${i},"dddd"),"")`,
    };
    row.getCell(13).value = {
      formula: `IF(COUNT(I${i},K${i})=2,(K${i}-I${i})*24,"")`,
    };
    row.getCell(13).numFmt = "0.00";
  });
  cabecera(ws, 9);
  await logo(wb, ws, "ust");
  if (irfm) await logo(wb, ws, "irfm");
  wb.calcProperties.fullCalcOnLoad = true;
  return ws;
}
export async function plantillaIrfm(
  wb: Workbook,
  marca: string,
  muestras: any[],
) {
  return plantilla(
    wb,
    marca,
    muestras.map((m) => [
      m.vendedor_nombre,
      m.cliente_nombre,
      m.unidad_operativa,
      m.id_laboratorio,
      m.oilview,
      m.tipo_aceite,
      m.lote,
      fechaMX(m.registrado_en),
      fechaMX(m.recibido_en),
      fechaMX(m.ejecuciones.find((x: any) => /spectroil/i.test(x.nombre))?.fin),
      fechaMX(m.liberado_en),
      null,
      null,
      m.disposicion,
      [m.observaciones, m.observaciones_irfm].filter(Boolean).join(" · "),
      m.no_muestra,
      m.prioridad,
      m.estado,
      m.muestra_origen?.no_Muestra,
    ]),
  );
}
