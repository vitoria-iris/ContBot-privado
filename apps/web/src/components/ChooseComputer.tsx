import type { ChosenComputer } from "@contobot/client";
import { createContext, lazy, type ReactNode, Suspense, useCallback, useContext, useState } from "react";

const LazyDialog = lazy(() => import("./ChooseComputerDialog").then((m) => ({ default: m.ChooseComputerDialog })));

/** `preferred`: the computer already chosen when it asks (the one a proposal's plan is on). */
type Choose = (orgId: string, preferred?: string | null) => Promise<ChosenComputer | null>;

const ChooseComputerContext = createContext<Choose>(async () => ({}));

/**
 * Asked before anything that makes agents without a computer field of its own: a card's Criar, a ready-made team, an
 * import, the Marketplace (docs/adr/doug-0228-new-agent-computer.md). A single computer is taken without a word, several
 * are asked about, and with none it asks to connect one. Null: the person gave up, so nothing is made.
 */
export const useChooseComputer = () => useContext(ChooseComputerContext);

/** Around every signed-in page, the workspace's and the ones outside it (the onboarding, a shared item). */
export function ChooseComputerProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<{
    orgId: string;
    preferred?: string | null;
    done: (chosen: ChosenComputer | null) => void;
  } | null>(null);
  const choose = useCallback<Choose>(
    (orgId, preferred) =>
      new Promise((resolve) =>
        setRequest((current) => {
          // Asked again over an open one: the first gives way.
          current?.done(null);
          return { orgId, preferred, done: resolve };
        }),
      ),
    [],
  );
  return (
    <ChooseComputerContext.Provider value={choose}>
      {children}
      {request && (
        <Suspense fallback={null}>
          <LazyDialog
            key={request.orgId}
            orgId={request.orgId}
            preferred={request.preferred}
            onDone={(chosen) => {
              setRequest(null);
              request.done(chosen);
            }}
          />
        </Suspense>
      )}
    </ChooseComputerContext.Provider>
  );
}
