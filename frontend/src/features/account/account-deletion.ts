import { ApiError, apiRequestVoid } from "@/lib/api";

import type { Profile } from "./profile";

/** Palabra que hay que escribir para confirmar (la exige también el servidor). */
export const DELETE_CONFIRMATION = "ELIMINAR";

/** Qué se borra y qué se conserva: lo mismo en «Mi cuenta», en la página pública y en la app. */
export const DELETION_EFFECTS = [
  "Se borran tus datos personales (nombre, teléfono, NIF), tus direcciones y tu carrito.",
  "Pierdes tus puntos de FORNEA CLUB y las recompensas que no hayas usado.",
  "Tus pedidos, tickets y facturas se conservan sin tus datos de contacto durante los plazos que exige la ley (las facturas, con los datos fiscales con que se emitieron).",
  "Tu correo queda libre: podrás crear una cuenta nueva con él, pero empezará de cero.",
] as const;

export function deleteAccount(token: string) {
  return apiRequestVoid("/me", {
    token,
    method: "DELETE",
    body: { confirm: DELETE_CONFIRMATION },
  });
}

export function deleteAccountErrorMessage(
  failure: unknown,
  profile: Profile | null | undefined,
): string {
  const code = failure instanceof ApiError ? failure.code : null;
  switch (code) {
    case "ACTIVE_ORDERS":
      return "Tienes pedidos en curso. Podrás eliminar tu cuenta cuando terminen o los canceles.";
    case "STAFF_ACCOUNT":
      return profile?.selfAdminAvailable && profile.roles.every((role) => role === "ADMIN")
        ? "Primero deja de ser administrador (botón de arriba) y vuelve a intentarlo."
        : "Las cuentas del personal se gestionan desde el panel. Habla con el administrador.";
    case "ACCOUNT_DELETION_UNAVAILABLE":
      return "Ahora mismo no se puede eliminar la cuenta. Inténtalo más tarde.";
    case "NETWORK_ERROR":
      return "No se pudo conectar con el servidor. Tu cuenta no se ha eliminado.";
    default:
      return "No se ha podido eliminar la cuenta. Inténtalo de nuevo.";
  }
}
