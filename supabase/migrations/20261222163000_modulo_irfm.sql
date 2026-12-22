-- IRFM: solicitudes independientes del flujo comercial de I+D.
-- Seguridad: acceso exclusivo por el backend SIU (sesiones UST).
CREATE TABLE public.irfm_consecutivos (
  codigo_cliente varchar(3) PRIMARY KEY,
  ultimo integer NOT NULL CHECK (ultimo > 0)
);
CREATE TABLE public.irfm_catalogo_analisis (
  id serial PRIMARY KEY,
  nombre varchar(180) NOT NULL,
  metodo varchar(100),
  estandar_segundos integer CHECK (estandar_segundos > 0),
  version integer NOT NULL DEFAULT 1,
  activo boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX irfm_catalogo_nombre_uq ON public.irfm_catalogo_analisis(lower(nombre));
CREATE TABLE public.irfm_muestras (
  id serial PRIMARY KEY,
  no_muestra varchar(50) NOT NULL UNIQUE,
  consecutivo integer NOT NULL CHECK (consecutivo > 0),
  codigo_cliente varchar(3) NOT NULL,
  codigo_solicitante varchar(3) NOT NULL,
  cliente_id integer NOT NULL REFERENCES public.personas("id_Persona") ON DELETE RESTRICT,
  cliente_nombre varchar(150) NOT NULL,
  vendedor_id integer REFERENCES public.personas("id_Persona") ON DELETE RESTRICT,
  vendedor_nombre varchar(150),
  solicitante_id integer NOT NULL REFERENCES public.personas("id_Persona") ON DELETE RESTRICT,
  solicitante_usuario varchar(150) NOT NULL,
  origen varchar(10) NOT NULL CHECK (origen IN ('VENTAS','ID','IRFM')),
  muestra_id_origen integer REFERENCES public.muestras("id_Muestra") ON DELETE RESTRICT,
  marca varchar(4) NOT NULL CHECK (marca IN ('UST','IRFM')),
  tipo_aceite varchar(200) NOT NULL,
  lote varchar(100) NOT NULL,
  unidad_operativa varchar(150),
  oilview varchar(100),
  prioridad varchar(1) NOT NULL CHECK (prioridad IN ('A','B','C')),
  estado varchar(24) NOT NULL DEFAULT 'SOLICITADA' CHECK (estado IN ('SOLICITADA','RECIBIDA','EN_ANALISIS','LISTA_LIBERACION','LIBERADA','CANCELADA')),
  cobrable boolean NOT NULL DEFAULT false,
  importe numeric(14,2),
  moneda varchar(3),
  id_laboratorio varchar(100),
  observaciones text,
  observaciones_irfm text,
  disposicion varchar(150),
  registrado_en timestamptz NOT NULL DEFAULT now(),
  recibido_en timestamptz,
  liberado_en timestamptz,
  cancelado_en timestamptz,
  motivo_cancelacion text,
  solicitud_token varchar(64),
  CHECK ((cobrable AND importe > 0 AND moneda IN ('MXN','USD','EUR') AND importe IS NOT NULL AND moneda IS NOT NULL) OR (NOT cobrable AND importe IS NULL AND moneda IS NULL)),
  CHECK ((origen='ID') = (muestra_id_origen IS NOT NULL)),
  CHECK (origen<>'VENTAS' OR vendedor_id IS NOT NULL),
  CHECK (recibido_en IS NULL OR recibido_en >= registrado_en),
  CHECK (liberado_en IS NULL OR (recibido_en IS NOT NULL AND liberado_en >= recibido_en)),
  UNIQUE(codigo_cliente, consecutivo),
  UNIQUE(solicitante_id, solicitud_token)
);
CREATE UNIQUE INDEX irfm_id_laboratorio_uq ON public.irfm_muestras(lower(id_laboratorio)) WHERE id_laboratorio IS NOT NULL;
CREATE INDEX irfm_cola_idx ON public.irfm_muestras(prioridad, registrado_en, id) WHERE estado NOT IN ('LIBERADA','CANCELADA');
CREATE INDEX irfm_vendedor_idx ON public.irfm_muestras(vendedor_id, registrado_en);
CREATE INDEX irfm_cliente_idx ON public.irfm_muestras(cliente_id, registrado_en);
CREATE INDEX irfm_origen_idx ON public.irfm_muestras(muestra_id_origen);
CREATE INDEX irfm_solicitante_idx ON public.irfm_muestras(solicitante_id);
CREATE TABLE public.irfm_ejecuciones (
  id serial PRIMARY KEY,
  muestra_id integer NOT NULL REFERENCES public.irfm_muestras(id) ON DELETE RESTRICT,
  analisis_id integer NOT NULL REFERENCES public.irfm_catalogo_analisis(id) ON DELETE RESTRICT,
  nombre varchar(180) NOT NULL,
  metodo varchar(100),
  estandar_segundos integer,
  estandar_version integer NOT NULL,
  orden integer NOT NULL CHECK (orden > 0),
  inicio timestamptz,
  fin timestamptz,
  inicio_por varchar(150),
  fin_por varchar(150),
  observaciones text,
  CHECK (fin IS NULL OR (inicio IS NOT NULL AND fin >= inicio)),
  UNIQUE(muestra_id, analisis_id),
  UNIQUE(muestra_id, orden)
);
CREATE INDEX irfm_ejecucion_analisis_idx ON public.irfm_ejecuciones(analisis_id);
-- Catálogo inicial editable. No asumir que los estándares de I+D aplican a IRFM.
INSERT INTO public.irfm_catalogo_analisis(nombre) VALUES
 ('SPECTROIL / ANÁLISIS ELEMENTAL'), ('VISCOSIDAD CINEMÁTICA A 40 °C'),
 ('VISCOSIDAD CINEMÁTICA A 100 °C'), ('ÍNDICE DE VISCOSIDAD'),
 ('NÚMERO DE ACIDEZ (TAN)'), ('CONTENIDO DE AGUA'), ('COLOR'), ('APARIENCIA');
ALTER TABLE public.irfm_consecutivos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.irfm_catalogo_analisis ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.irfm_muestras ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.irfm_ejecuciones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.irfm_consecutivos,public.irfm_catalogo_analisis,public.irfm_muestras,public.irfm_ejecuciones FROM PUBLIC,anon,authenticated;
REVOKE ALL ON SEQUENCE public.irfm_catalogo_analisis_id_seq,public.irfm_muestras_id_seq,public.irfm_ejecuciones_id_seq FROM PUBLIC,anon,authenticated;
