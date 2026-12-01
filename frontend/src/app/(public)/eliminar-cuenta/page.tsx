import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { PageTransition } from "@/components/layout/page-transition";
import { SectionHeading } from "@/components/layout/section-heading";
import { DELETION_EFFECTS } from "@/features/account/account-deletion";
import { FormSuccess } from "@/features/auth/form-parts";
import { List, LegalSection, P } from "@/features/legal/legal-parts";
import { COMPANY } from "@/lib/legal";

export const metadata: Metadata = {
  title: "Eliminar tu cuenta",
  description:
    "Cómo eliminar tu cuenta de FORNEA desde la web o desde la app, y qué datos se borran.",
};

const linkClass = "text-tomato-strong font-semibold underline underline-offset-4";

async function DeletedNotice({
  searchParams,
}: Pick<PageProps<"/eliminar-cuenta">, "searchParams">) {
  const params = await searchParams;
  if (params.eliminada !== "1") return null;
  return <FormSuccess>Tu cuenta se ha eliminado. Gracias por haber pedido en FORNEA.</FormSuccess>;
}

/**
 * Página pública para eliminar la cuenta (la piden Google Play y App Store): explica cómo hacerlo y
 * qué se borra. La eliminación se hace con la sesión iniciada, en «Mi cuenta» o en la app.
 */
export default function DeleteAccountPage({ searchParams }: PageProps<"/eliminar-cuenta">) {
  return (
    <PageTransition className="container-page section-y max-w-3xl space-y-6">
      <SectionHeading as="h1" eyebrow="Tu cuenta" title="Eliminar tu cuenta" />
      <Suspense fallback={null}>
        <DeletedNotice searchParams={searchParams} />
      </Suspense>
      <div className="space-y-8">
        <LegalSection title="Cómo eliminarla">
          <List
            items={[
              <>
                <strong>En la web:</strong> inicia sesión y ve a{" "}
                <Link href="/cuenta#eliminar-cuenta" className={linkClass}>
                  Mi cuenta → Eliminar mi cuenta
                </Link>
                .
              </>,
              <>
                <strong>En la app de FORNEA:</strong> Perfil → Eliminar mi cuenta.
              </>,
              <>
                <strong>Si no puedes acceder a tu cuenta:</strong> llama al {COMPANY.phone} e indica
                el correo de la cuenta. Podemos pedirte que acredites tu identidad.
              </>,
            ]}
          />
          <P>
            Si tienes un pedido en curso, podrás eliminarla cuando termine o lo canceles. La
            eliminación es inmediata y no se puede deshacer.
          </P>
        </LegalSection>
        <LegalSection title="Qué pasa con tus datos">
          <List items={DELETION_EFFECTS} />
          <P>
            Más información en la{" "}
            <Link href="/legal/privacidad" className={linkClass}>
              política de privacidad
            </Link>
            .
          </P>
        </LegalSection>
      </div>
    </PageTransition>
  );
}
