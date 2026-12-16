'use client';

import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';
import { API_URL, pedir } from '@/utils/api';

type Area = 'operador' | 'produccion' | 'operador_tanques' | 'calidad' | 'id' | 'ventas' | 'crm_admin' | 'seguridad' | 'costos' | 'logistica' | 'almacen' | 'contaduria';

export default function LoginPage() {
const [area, setArea] = useState<Area>('produccion');
const [usuario, setUsuario] = useState('');
const [password, setPassword] = useState('');
const [error, setError] = useState('');

const router = useRouter();

const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
e.preventDefault();
setError('');


try {
 const sesion=await pedir('/api/auth/login',{usuario:usuario.trim(),password,area});
 if (typeof sesion?.token !== 'string' || !sesion.token.trim()) {
  throw new Error('El servidor no devolvió un token de sesión. Revisa la respuesta de /api/auth/login.');
 }
 localStorage.setItem('sesion',JSON.stringify(sesion));window.dispatchEvent(new Event('sesion-cambiada'));
 if(area==='operador'){localStorage.setItem('operadorApi',API_URL);window.location.assign('/operador/index.html');return;}
 router.push(area === 'seguridad' || area === 'contaduria' ? '/matriz' : area === 'calidad' ? '/calidad' : area === 'produccion' || area === 'operador_tanques' ? '/tanques' : area === 'ventas' || area === 'crm_admin' ? '/ventas-muestras' : area === 'costos' ? '/costos' : area === 'logistica' ? '/logistica-entregas' : area === 'almacen' ? '/manifiestos' : '/investigacion');
} catch(e){setError(e instanceof Error?e.message:'No se pudo iniciar sesión');}

};

return ( <main className="min-h-screen bg-slate-100 flex items-center justify-center p-4"> <form
     onSubmit={handleSubmit}
     className="w-full max-w-md bg-white rounded-2xl shadow-xl p-8"
   > <h1 className="text-2xl font-bold text-slate-800 text-center">
US Technologies </h1>
    <p className="text-center text-slate-500 mt-1 mb-6">
      Iniciar sesión por Área
    </p>

    <label className="block text-sm font-medium text-slate-700 mb-1">
      Área
    </label>

    <select
      value={area}
      onChange={(e) => setArea(e.target.value as Area)}
      className="w-full border rounded-lg p-2.5 mb-4"
    >
      <option value="produccion">Producción · Responsable general</option>
      <option value="operador_tanques">Producción · Operador de tanques Grafito</option>
      <option value="calidad">Muestras · Calidad</option>
      <option value="id">I+D · Análisis de muestras</option>
      <option value="ventas">Ventas · CRM de muestras I+D</option>
      <option value="crm_admin">Administrador · CRM global</option>
      <option value="costos">Costos · Precios objetivo</option>
      <option value="seguridad">Seguridad · SHyMA</option>
      <option value="logistica">Logística · Manifiestos</option>
      <option value="operador">Operador · Recolecciones</option>
      <option value="almacen">Almacén · Manifiestos</option>
      <option value="contaduria">Contaduría · Matriz Legal y Manifiestos</option>
    </select>

    <label className="block text-sm font-medium text-slate-700 mb-1">
      Usuario
    </label>

    <input
      type="text"
      value={usuario}
      onChange={(e) => setUsuario(e.target.value)}
      className="w-full border rounded-lg p-2.5 mb-4"
      placeholder="Ej. produccion"
      required
    />

    <label className="block text-sm font-medium text-slate-700 mb-1">
      Contraseña
    </label>

    <input
      type="password"
      value={password}
      onChange={(e) => setPassword(e.target.value)}
      className="w-full border rounded-lg p-2.5 mb-4"
      placeholder="Tu contraseña"
      required
    />

    {area==='operador' && <details className="mb-4 text-sm text-teal-800"><summary>Activar mi cuenta de operador</summary>
      <p>Escribe arriba tu nueva contraseña (12 a 128 caracteres) y pega el código de Logística.</p>
      <input id="invitacion" autoComplete="off" placeholder="Código de activación" className="border p-2 w-full" />
      <button type="button" className="p-2 font-bold" onClick={async()=>{
        try{const {usuario}=await pedir('/api/auth/operador/activar',{codigo:(document.getElementById('invitacion') as HTMLInputElement).value.trim(),password});setUsuario(usuario);setError('Cuenta activada. Tu usuario es '+usuario+'. Pulsa Entrar.');}
        catch(err){setError(err instanceof Error?err.message:'Revisa tu invitación');}
      }}>Activar cuenta</button></details>}
    {error && (
      <p className="text-sm text-red-600 mb-4">
        {error}
      </p>
    )}

    <button
      type="submit"
      className="w-full bg-blue-600 text-white rounded-lg p-2.5 hover:bg-blue-700 transition font-medium"
    >
      Entrar al Sistema
    </button>
    <a href="/acceso-cliente" className="mt-6 block text-center text-sm font-medium text-emerald-800 hover:underline">Acceso exclusivo para clientes</a>
  </form>
</main>


);
}
