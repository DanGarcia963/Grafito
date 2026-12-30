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
        const destinatario = correoVendedorConfigurado(m.vendedor_id);
        if (!destinatario)
          throw new Error('Falta el correo configurado del vendedor');
        const contenido = reporte?.contenido ?? independiente!.contenido;
        const nombre =
          reporte?.nombre_archivo ?? independiente?.nombre ?? 'ID.pdf';
        const adicionales = await p.$queryRaw<
          { nombre: string; contenido: Uint8Array }[]
        >`
     SELECT DISTINCT ON (i.id) d.nombre,d.contenido FROM irfm_reportes_pdf d
     JOIN irfm_muestras i ON i.id=d.muestra_id JOIN muestras m ON m."id_Muestra"=i.muestra_id_origen
     WHERE i.estado='LIBERADA' AND i.vendedor_id=${m.vendedor_id}
      AND (m.solicitud_id=${s.id} OR (m.oportunidad_id=${op}::int AND m.solicitud_id IS NOT NULL))
     ORDER BY i.id,d.version DESC`;
        const adjuntos = [{ nombre, contenido }, ...adicionales].map(
          (d, j) => ({
            ...d,
            nombre: (j ? 'IRFM-' + j + '-' : 'ID-') + d.nombre,
            mime: 'application/pdf',
          }),
        );
        const incluir =
          adjuntos.reduce((n, a) => n + a.contenido.byteLength, 0) <= 10000000;
        const texto = `Se liberaron los resultados de ${s.folio}. ${incluir ? 'Encontrarás los informes adjuntos.' : 'Por el tamaño de los archivos, descarga los informes en SIU.'} Consulta los ${adjuntos.length} documentos en Ventas, I+D y servicio técnico.`;
        await this.mail.enviar({
          destinatario,
          asunto: 'Resultados de laboratorio · ' + s.folio,
          texto,
          html: '<p>' + escaparHtmlCorreo(texto) + '</p>',
          adjuntos: incluir ? adjuntos : [],
        });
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
