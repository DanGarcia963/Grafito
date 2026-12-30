'use client';

import { useSyncExternalStore } from 'react';
import styles from './rosa.module.css';
import IrfmPanel from '@/components/IrfmPanel';
import { sesionActual } from '@/utils/api';

function observarSesion(actualizar: () => void) {
  window.addEventListener('sesion-cambiada', actualizar);
  window.addEventListener('storage', actualizar);
  return () => {
    window.removeEventListener('sesion-cambiada', actualizar);
    window.removeEventListener('storage', actualizar);
  };
}

function usaRosaPastel() {
  const sesion = sesionActual();
  return Boolean(sesion?.token && sesion.area === 'irfm' &&
    sesion.usuario === 'Yesenia_Salgado');
}

export default function Page() {
  const rosa = useSyncExternalStore(observarSesion, usaRosaPastel, () => false);
  return (
    <div className={rosa ? styles.rosa : 'contents'}>
      <IrfmPanel area="irfm" />
    </div>
  );
}
