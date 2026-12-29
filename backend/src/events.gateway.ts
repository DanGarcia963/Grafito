import { corsOptions, allowedOrigins } from './config/runtime';
import { WebSocketGateway, WebSocketServer, OnGatewayConnection } from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { AuthService } from './auth/auth.service';
@WebSocketGateway({ cors: corsOptions, allowRequest: (req, callback) => callback(null, !req.headers.origin || allowedOrigins().includes(req.headers.origin)) })
export class EventsGateway implements OnGatewayConnection {
 @WebSocketServer() server!:Server;
 constructor(private auth:AuthService){}
 handleConnection(client:Socket){
  try {
   const token=client.handshake.auth?.token,usuario=this.auth.verificar(token);
   client.join(usuario.area);
   // Revisar revocación y caducidad durante la conexión; no solo al conectarse.
   const check=setInterval(()=>{try{this.auth.verificar(token);}catch{client.disconnect(true);}},15000);
   client.once('disconnect',()=>clearInterval(check));
  }catch{client.disconnect(true);}
 }
 notificar(evento:string,data:unknown){
  if (evento.startsWith('IRFM_')) { this.server?.to(['irfm','id','ventas']).emit(evento,{}); return; }
  if (evento.startsWith('MANIFIESTO_')) { this.server?.to(['seguridad','logistica','almacen','contaduria']).emit(evento,data); return; }
  if (evento.startsWith('CRM_PEDIDO_PREPARACION_')) { this.server?.to(['ventas','produccion']).emit(evento, data); return; }
  if (evento.startsWith('CRM_')) { this.server?.to('ventas').emit(evento, data); return; }
  if (evento.startsWith('COSTOS_')) { this.server?.to('costos').emit(evento, data); return; }
  if (evento.startsWith('TRAMITE_')) { this.server?.to('seguridad').emit(evento, data); return; }
  const areas=evento.startsWith('ID_')?['id','ventas']:['calidad','produccion'];
  // Las pantallas recuperan datos autorizados desde el API al recibir esta señal.
  this.server?.to(areas).emit(evento,data);
  this.server?.to(areas).emit(evento.startsWith('ID_')?'ID_TRAZABILIDAD_ACTUALIZADA':'TRAZABILIDAD_ACTUALIZADA',data);
  // Las posiciones cambian también con el trabajo de Calidad. Ventas sólo
  // recibe una señal vacía para volver a consultar sus propias muestras.
  if(evento==='MUESTRA_CREADA'||evento==='MUESTRA_ACTUALIZADA')
   this.server?.to('ventas').emit('LABORATORIO_COLA_ACTUALIZADA',{});
 }
}
