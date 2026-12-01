import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() },
  auth: { onAuthStateChange: vi.fn(), signOut: vi.fn() },
}));

vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: mocks.auth }) }));
vi.mock("next/navigation", () => ({
  useRouter: () => mocks.router,
  usePathname: () => "/cuenta",
}));

import { DeleteAccountCard } from "@/features/account/delete-account-card";
import { ProfileProvider } from "@/features/account/profile-context";
import { useCartStore } from "@/features/cart/cart-store";

const profile = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "ana@example.com",
  fullName: "Ana López",
  username: "ana_l",
  phone: "+34 600 000 000",
  profileComplete: true,
  marketingConsent: false,
  roles: [] as string[],
  permissions: ["profile:read:own"],
  selfAdminAvailable: true,
  createdAt: "2026-11-07T10:00:00.000Z",
};

/** API falsa: el perfil y, para DELETE /me, la respuesta indicada. */
function mockApi(onDelete: () => Response) {
  const deletes: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: URL | string, init: RequestInit = {}) => {
      if (init.method === "DELETE") {
        deletes.push(JSON.parse(String(init.body)));
        return onDelete();
      }
      return Response.json({ data: profile });
    }),
  );
  return deletes;
}

async function openDialog() {
  render(
    <ProfileProvider>
      <DeleteAccountCard />
    </ProfileProvider>,
  );
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Eliminar mi cuenta" }));
  return user;
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.auth.onAuthStateChange.mockImplementation((callback: (e: string, s: unknown) => void) => {
    callback("INITIAL_SESSION", { access_token: "token" });
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  });
});

describe("delete account", () => {
  it("asks to type ELIMINAR, deletes, signs out locally and empties the cart", async () => {
    const deletes = mockApi(() => new Response(null, { status: 204 }));
    const clear = vi.spyOn(useCartStore.getState(), "clear");
    const user = await openDialog();

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Pierdes tus puntos de FORNEA CLUB");
    const confirm = screen.getAllByRole("button", { name: "Eliminar mi cuenta" }).at(-1)!;
    expect(confirm).toBeDisabled();

    await user.type(screen.getByLabelText("Escribe ELIMINAR para confirmar"), "eliminar");
    expect(confirm).toBeDisabled();
    await user.clear(screen.getByLabelText("Escribe ELIMINAR para confirmar"));
    await user.type(screen.getByLabelText("Escribe ELIMINAR para confirmar"), "ELIMINAR");
    await user.click(confirm);

    await waitFor(() =>
      expect(mocks.router.replace).toHaveBeenCalledWith("/eliminar-cuenta?eliminada=1"),
    );
    expect(deletes).toEqual([{ confirm: "ELIMINAR" }]);
    expect(mocks.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(clear).toHaveBeenCalled();
  });

  it("explains why it cannot delete and keeps the session", async () => {
    mockApi(() =>
      Response.json(
        { error: { code: "ACTIVE_ORDERS", message: "The account has orders in progress" } },
        { status: 409 },
      ),
    );
    const user = await openDialog();
    await user.type(await screen.findByLabelText("Escribe ELIMINAR para confirmar"), "ELIMINAR");
    await user.click(screen.getAllByRole("button", { name: "Eliminar mi cuenta" }).at(-1)!);

    expect(await screen.findByRole("alert")).toHaveTextContent("Tienes pedidos en curso");
    expect(mocks.auth.signOut).not.toHaveBeenCalled();
    expect(mocks.router.replace).not.toHaveBeenCalled();
  });
});
