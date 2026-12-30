import { Prisma } from '@prisma/client';
import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { MailjetService, escaparHtmlCorreo } from '../correo/mailjet.service';
import { correoVendedorConfigurado } from '../correo/vendedor';
import { EventsGateway } from '../events.gateway';

// La entrega dentro de SIU es transaccional. El correo sale después del commit.
// Se reclama cada fila con una concesión temporal para coordinar varias réplicas.
@Injectable()
export class EnviosIdService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private logger = new Logger(EnviosIdService.name);
  constructor(
    private prisma: PrismaService,
    private mail: MailjetService,
    private eventos: EventsGateway,
  ) {}
  onModuleInit() {
    this.timer = setInterval(
      () =>
        void this.procesar().catch(() =>
          this.logger.warn('No se pudo consultar la cola de I+D'),
        ),
      30000,
    );
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  async procesar() {
    const p = this.prisma;
    const cola = await p.id_envios.findMany({
      where: { estado: 'PENDIENTE', siguiente: { lte: new Date() } },
      orderBy: { id: 'asc' },
      take: 5,
    });
    for (const envio of cola) {
      const { id, comercial, reporte_id, solicitud_id } = envio;
      const tomado = await p.id_envios.updateMany({
        where: { id, estado: 'PENDIENTE', siguiente: { lte: new Date() } },
        data: {
          intentos: { increment: 1 },
          siguiente: new Date(Date.now() + 300000),
        },
      });
      if (!tomado.count) continue;
      try {
        const s = await p.id_solicitudes.findUniqueOrThrow({
          where: { id: solicitud_id },
          include: {
            muestras: {
              select: { vendedor_id: true, oportunidad_id: true },
              take: 1,
            },
          },
        });
        const m = s.muestras[0];
        const op = m?.oportunidad_id;
        const reporte =
          comercial && op
            ? await p.id_reportes_oportunidad.findFirst({
                where: {
                  id: reporte_id,
                  oportunidad_id: op,
                  estado: 'PUBLICADO',
                },
                select: {
                  contenido: true,
                  nombre_archivo: true,
                  enviado_ventas_en: true,
                },
              })
            : null;
        const independiente = !comercial
          ? await p.id_reportes_solicitud.findFirst({
              where: { solicitud_id },
              orderBy: { version: 'desc' },
              select: { id: true, contenido: true, nombre: true },
            })
          : null;
        if (
          !s.liberada_en ||
          !m?.vendedor_id ||
          (comercial
            ? !reporte || reporte.enviado_ventas_en
            : independiente?.id !== reporte_id)
        ) {
          await p.id_envios.update({
            where: { id },
            data: { estado: 'OMITIDO' },
          });
          continue;
        }
        const destinatario =
          correoVendedorConfigurado(m.vendedor_id) ||
          (
            await p.crm_perfiles_comerciales.findUnique({
              where: { persona_id: m.vendedor_id },
              select: { correo: true },
            })
          )?.correo?.trim();
        if (!destinatario || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(destinatario))
          throw new Error('Falta el correo configurado del vendedor');
        const contenido = reporte?.contenido ?? independiente!.contenido;
        const nombre =
          reporte?.nombre_archivo ?? independiente?.nombre ?? 'ID.pdf';
        if (!contenido) throw new Error('Falta el PDF de I+D');
        const ids = envio.documentos_irfm;
        const adicionales = ids.length
          ? await p.$queryRaw<
              { id: number; nombre: string; tamano: number; marca: string }[]
            >`
         SELECT d.id,d.nombre,d.tamano,i.marca FROM irfm_reportes_pdf d JOIN irfm_muestras i ON i.id=d.muestra_id
         JOIN muestras m ON m."id_Muestra"=i.muestra_id_origen
         WHERE i.estado='LIBERADA' AND i.vendedor_id=${m.vendedor_id}
         AND (m.solicitud_id=${s.id} OR (m.oportunidad_id=${op}::int AND m.solicitud_id IS NOT NULL))
         AND d.id IN (${Prisma.join(ids)}) ORDER BY d.id`
          : [];
        if (adicionales.length !== ids.length)
          throw new Error('Faltan documentos liberados');
        // Cada adjunto se lee solamente en el lote que se va a entregar.
        const partes = separarInformes([
          { id: 0, nombre: 'ID-' + nombre, tamano: contenido.byteLength },
          ...adicionales.map((d) => ({
            ...d,
            nombre: d.marca + '-' + d.id + '-' + d.nombre,
          })),
        ]);
        for (let n = envio.partes_enviadas; n < partes.length; n++) {
          const adjuntos = [];
          for (const doc of partes[n]) {
            const bytes =
              doc.id === 0
                ? contenido
                : (
                    await p.$queryRaw<
                      { contenido: Uint8Array }[]
                    >`SELECT contenido FROM irfm_reportes_pdf WHERE id=${doc.id}`
                  )[0]?.contenido;
            if (!bytes) throw new Error('Documento no disponible');
            adjuntos.push({
              nombre: doc.nombre,
              contenido: bytes,
              mime: 'application/pdf',
            });
          }
          const etiqueta =
            partes.length === 1 ? '' : ` · Parte ${n + 1} de ${partes.length}`;
          const texto = `Se liberaron los resultados de ${s.folio}${etiqueta}. Los documentos se adjuntan y están disponibles en SIU, en Ventas, I+D y servicio técnico.`;
          await this.mail.enviar({
            destinatario,
            asunto: 'Resultados de laboratorio · ' + s.folio + etiqueta,
            texto,
            html: '<p>' + escaparHtmlCorreo(texto) + '</p>',
            adjuntos,
          });
          await p.id_envios.update({
            where: { id },
            data: {
              partes_enviadas: n + 1,
              siguiente: new Date(Date.now() + 300000),
            },
          });
        }
        const ahora = new Date();
        await p.$transaction(async (tx) => {
          await tx.id_envios.update({
            where: { id },
            data: { estado: 'ENVIADO', enviado_en: ahora },
          });
          if (comercial)
            await tx.id_reportes_oportunidad.update({
              where: { id: reporte_id },
              data: {
                enviado_ventas_en: ahora,
                enviado_ventas_por: 'SIU',
                enviado_ventas_correo: destinatario,
              },
            });
        });
        this.eventos.notificar('ID_MUESTRA_ACTUALIZADA', {});
      } catch {
        this.logger.warn('Entrega pendiente de I+D, envío ' + id);
        await p.id_envios.update({
          where: { id },
          data: {
            siguiente: new Date(
              Date.now() +
                Math.min(3600000, 60000 * 2 ** Math.min(envio.intentos, 6)),
            ),
          },
        });
      }
    }
  }
}

export function separarInformes<T extends { tamano: number }>(documentos: T[]) {
  const partes: T[][] = [];
  let bytes = 0;
  for (const doc of documentos) {
    if (!partes.length || bytes + doc.tamano > 10 * 1024 * 1024) {
      partes.push([]);
      bytes = 0;
    }
    partes[partes.length - 1].push(doc);
    bytes += doc.tamano;
  }
  return partes;
}
