export function correoVendedorConfigurado(personaId: number): string | null {
  try {
    const users = JSON.parse(process.env.UST_USUARIOS_JSON || '[]');
    if (!Array.isArray(users)) return null;
    const user = users.find(
      (item: any) =>
        Number(item?.personaId) === personaId &&
        Array.isArray(item?.areas) &&
        item.areas.includes('ventas'),
    );
    return typeof user?.correo === 'string' &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user.correo)
      ? user.correo.trim()
      : null;
  } catch {
    return null;
  }
}
