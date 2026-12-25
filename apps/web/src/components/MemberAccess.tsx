import { type Person, useMemberAccess } from "@contobot/client";
import { errorText } from "@contobot/client/lib/errors";
import { createContext, lazy, type ReactNode, Suspense, useContext, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import type { MemberAccessAsk } from "./MemberAccessDialog";

const LazyMemberAccessDialog = lazy(() =>
  import("./MemberAccessDialog").then((m) => ({ default: m.MemberAccessDialog })),
);

export type MemberAccessAction = "suspend" | "reactivate" | "signOut";
type Act = (person: Pick<Person, "userId" | "name">, action: MemberAccessAction) => void;
const AccessContext = createContext<Act | null>(null);

/** Suspend, reactivate or end the sessions of a member; null outside the workspace shell. */
export const useMemberAccessAction = () => useContext(AccessContext);

/**
 * Suspending and ending sessions ask first; reactivating only gives back, so it runs at once
 * (docs/adr/doug-0226-suspend-a-member.md).
 */
export function MemberAccessProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const access = useMemberAccess(org.id);
  const [ask, setAsk] = useState<MemberAccessAsk | null>(null);
  const act: Act = ({ userId, name }, action) => {
    if (action !== "reactivate") return setAsk({ userId, name, action });
    access.mutate(
      { userId, action },
      {
        onSuccess: () => toast.show(t("members.hold.reactivatedToast", { name })),
        onError: (e) => toast.show(errorText(t, e), "error"),
      },
    );
  };
  return (
    <AccessContext.Provider value={act}>
      {children}
      {ask && (
        <Suspense fallback={null}>
          <LazyMemberAccessDialog ask={ask} onClose={() => setAsk(null)} />
        </Suspense>
      )}
    </AccessContext.Provider>
  );
}
