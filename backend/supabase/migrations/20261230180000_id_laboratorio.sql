BEGIN;
SET LOCAL search_path = public;
SET LOCAL lock_timeout = '8s';
DO $$
BEGIN
 IF to_regclass('public.id_solicitudes') IS NOT NULL THEN
  RAISE EXCEPTION 'Ya existe id_solicitudes. Verifica la instalación antes de continuar.';
 END IF;
 IF to_regclass('public.irfm_reportes_pdf') IS NULL OR NOT EXISTS
 (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='irfm_muestras' AND column_name='prioridad_orden') THEN
  RAISE EXCEPTION 'Faltan las migraciones previas de IRFM hasta 20261229152005.';
 END IF;
END $$;
-- AlterTable
ALTER TABLE "muestras" ADD COLUMN     "id_anio" INTEGER,
ADD COLUMN     "id_cantidad" DECIMAL(14,4),
ADD COLUMN     "id_cobrable" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "id_consecutivo" INTEGER,
ADD COLUMN     "id_unidad" TEXT,
ADD COLUMN     "solicitud_id" INTEGER;

-- AlterTable
ALTER TABLE "id_ejecuciones" ADD COLUMN     "asignado_id" INTEGER,
ADD COLUMN     "ejecutor_id" INTEGER,
ADD COLUMN     "etapa" TEXT,
ADD COLUMN     "observaciones" TEXT,
ADD COLUMN     "unidad" TEXT,
ADD COLUMN     "validado_en" TIMESTAMP(3),
ADD COLUMN     "validado_por" TEXT,
ADD COLUMN     "valor" DECIMAL(20,8);

-- AlterTable
ALTER TABLE "id_procesos" ADD COLUMN     "tipo" TEXT NOT NULL DEFAULT 'ANALISIS';

-- CreateTable
CREATE TABLE "id_solicitudes" (
    "id" SERIAL NOT NULL,
    "token" TEXT NOT NULL,
    "folio" TEXT NOT NULL,
    "trabajo" TEXT NOT NULL,
    "objetivo" TEXT NOT NULL,
    "origen" TEXT,
    "prioridad" TEXT NOT NULL,
    "creado_por" TEXT NOT NULL,
    "creado_en" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "compromiso" TIMESTAMP(3),
    "liberada_en" TIMESTAMP(3),
    "enviada_cliente_en" TIMESTAMP(3),
    "dictamen" TEXT,

    CONSTRAINT "id_solicitudes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "id_consecutivos" (
    "anio" INTEGER NOT NULL,
    "solicitudes" INTEGER NOT NULL,
    "muestras" INTEGER NOT NULL,

    CONSTRAINT "id_consecutivos_pkey" PRIMARY KEY ("anio")
);

