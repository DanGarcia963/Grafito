BEGIN;
SET LOCAL lock_timeout = '5s';
-- Un complemento de un proyecto propio hereda su falta de cliente y vendedor.
ALTER TABLE public.irfm_muestras
 ADD CONSTRAINT irfm_cliente_o_interno CHECK (
   cliente_id IS NOT NULL OR (origen='ID' AND muestra_id_origen IS NOT NULL AND vendedor_id IS NULL)
 ),
 ALTER COLUMN cliente_id DROP NOT NULL;
-- Conservar exactamente la versión liberada y la entrega de cada parte.
ALTER TABLE public.id_envios
 ADD COLUMN documentos_irfm integer[] NOT NULL DEFAULT '{}',
 ADD COLUMN partes_enviadas integer NOT NULL DEFAULT 0 CHECK(partes_enviadas >= 0);
COMMIT;
