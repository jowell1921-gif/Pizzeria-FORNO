"use client";

import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FormError } from "@/features/auth/form-parts";
import { useCartStore } from "@/features/cart/cart-store";
import { createClient } from "@/lib/supabase/client";

import {
  DELETE_CONFIRMATION,
  DELETION_EFFECTS,
  deleteAccount,
  deleteAccountErrorMessage,
} from "./account-deletion";
import { CardSection } from "./card-section";
import { useProfile } from "./profile-context";

/** «Eliminar mi cuenta»: explica las consecuencias y pide escribir ELIMINAR para confirmar. */
export function DeleteAccountCard() {
  const { token, profile } = useProfile();
  const clearCart = useCartStore((state) => state.clear);
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function close() {
    setOpen(false);
    setConfirmation("");
    setError(null);
  }

  async function confirm() {
    if (!token) return;
    setPending(true);
    setError(null);
    try {
      await deleteAccount(token);
    } catch (failure) {
      setError(deleteAccountErrorMessage(failure, profile));
      setPending(false);
      return;
    }
    // El usuario ya no existe en Supabase: basta con olvidar la sesión en este navegador.
    await createClient()?.auth.signOut({ scope: "local" });
    clearCart();
    router.replace("/eliminar-cuenta?eliminada=1");
    router.refresh();
  }

  return (
    <CardSection id="eliminar-cuenta" title="Eliminar mi cuenta" icon={Trash2}>
      <p className="text-sm">
        Puedes eliminar tu cuenta cuando quieras. Esta acción no se puede deshacer.
      </p>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        Eliminar mi cuenta
      </Button>

      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next && !pending) close();
        }}
      >
        <DialogContent className="p-6 sm:p-8">
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void confirm();
            }}
          >
            <DialogTitle className="pr-10">¿Eliminar tu cuenta?</DialogTitle>
            <DialogDescription className="text-base">
              No se puede deshacer. Esto es lo que pasará:
            </DialogDescription>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {DELETION_EFFECTS.map((effect) => (
                <li key={effect}>{effect}</li>
              ))}
            </ul>
            <div className="space-y-2">
              <Label htmlFor="delete-account-confirmation">
                Escribe {DELETE_CONFIRMATION} para confirmar
              </Label>
              <Input
                id="delete-account-confirmation"
                autoComplete="off"
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
              />
            </div>
            <FormError>{error}</FormError>
            <div className="grid gap-2 sm:grid-cols-2">
              <Button type="button" variant="outline" size="lg" disabled={pending} onClick={close}>
                Cancelar
              </Button>
              <Button
                type="submit"
                size="lg"
                variant="destructive"
                disabled={pending || confirmation.trim() !== DELETE_CONFIRMATION}
              >
                {pending ? "Eliminando…" : "Eliminar mi cuenta"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </CardSection>
  );
}