-- CreateTable
CREATE TABLE "id_paquetes" (
    "id" SERIAL NOT NULL,
    "nombre" TEXT NOT NULL,
    "trabajo" TEXT NOT NULL,
    "pasos" JSONB NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "id_paquetes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "id_equipos" (
    "id" SERIAL NOT NULL,
    "codigo" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "marca" TEXT,
    "modelo" TEXT,
    "area" TEXT NOT NULL DEFAULT 'I+D',
    "procesos" INTEGER[],
    "capacidad" INTEGER NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'DISPONIBLE',
    "alta" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "id_equipos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "id_ejecuciones_tramos" (
    "id" SERIAL NOT NULL,
    "ejecucion_id" INTEGER,
    "equipo_id" INTEGER,
    "tipo" TEXT NOT NULL,
    "usuario" TEXT NOT NULL,
    "persona_id" INTEGER NOT NULL,
    "inicio" TIMESTAMP(3) NOT NULL,
    "fin" TIMESTAMP(3),
    "motivo" TEXT,

    CONSTRAINT "id_ejecuciones_tramos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "id_formulaciones" (
    "id" SERIAL NOT NULL,
    "ejecucion_id" INTEGER NOT NULL,
    "prueba" INTEGER NOT NULL,
    "inicial" DECIMAL(14,4) NOT NULL,
    "final" DECIMAL(14,4) NOT NULL,
    "unidad" TEXT NOT NULL,
    "materiales" JSONB NOT NULL,
    "resultado" TEXT NOT NULL,
    "usuario" TEXT NOT NULL,
    "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "id_formulaciones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "id_contratipos" (
    "id" SERIAL NOT NULL,
    "muestra_id" INTEGER NOT NULL,
    "ciclo" INTEGER NOT NULL,
    "tipo" TEXT NOT NULL,
    "comparacion" TEXT NOT NULL,
    "producto_id" INTEGER,
    "nombre" TEXT NOT NULL,
    "unidad" "productos_materiales_UM" NOT NULL,
    "usuario" TEXT NOT NULL,
    "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "id_contratipos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "id_reportes_solicitud" (
    "id" SERIAL NOT NULL,
    "solicitud_id" INTEGER NOT NULL,
    "version" INTEGER NOT NULL,
    "nombre" TEXT NOT NULL,
    "contenido" BYTEA NOT NULL,
    "resumen" TEXT NOT NULL,
    "muestras_ciclos" JSONB NOT NULL,
    "usuario" TEXT NOT NULL,
    "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "id_reportes_solicitud_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "id_solicitudes_token_key" ON "id_solicitudes"("token");

-- CreateIndex
CREATE UNIQUE INDEX "id_solicitudes_folio_key" ON "id_solicitudes"("folio");

-- CreateIndex
CREATE INDEX "id_solicitudes_creado_en_idx" ON "id_solicitudes"("creado_en");

-- CreateIndex
CREATE UNIQUE INDEX "id_paquetes_nombre_key" ON "id_paquetes"("nombre");

-- CreateIndex
CREATE UNIQUE INDEX "id_equipos_codigo_key" ON "id_equipos"("codigo");

-- CreateIndex
CREATE INDEX "id_ejecuciones_tramos_ejecucion_id_fin_idx" ON "id_ejecuciones_tramos"("ejecucion_id", "fin");

-- CreateIndex
CREATE INDEX "id_ejecuciones_tramos_equipo_id_fin_idx" ON "id_ejecuciones_tramos"("equipo_id", "fin");

-- CreateIndex
CREATE INDEX "id_ejecuciones_tramos_inicio_idx" ON "id_ejecuciones_tramos"("inicio");

-- CreateIndex
CREATE UNIQUE INDEX "id_formulaciones_ejecucion_id_prueba_key" ON "id_formulaciones"("ejecucion_id", "prueba");

-- CreateIndex
CREATE INDEX "id_contratipos_muestra_id_ciclo_idx" ON "id_contratipos"("muestra_id", "ciclo");

-- CreateIndex
CREATE INDEX "id_contratipos_producto_id_idx" ON "id_contratipos"("producto_id");

-- CreateIndex
CREATE UNIQUE INDEX "id_reportes_solicitud_solicitud_id_version_key" ON "id_reportes_solicitud"("solicitud_id", "version");

-- CreateIndex
CREATE INDEX "muestras_solicitud_id_idx" ON "muestras"("solicitud_id");

-- CreateIndex
CREATE UNIQUE INDEX "muestras_id_anio_id_consecutivo_key" ON "muestras"("id_anio", "id_consecutivo");

-- CreateIndex
CREATE INDEX "id_ejecuciones_asignado_id_idx" ON "id_ejecuciones"("asignado_id");

-- CreateIndex
CREATE INDEX "id_ejecuciones_ejecutor_id_idx" ON "id_ejecuciones"("ejecutor_id");

-- AddForeignKey
ALTER TABLE "muestras" ADD CONSTRAINT "muestras_solicitud_id_fkey" FOREIGN KEY ("solicitud_id") REFERENCES "id_solicitudes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "id_ejecuciones" ADD CONSTRAINT "id_ejecuciones_asignado_id_fkey" FOREIGN KEY ("asignado_id") REFERENCES "personas"("id_Persona") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "id_ejecuciones" ADD CONSTRAINT "id_ejecuciones_ejecutor_id_fkey" FOREIGN KEY ("ejecutor_id") REFERENCES "personas"("id_Persona") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "id_ejecuciones_tramos" ADD CONSTRAINT "id_ejecuciones_tramos_ejecucion_id_fkey" FOREIGN KEY ("ejecucion_id") REFERENCES "id_ejecuciones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "id_ejecuciones_tramos" ADD CONSTRAINT "id_ejecuciones_tramos_equipo_id_fkey" FOREIGN KEY ("equipo_id") REFERENCES "id_equipos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "id_formulaciones" ADD CONSTRAINT "id_formulaciones_ejecucion_id_fkey" FOREIGN KEY ("ejecucion_id") REFERENCES "id_ejecuciones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "id_contratipos" ADD CONSTRAINT "id_contratipos_muestra_id_fkey" FOREIGN KEY ("muestra_id") REFERENCES "muestras"("id_Muestra") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "id_contratipos" ADD CONSTRAINT "id_contratipos_producto_id_fkey" FOREIGN KEY ("producto_id") REFERENCES "productos_materiales"("id_Produc_Mater") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "id_reportes_solicitud" ADD CONSTRAINT "id_reportes_solicitud_solicitud_id_fkey" FOREIGN KEY ("solicitud_id") REFERENCES "id_solicitudes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE id_equipos ADD CHECK (capacidad BETWEEN 1 AND 100 AND estado IN ('DISPONIBLE','MANTENIMIENTO','CALIBRACION'));
ALTER TABLE id_ejecuciones_tramos ADD CHECK (
 (fin IS NULL OR fin >= inicio) AND
 CASE tipo
  WHEN 'EQUIPO' THEN equipo_id IS NOT NULL AND ejecucion_id IS NOT NULL
  WHEN 'INDISPONIBLE' THEN equipo_id IS NOT NULL AND ejecucion_id IS NULL
  ELSE tipo IN ('PERSONA','ESPERA') AND equipo_id IS NULL AND ejecucion_id IS NOT NULL END);
CREATE UNIQUE INDEX id_tramo_activo ON id_ejecuciones_tramos(ejecucion_id,tipo) WHERE fin IS NULL;
CREATE UNIQUE INDEX id_paro_activo ON id_ejecuciones_tramos(equipo_id) WHERE tipo='INDISPONIBLE' AND fin IS NULL;
ALTER TABLE id_procesos ADD CHECK(tipo IN ('ANALISIS','PROCESAMIENTO'));
ALTER TABLE id_solicitudes ADD CHECK(trabajo IN ('FILTRACION','REGENERACION','CONTRATIPO','SERVICIO','INTERNO') AND prioridad IN ('URGENTE','ALTA','MEDIA','BAJA'));
ALTER TABLE muestras ADD CONSTRAINT id_folio_completo CHECK (
 solicitud_id IS NULL OR ("area_Muestra"='INVESTIGACION_DESARROLLO' AND id_anio IS NOT NULL AND id_consecutivo IS NOT NULL AND id_consecutivo > 0));
CREATE TABLE id_envios (
 id serial PRIMARY KEY, solicitud_id integer NOT NULL REFERENCES id_solicitudes(id) ON DELETE RESTRICT,
 comercial boolean NOT NULL, reporte_id integer NOT NULL, estado text NOT NULL DEFAULT 'PENDIENTE',
 intentos integer NOT NULL DEFAULT 0, siguiente timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 enviado_en timestamp(3), CONSTRAINT id_envios_comercial_reporte_id_key UNIQUE(comercial,reporte_id)
);
CREATE INDEX id_envios_estado_siguiente_idx ON id_envios(estado,siguiente);
DO $$
DECLARE tabla text;
BEGIN
 FOREACH tabla IN ARRAY ARRAY['id_envios','id_solicitudes','id_consecutivos','id_paquetes','id_equipos','id_ejecuciones_tramos','id_formulaciones','id_contratipos','id_reportes_solicitud'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tabla);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', tabla);
  IF tabla <> 'id_consecutivos' THEN
   EXECUTE format('REVOKE ALL ON SEQUENCE public.%I FROM PUBLIC, anon, authenticated', tabla || '_id_seq');
  END IF;
 END LOOP;
END $$;

-- No se inventan tiempos estándar. Las plantillas se pueden adaptar antes de iniciar.
INSERT INTO id_procesos (nombre,tipo) VALUES
 ('Deshidratación','PROCESAMIENTO'),('Filtración','PROCESAMIENTO'),
 ('Ajuste de viscosidad','PROCESAMIENTO'),('Aditivación','PROCESAMIENTO'),
 ('Formulación de contratipo','PROCESAMIENTO'),('Evaluación técnica','ANALISIS')
 ON CONFLICT (nombre) DO NOTHING;

WITH planes(trabajo,nombre,tratamientos) AS (VALUES
 ('FILTRACION','Filtración',ARRAY['Filtración']),
 ('REGENERACION','Regeneración',ARRAY['Deshidratación','Filtración','Ajuste de viscosidad','Aditivación']),
 ('CONTRATIPO','Contratipo',ARRAY['Formulación de contratipo']),
 ('SERVICIO','Servicio técnico','{}'::text[]),('INTERNO','Proyecto interno','{}'::text[]))
INSERT INTO id_paquetes (trabajo,nombre,pasos)
SELECT p.trabajo,p.nombre,jsonb_agg(jsonb_build_object('etapa',e.etapa,'proceso_id',a.id) ORDER BY e.orden,array_position(p.tratamientos,a.nombre),a.id)
FROM planes p CROSS JOIN (VALUES ('PRELIMINAR',1),('PROCESAMIENTO',2),('FINAL',3)) e(etapa,orden)
JOIN id_procesos a ON a.activo AND (CASE WHEN e.orden=2 THEN a.nombre=ANY(p.tratamientos)
 ELSE (e.orden=1 OR cardinality(p.tratamientos)>0) AND a.nombre IN ('Evaluación técnica','Humedad','Apariencia') END)
GROUP BY p.trabajo,p.nombre;
COMMIT;
