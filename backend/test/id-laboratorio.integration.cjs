// PostgreSQL en memoria: nunca usa la base productiva.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');
const { PrismaPGlite } = require('pglite-prisma-adapter');
const { PrismaClient } = require('@prisma/client');
const { IrfmService } = require('../dist/irfm/irfm.service');
const {
  TrazabilidadService,
} = require('../dist/trazabilidad/trazabilidad.service');
const { InvestigacionService } = require('../dist/investigacion/id.service');
const {
  LaboratorioIdService,
} = require('../dist/investigacion/laboratorio.service');
const { CrmService } = require('../dist/ventas/crm.service');
const { segundos } = require('../dist/investigacion/indicadores');
test('Unión de intervalos y recorte al periodo', () => {
  assert.equal(
    segundos(
      [
        { inicio: new Date(0), fin: new Date(8000) },
        { inicio: new Date(5000), fin: new Date(10000) },
        { inicio: new Date(15000), fin: null },
      ],
      1000,
      17000,
    ),
    11,
  );
});
test('Solicitudes I+D, equipos, ciclos, CRM y liberación conjunta con IRFM', async () => {
  const sql = process.env.IRFM_TEST_BASE
    ? readFileSync(process.env.IRFM_TEST_BASE, 'utf8')
    : execFileSync(
        process.execPath,
        [
          'node_modules/prisma/build/index.js',
          'migrate',
          'diff',
          '--from-empty',
          '--to-schema-datamodel',
          'prisma/schema.prisma',
          '--script',
        ],
        {
          encoding: 'utf8',
          env: {
            ...process.env,
            DIRECT_URL: 'postgresql://test:test@localhost/test',
            DATABASE_URL: 'postgresql://test:test@localhost/test',
          },
          maxBuffer: 5 * 1024 * 1024,
        },
      );
  const pg = new PGlite();
  await pg.exec("SET TIME ZONE 'UTC'");
  await pg.exec(sql);
  // Revertir exclusivamente las adiciones de I+D en la base efímera y aplicar el SQL real.
  await pg.exec(`CREATE ROLE anon; CREATE ROLE authenticated;
 DROP TABLE id_envios,id_contratipos,id_formulaciones,id_ejecuciones_tramos,id_equipos,id_reportes_solicitud,id_paquetes,id_consecutivos;
 ALTER TABLE muestras DROP COLUMN solicitud_id,DROP COLUMN id_anio,DROP COLUMN id_consecutivo,DROP COLUMN id_cobrable,DROP COLUMN id_cantidad,DROP COLUMN id_unidad;
 DROP TABLE id_solicitudes;
 ALTER TABLE id_procesos DROP COLUMN tipo;
 ALTER TABLE id_ejecuciones DROP COLUMN etapa,DROP COLUMN asignado_id,DROP COLUMN ejecutor_id,DROP COLUMN validado_en,DROP COLUMN validado_por,DROP COLUMN observaciones,DROP COLUMN valor,DROP COLUMN unidad;
 ALTER TABLE irfm_muestras ALTER COLUMN prioridad_orden SET DEFAULT 1;`);
  const pdfSql = readFileSync(
    'supabase/migrations/20261223143000_laboratorio_integrado.sql',
    'utf8',
  );
  await pg.exec(
    pdfSql.slice(
      pdfSql.indexOf('CREATE TABLE public.irfm_reportes_pdf'),
      pdfSql.indexOf('ALTER TABLE public.irfm_reportes_pdf'),
    ),
  );
  await pg.exec(
    readFileSync(
      'supabase/migrations/20261230180000_id_laboratorio.sql',
      'utf8',
    ),
  );
  // PGlite adapter returns PostgreSQL timestamptz text, normalize to RFC3339
  // at test-driver boundary; production Prisma uses the native connector.
  const factory = new PrismaPGlite(pg),
    connect = factory.connect.bind(factory);
  const wrap = (a) => {
    const raw = a.queryRaw.bind(a);
    a.queryRaw = async (q) => {
      const match = q.sql.match(
        /INSERT INTO "public"\."muestras" \((.*?)\) VALUES/,
      );
      if (match) {
        const i = match[1]
          .split(',')
          .findIndex((c) => c.trim() === '"Hora_Toma"');
        if (i >= 0)
          q = {
            ...q,
            args: q.args.map((v, j) => (j === i ? String(v).slice(11, 19) : v)),
          };
      }
      const r = await raw(q);
      r.rows = r.rows.map((row) =>
        row.map((v) =>
          typeof v === 'string' &&
          /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?[+-]\d{2}(:\d{2})?$/.test(
            v,
          )
            ? new Date(v.replace(/([+-]\d{2})$/, '$1:00')).toISOString()
            : v,
        ),
      );
      return r;
    };
    if (a.startTransaction) {
      const start = a.startTransaction.bind(a);
      a.startTransaction = async (...args) => wrap(await start(...args));
    }
    return a;
  };
  factory.connect = async () => wrap(await connect());
  const p = new PrismaClient({ adapter: factory });
  const eventos = { notificar() {} },
    traza = new TrazabilidadService(p);
  const id = new InvestigacionService(p, eventos, traza),
    lab = new LaboratorioIdService(p, traza, eventos),
    irfm = new IrfmService(p, traza, eventos),
    crm = new CrmService(p, eventos, {});
  try {
    const user = async (nombre, area, tipo_persona) => ({
      usuario: nombre,
      area,
      personaId: (await p.personas.create({ data: { nombre, tipo_persona } }))
        .id_Persona,
    });
    const v = await user('V', 'ventas', 'VENDEDOR'),
      i = await user('L', 'id', 'LABORATORISTA'),
      l = await user('R', 'irfm', 'LABORATORISTA'),
      otro = await user('Otro', 'ventas', 'VENDEDOR');
    const cliente_id = (await user('Cliente', 'ventas', 'CLIENTE')).personaId;
    await p.crm_perfiles_comerciales.create({
      data: {
        persona_id: cliente_id,
        vendedor_responsable_id: v.personaId,
        estado_comercial: 'CLIENTE',
      },
    });
    const producto_id = (
      await p.productos_materiales.create({
        data: { UM: 'Litros', nombre_Producto: 'Aceite' },
      })
    ).id_Produc_Mater;
    const cat = await p.irfm_catalogo_analisis.create({
      data: { nombre: 'Prueba IRFM' },
    });
    const proceso_id = (
      await p.id_procesos.findFirstOrThrow({ where: { tipo: 'ANALISIS' } })
    ).id;
    const pasos = [
      { proceso_id, etapa: 'PRELIMINAR', asignado_id: i.personaId },
    ];
    const base = {
      token: 'alta',
      trabajo: 'SERVICIO',
      cliente_id,
      grupos: [{ producto_id, numero: 2, cobrables: 1 }],
      prioridad: 'ALTA',
      objetivo: 'Evaluar',
      fecha_recoleccion: new Date().toISOString(),
    };
    const buffer = Buffer.from('%PDF-1.4\n%%EOF'),
      archivo = {
        originalname: 'informe.pdf',
        mimetype: 'application/pdf',
        buffer,
        size: buffer.length,
      };
    const crear = async (b) => (await lab.crear(b, archivo, v)).data;
    await assert.rejects(lab.crear(base, archivo, otro));
    const grupo = await crear(base);
    assert.deepEqual(await crear(base), grupo);
    assert.equal(await p.crm_oportunidades.count(), 0);
    const [a, b] = grupo.muestras.map((m) => m.id_Muestra);
    const sid = (await lab.detalle(a, i)).data.solicitud_id;
    assert.equal((await id.listar(i)).data[0].id_Muestra, a);
    assert.match(grupo.muestras[1].no_Muestra, /^ID-\d{4}-0002$/);
    assert.ok((await id.ficha(b, v)).ficha_contenido);
    await assert.rejects(lab.detalle(a, otro));
    const op = (mid, accion, data = {}) => lab.operar(mid, accion, data, i);
    const recibir = async (mid, plan = pasos) => {
      await id.recibir(mid, i);
      await op(mid, 'plan', { pasos: plan });
      return (await lab.detalle(mid, i)).data.id_ejecuciones.map((e) => e.id);
    };
    const ejecutar = (mid, e, accion, data = {}) =>
      op(mid, accion, { ejecucion_id: e, ...data });
    const [e1, e2, e3] = await recibir(a, [
      ...pasos,
      ...pasos,
      { proceso_id, etapa: 'FINAL' },
    ]);
    await assert.rejects(id.proceso(a, e1, 'iniciar', {}, i));
    await assert.rejects(ejecutar(a, e3, 'iniciar'));
    await ejecutar(a, e1, 'iniciar');
    await ejecutar(a, e2, 'iniciar');
    const equipo = (
      await lab.equipo(
        {
          nombre: 'Equipo',
          area: 'I+D',
          codigo: 'E1',
          procesos: [proceso_id],
          capacidad: 1,
          estado: 'DISPONIBLE',
        },
        i,
      )
    ).data;
    await ejecutar(a, e1, 'ocupar', { equipo_id: equipo.id });
    await ejecutar(a, e1, 'autonomo');
    await assert.rejects(ejecutar(a, e2, 'ocupar', { equipo_id: equipo.id }));
    await ejecutar(a, e1, 'reanudar');
    await ejecutar(a, e1, 'pausar', { motivo: 'Ajuste' });
    await ejecutar(a, e2, 'ocupar', { equipo_id: equipo.id });
    await ejecutar(a, e1, 'reanudar');
    await ejecutar(a, e1, 'terminar');
    await ejecutar(a, e2, 'terminar', { valor: 10, unidad: 'cSt' });
    await ejecutar(a, e3, 'iniciar');
    await ejecutar(a, e3, 'terminar');
    await op(a, 'dictamen', { dictamen: 'APROBADO' });
    await assert.rejects(lab.reporte(sid, { resumen: 'Antes' }, archivo, i));
    const completar = async (mid) => {
      const [e] = await recibir(mid);
      await ejecutar(mid, e, 'iniciar');
      await ejecutar(mid, e, 'terminar');
    };
    await completar(b);
    await op(b, 'dictamen', { dictamen: 'APROBADO' });
    const complemento = async (mid) => {
      const { data: m } = await irfm.crear(
        {
          muestra_id_origen: mid,
          analisis: [cat.id],
          prioridad: 'B',
          cobrable: false,
          solicitud_token: 'irfm' + mid,
        },
        i,
      );
      await irfm.actualizar(
        m.id,
        'recibir',
        { id_laboratorio: 'LAB' + mid },
        l,
      );
      for (const accion of ['iniciar', 'terminar'])
        await irfm.ejecutar(m.id, m.ejecuciones[0].id, accion, {}, l);
      return m.id;
    };
    const ir = await complemento(a);
    const doc = (await irfm.subirReportePdf(ir, archivo, l)).data;
    await assert.rejects(irfm.descargarReportePdf(ir, doc.id, v));
    await lab.reporte(sid, { resumen: 'Concluido' }, archivo, i);
    assert.ok((await irfm.descargarReportePdf(ir, doc.id, v)).buffer);
    const rid = (await lab.detalle(a, v)).data.solicitud_id_lab.reportes[0].id;
    await assert.rejects(lab.documento(rid, otro));
    assert.ok((await lab.documento(rid, v)).contenido);
    const o = await p.crm_oportunidades.create({
      data: {
        persona_id: cliente_id,
        vendedor_id: v.personaId,
        titulo: 'Proyecto',
        folio: 'OV-1',
      },
    });
    const [x] = (
      await crear({
        ...base,
        token: 'comercial',
        trabajo: 'CONTRATIPO',
        oportunidad_id: o.id,
        grupos: [{ producto_id, numero: 1 }],
      })
    ).muestras;
    const mid = x.id_Muestra;
    await completar(mid);
    await assert.rejects(op(mid, 'dictamen', { dictamen: 'APROBADO' }));
    await op(mid, 'contratipo', {
      tipo: 'DESARROLLO',
      nombre: 'Nuevo aceite',
      unidad: 'Litros',
      comparacion: 'Equivalencia evaluada',
    });
    await op(mid, 'dictamen', { dictamen: 'APROBADO' });
    assert.equal(
      await p.productos_materiales.count({
        where: { nombre_Producto: 'Nuevo aceite' },
      }),
      1,
    );
    const ir2 = await complemento(mid);
    const actual = () =>
      p.crm_oportunidades.findUniqueOrThrow({ where: { id: o.id } });
    const r = await crm.reporte(
      o.id,
      {
        version: (await actual()).version,
        resultado: 'VIABLE',
        resumen: 'Viable',
      },
      archivo,
      i,
    );
    assert.equal(r.data.estado, 'BORRADOR');
    await assert.rejects(crm.documento('reporte', r.data.id, v));
    await irfm.subirReportePdf(ir2, archivo, l);
    assert.equal((await actual()).estado_tecnico, 'VIABLE');
    assert.ok((await crm.documento('reporte', r.data.id, v)).contenido);
    // Sin correo externo. La bandeja debe funcionar incluso si Mailjet está fuera de servicio.
    const { EnviosIdService } = require('../dist/investigacion/envios.service');
    process.env.UST_USUARIOS_JSON = JSON.stringify([
      {
        personaId: v.personaId,
        areas: ['ventas'],
        correo: 'ventas@example.test',
      },
    ]);
    const enviados = [];
    const envios = new EnviosIdService(
      p,
      { enviar: async (c) => enviados.push(c) },
      eventos,
    );
    await envios.procesar();
    await envios.procesar();
    assert.equal(enviados.length, 2);
    assert.ok(
      enviados.every(
        (c) =>
          c.destinatario === 'ventas@example.test' && c.adjuntos.length === 2,
      ),
    );
    const indicadores = await lab.bitacora({
      desde: new Date(Date.now() - 3600000).toISOString(),
      hasta: new Date(Date.now() + 3600000).toISOString(),
      horas: 8,
    });
    assert.equal(indicadores.kpi.concluidas, 3);
    assert.equal(indicadores.kpi.cobrables, 1);
    assert.equal(indicadores.frecuencia[0].total, 5);
    await op(mid, 'nuevo-ciclo', { pasos });
    assert.equal((await actual()).estado_tecnico, 'EN_ANALISIS');
    assert.equal((await lab.detalle(mid, i)).data.id_ejecuciones.length, 2);
    const simple = (
      await crear({
        ...base,
        token: 'sin-irfm',
        grupos: [{ producto_id, numero: 1 }],
      })
    ).muestras[0].id_Muestra;
    await completar(simple);
    await op(simple, 'dictamen', { dictamen: 'APROBADO' });
    const sinIrfm = (await lab.detalle(simple, i)).data.solicitud_id;
    await assert.rejects(
      lab.reporte(sinIrfm, { resumen: 'Sin documento' }, null, i),
    );
    await lab.reporte(
      sinIrfm,
      { resumen: 'Servicio independiente' },
      archivo,
      i,
    );
    const publicado = (await lab.detalle(simple, v)).data.solicitud_id_lab;
    assert.ok(publicado.liberada_en);
    await lab.reporte(sinIrfm, { resumen: 'Corrección' }, archivo, i);
    const corregido = (await lab.detalle(simple, v)).data.solicitud_id_lab;
    assert.equal(corregido.reportes.length, 2);
    assert.deepEqual(corregido.liberada_en, publicado.liberada_en);
    await assert.rejects(lab.confirmar(sinIrfm, otro));
    await lab.confirmar(sinIrfm, v);
    await envios.procesar();
    assert.equal(enviados.length, 3);
    assert.equal(enviados[2].adjuntos.length, 1);
    const interno = (
      await lab.crear(
        {
          ...base,
          trabajo: 'INTERNO',
          token: 'interno',
          grupos: [{ producto_id, numero: 1 }],
        },
        null,
        i,
      )
    ).data.muestras[0].id_Muestra;
    const tratamiento = (
      await p.id_procesos.findFirst({ where: { tipo: 'PROCESAMIENTO' } })
    ).id;
    const [ej] = await recibir(interno, [
      { proceso_id: tratamiento, etapa: 'PROCESAMIENTO' },
    ]);
    await ejecutar(interno, ej, 'iniciar');
    const prueba = {
      inicial: 100,
      final: 105,
      unidad: 'g',
      materiales: [{ producto_id, cantidad: 5, tipo: 'ADITIVO', unidad: 'g' }],
      resultado: 'Prueba',
    };
    await ejecutar(interno, ej, 'formulacion', prueba);
    await ejecutar(interno, ej, 'formulacion', prueba);
    assert.equal(
      (await lab.detalle(interno, i)).data.id_ejecuciones[0].pruebas.length,
      2,
    );
    await assert.rejects(lab.detalle(interno, v));
    await lab.equipo({ ...equipo, estado: 'CALIBRACION' }, i);
    await assert.rejects(
      ejecutar(interno, ej, 'ocupar', { equipo_id: equipo.id }),
    );
    await lab.equipo(equipo, i);
    assert.equal(
      (
        await pg.query(
          "SELECT relrowsecurity FROM pg_class WHERE relname='id_solicitudes'",
        )
      ).rows[0].relrowsecurity,
      true,
    );
  } finally {
    await p.$disconnect();
    await pg.close();
  }
});
