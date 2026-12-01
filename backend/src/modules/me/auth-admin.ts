/** Operaciones de administración sobre las cuentas del proveedor de identidad (Supabase Auth). */
export interface AuthUserAdmin {
  /**
   * Borra el usuario del proveedor. Si ya no existe se da por borrado (la operación se puede
   * repetir). Lanza un error si el proveedor no responde o lo rechaza.
   */
  deleteUser(userId: string): Promise<void>;
}

interface SupabaseAuthAdminOptions {
  /** URL del proyecto (https://<ref>.supabase.co). */
  url: string;
  /** Clave secreta de Supabase: solo vive en el servidor, nunca en el navegador ni en Flutter. */
  secretKey: string;
}

const REQUEST_TIMEOUT_MS = 10_000;

export function createSupabaseAuthAdmin(options: SupabaseAuthAdminOptions): AuthUserAdmin {
  return {
    async deleteUser(userId) {
      const response = await fetch(
        `${options.url}/auth/v1/admin/users/${encodeURIComponent(userId)}`,
        {
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${options.secretKey}`,
            apikey: options.secretKey,
          },
        },
      );
      if (response.ok || response.status === 404) return;
      // Sin el cuerpo de la respuesta: podría contener datos del usuario.
      throw new Error(`Supabase rejected the user deletion (HTTP ${response.status})`);
    },
  };
}
