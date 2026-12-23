'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { tieneLaboratorio } from '@/utils/areas';
import { sesionActual } from '@/utils/api';

/**
 * UX guard only; all authorization remains enforced by NestJS @Areas.
 * El operador de tanques no puede recorrer páginas de otro módulo desde URL.
 */
export default function SessionRouteGate({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [permitido, setPermitido] = useState(false);

  useEffect(() => {
    const verificarRuta = () => {
      if(sesionActual()?.area==='operador' && pathname!=='/'){setPermitido(false);window.location.replace('/operador/index.html');return;}
      if(sesionActual()?.area==='irfm' && pathname!=='/' && pathname!=='/irfm' && !(pathname==='/laboratorio'&&tieneLaboratorio(sesionActual()))){setPermitido(false);router.replace('/irfm');return;}
      if(pathname==='/laboratorio'&&!tieneLaboratorio(sesionActual())){setPermitido(false);router.replace(sesionActual()?.area==='calidad'?'/calidad':'/');return;}
      const esOperador = sesionActual()?.area === 'operador_tanques';
      const puedeVer = !esOperador || pathname === '/tanques' || pathname === '/';
      setPermitido(puedeVer);
      if (!puedeVer) router.replace('/tanques');
    };
    verificarRuta();
    window.addEventListener('sesion-cambiada', verificarRuta);
    window.addEventListener('storage', verificarRuta);
    return () => {
      window.removeEventListener('sesion-cambiada', verificarRuta);
      window.removeEventListener('storage', verificarRuta);
    };
  }, [pathname, router]);

  return permitido ? <>{children}</> : null;
}

