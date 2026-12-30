'use client';

import { useSyncExternalStore } from 'react';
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

// Solo sustituye los acentos del panel. Las prioridades y alertas conservan su paleta.
const rosaPastel = [
  'min-h-screen bg-[#fff1f6] text-[#402637] accent-[#98365f]',
  '[--color-teal-50:#fce7f0] [--color-teal-200:#f7bdd6] [--color-teal-500:#ce628e]',
  '[--color-teal-700:#98365f] [--color-teal-800:#802949] [--color-teal-900:#68203e]',
  '[--color-slate-50:#fff4f8] [--color-slate-200:#f4cddd] [--color-slate-300:#dfafc4]',
  '[&>section>header]:rounded-xl [&>section>header]:bg-[#fbd6e6] [&>section>header]:p-4',
  '[&_button.border:hover]:bg-[#fce7f0] [&_:focus-visible]:outline-[#98365f]',
].join(' ');

export default function Page() {
  const rosa = useSyncExternalStore(observarSesion, usaRosaPastel, () => false);
  return (
    <div className={rosa ? rosaPastel : 'contents'}>
      <IrfmPanel area="irfm" />
    </div>
  );
}
