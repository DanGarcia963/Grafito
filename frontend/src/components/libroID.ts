import ExcelJS from "exceljs";

// Plantilla de referencia, fila 9 para encabezados. Fechas civiles de la planta.
const fecha = (v: string | null) =>
  v ? new Date(new Date(v).getTime() - 6 * 3600000) : null;
const directo = (x: any) =>
  x.personas_muestras_vendedor_idTopersonas?.nombre || "Interno";
const cliente = (x: any) =>
  x.personas_muestras_cliente_idTopersonas?.nombre || "UST";
const unir = (v: string[]) => Array.from(new Set(v.filter(Boolean))).join(", ");
const fondo = (argb: string): ExcelJS.Fill => ({
  type: "pattern",
  pattern: "solid",
  fgColor: { argb },
});
export async function libroID(r: any) {
  const wb = new ExcelJS.Workbook();
  const resp = await fetch("/brand/bitacora-ust.jpg");
  if (!resp.ok) throw new Error("No se pudo cargar el logotipo de UST");
  const logo = wb.addImage({
    buffer: await resp.arrayBuffer(),
    extension: "jpeg",
  });
  const hoja = (nombre: string, columnas: string[], principal = false) => {
    const y = principal ? 9 : 3;
    const w = wb.addWorksheet(nombre, {
      views: [{ state: "frozen", xSplit: 2, ySplit: y }],
      pageSetup: {
        orientation: "landscape",
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
      },
    });
    w.mergeCells(principal ? "A1:J8" : "A1:F2");
    const titulo = w.getCell("A1");
    titulo.value =
      (principal
        ? "BITÁCORA DE CONTROL DE ANÁLISIS Y ENTREGA DE RESULTADOS\nUS TECHNOLOGIES · INVESTIGACIÓN Y DESARROLLO"
        : nombre.toUpperCase() + " · I+D") +
      "\n" +
      r.periodo +
      " · Hora de Ciudad de México";
    titulo.alignment = {
      horizontal: "center",
      vertical: "middle",
      wrapText: true,
    };
    titulo.font = {
      name: "Calibri",
      size: principal ? 14 : 12,
      bold: true,
      color: { argb: "FF123965" },
    };
    if (principal)
      w.addImage(logo, {
        tl: { col: 14.2, row: 1 },
        ext: { width: 224, height: 82 },
      });
    const h = w.getRow(y);
    h.values = columnas;
    h.height = principal ? 52 : 35;
    h.eachCell((c, i) => {
      c.fill = fondo("FF00B0F0");
      c.font = {
        bold: true,
        name: "Calibri",
        size: principal ? 14 : 11,
        color: { argb: "FFFFFFFF" },
      };
      c.alignment = {
        horizontal: "center",
        vertical: "middle",
        wrapText: true,
      };
      w.getColumn(i).width =
        /observa|objetivo|análisis|producto|material|cliente|resultado|nombre|tipo de aceite/i.test(
          String(c.value),
        )
          ? 36
          : 23;
    });
    w.autoFilter = {
      from: { row: y, column: 1 },
      to: { row: y, column: columnas.length },
    };
    return w;
  };
  const muestras = hoja(
    "Muestras",
    [
      "VENDEDOR",
      "CLIENTE",
      "SOLICITUD",
      "ID LABORATORIO",
      "TIPO DE TRABAJO",
      "TIPO DE ACEITE",
      "PRIORIDAD",
      "REGISTRO",
      "RECEPCIÓN DE LABORATORIO",
      "INICIO DE ANÁLISIS",
      "LIBERACIÓN",
      "DÍA",
      "TOTAL DE HORAS",
      "DICTAMEN",
      "OBSERVACIONES",
      "COBRABLE",
      "COMPROMISO",
      "ENTREGA",
      "ENVÍO A VENTAS",
      "MUESTRAS EN SOLICITUD",
      "OBJETIVO",
      "ORIGEN DEL CLIENTE",
    ],
    true,
  );
  const general = hoja("Solicitudes", [
    "Folio",
    "Vendedor",
    "Cliente",
    "Origen",
    "Trabajo",
    "Prioridad base",
    "Objetivo",
    "Muestras",
    "Cobrables",
    "Registro",
    "Primera recepción",
    "Compromiso",
    "Disponible en Ventas",
    "Envío al cliente",
    "Dictamen",
    "Productos",
    "Análisis solicitados",
    "Análisis realizados",
    "Responsables",
    "Observaciones",
  ]);
  const procesos = hoja("Ejecuciones", [
    "Folio",
    "Muestra",
    "Ciclo",
    "Etapa",
    "Análisis",
    "Asignado",
    "Ejecutor",
    "Validó",
    "Disponible",
    "Inicio",
    "Fin",
    "Estándar (min)",
    "Espera (min)",
    "Intervención (min)",
    "Equipo (min)",
    "Resultado",
    "Valor beta",
    "Unidad",
    "Observaciones",
    "Formulaciones",
    "Equipo utilizado",
  ]);
  const recursos = hoja("Recursos", [
    "Muestra",
    "Ciclo",
    "Análisis",
    "Tipo",
    "Nombre",
    "Equipo",
    "Inicio",
    "Fin",
    "Horas",
    "Motivo",
  ]);
  const indicadores = hoja("Indicadores", [
    "Tipo",
    "Nombre",
    "Valor",
    "Horas efectivas u ocupadas",
    "Horas disponibles",
    "Porcentaje",
    "Productividad (análisis/h)",
    "Horas previstas o paro",
  ]);
  const formula = (formula: string) => ({ formula });
  const agregar = (w: ExcelJS.Worksheet, v: any[]) => {
    const row = w.addRow(v);
    row.height = 33;
    row.eachCell((c) => {
      c.alignment = { vertical: "middle", wrapText: true };
      if (c.value instanceof Date) c.numFmt = "dd/mm/yyyy hh:mm";
      else if (
        c.type === ExcelJS.ValueType.Formula ||
        typeof c.value === "number"
      )
        c.numFmt = "0.##";
      if (row.number % 2 === 0) c.fill = fondo("FFEAF6FC");
    });
    return row;
  };
  for (const s of r.solicitudes) {
    const a = s.muestras[0],
      todos = s.muestras.flatMap((m: any) => m.id_ejecuciones);
    const recepciones = s.muestras
      .map((m: any) => m.fecha_ingreso_laboratorio)
      .filter(Boolean)
      .sort();
    agregar(general, [
      s.folio,
      directo(a),
      cliente(a),
      s.origen,
      s.trabajo,
      unir(
        s.muestras.map((m: any) =>
          m.id_cobrable
            ? "AA"
            : m.oportunidad_id
              ? "A"
              : s.prioridad === "BAJA"
                ? "C"
                : s.prioridad === "MEDIA"
                  ? "B"
                  : "A",
        ),
      ),
      s.objetivo,
      s.muestras.length,
      s.muestras.filter((m: any) => m.id_cobrable).length,
      fecha(s.creado_en),
      fecha(recepciones[0]),
      fecha(s.compromiso),
      fecha(s.liberada_en),
      fecha(s.enviada_cliente_en),
      s.dictamen || "Pendiente",
      unir(s.muestras.map((m: any) => m.productos_materiales.nombre_Producto)),
      todos.map((p: any) => p.nombre).join(", "),
      todos
        .filter((p: any) => p.fin)
        .map((p: any) => p.nombre)
        .join(", "),
      unir(todos.map((p: any) => p.asignado?.nombre)),
      a.observaciones,
    ]);
    for (const m of s.muestras) {
      const i = muestras.rowCount + 1;
      const ini = m.id_ejecuciones
        .map((p: any) => p.inicio)
        .filter(Boolean)
        .sort()[0];
      const row = agregar(muestras, [
        directo(m),
        cliente(m),
        s.folio,
        m.no_Muestra,
        s.trabajo,
        m.productos_materiales.nombre_Producto,
        m.id_cobrable
          ? "AA"
          : m.oportunidad_id
            ? "A"
            : s.prioridad === "BAJA"
              ? "C"
              : s.prioridad === "MEDIA"
                ? "B"
                : "A",
        fecha(s.creado_en),
        fecha(m.fecha_ingreso_laboratorio),
        fecha(ini),
        fecha(s.liberada_en),
        formula(`IF(I${i}="","",TEXT(I${i},"dddd"))`),
        formula(`IF(COUNT(I${i},K${i})=2,(K${i}-I${i})*24,"")`),
        m.estado_Muestra,
        m.observaciones,
        m.id_cobrable ? "Sí" : "No",
        fecha(s.compromiso),
        formula(
          `IF(Q${i}="","Sin plazo",IF(K${i}="","Pendiente",IF(K${i}<=Q${i},"En tiempo","Fuera de plazo")))`,
        ),
        fecha(s.envio_ventas_en),
        s.muestras.length,
        s.objetivo,
        s.origen,
      ]);
      if (s.compromiso && s.liberada_en)
        row.getCell(18).fill = fondo(
          s.liberada_en <= s.compromiso ? "FFC6EFCE" : "FFFFC7CE",
        );
      for (const p of m.id_ejecuciones) {
        const minutos = (tipo: string) =>
          p.tramos
            .filter((x: any) => x.tipo === tipo && x.fin)
            .reduce(
              (n: number, x: any) =>
                n + (Date.parse(x.fin) - Date.parse(x.inicio)) / 60000,
              0,
            );
        const espera =
          p.inicio && p.disponible_desde
            ? (Date.parse(p.inicio) - Date.parse(p.disponible_desde)) / 60000 +
              minutos("ESPERA")
            : null;
        agregar(procesos, [
          s.folio,
          m.no_Muestra,
          p.ciclo,
          p.etapa,
          p.nombre,
          p.asignado?.nombre,
          p.ejecutor?.nombre,
          p.validado_por,
          fecha(p.disponible_desde),
          fecha(p.inicio),
          fecha(p.fin),
          p.estandar_segundos ? p.estandar_segundos / 60 : null,
          espera,
          minutos("PERSONA"),
          minutos("EQUIPO"),
          p.resultado,
          p.valor == null ? null : Number(p.valor),
          p.unidad,
          p.observaciones,
          p.pruebas
            .map(
              (f: any) =>
                "#" +
                f.prueba +
                " " +
                f.materiales
                  .map((x: any) => x.nombre + " " + x.cantidad + " " + x.unidad)
                  .join(", ") +
                " · " +
                f.resultado,
            )
            .join("\n"),
          unir(
            p.tramos
              .filter((t: any) => t.tipo === "EQUIPO")
              .map((t: any) => t.equipo?.nombre),
          ),
        ]);
        for (const t of p.tramos) {
          const j = recursos.rowCount + 1;
          agregar(recursos, [
            m.no_Muestra,
            p.ciclo,
            p.nombre,
            t.tipo,
            t.usuario,
            t.equipo?.codigo,
            fecha(t.inicio),
            fecha(t.fin),
            formula(`IF(COUNT(G${j}:H${j})=2,(H${j}-G${j})*24,"")`),
            t.motivo,
          ]);
        }
      }
    }
  }
  for (const [k, v] of Object.entries(r.kpi))
    agregar(indicadores, ["Indicador", k, v]);
  for (const p of r.personas)
    agregar(indicadores, [
      "Persona",
      p.nombre,
      p.realizadas,
      p.efectivas,
      r.horas ? Number(r.horas) : null,
      p.carga,
      p.productividad,
      p.previstas,
    ]);
  for (const e of r.equipos)
    agregar(indicadores, [
      "Equipo",
      e.nombre,
      null,
      e.ocupadas,
      e.disponibles,
      e.utilizacion,
      null,
      e.paro,
    ]);
  for (const t of r.frecuencia)
    agregar(indicadores, ["Frecuencia", t.nombre, t.total]);
  return wb.xlsx.writeBuffer();
}
