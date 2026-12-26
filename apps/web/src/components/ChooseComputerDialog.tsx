import { type ChosenComputer, useMe } from "@contobot/client";
import { Button, Dialog, DialogBody, DialogFooter } from "@contobot/ui";
import { lazy, Suspense, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { NewAgentComputerField, useNewAgentComputer } from "./NewAgentComputer";
import { OrgProvider } from "./org-context";

const LazyConnectDialog = lazy(() => import("./devices/ConnectDialog").then((m) => ({ default: m.ConnectDialog })));

/** Outside the workspace's shell no socket says a computer was connected: read again while the person connects it. */
const POLL_MS = 4000;

/** "Em qual computador?": one step before what makes the agents, for the workspace they are made in. */
export function ChooseComputerDialog({
  orgId,
  preferred,
  onDone,
}: {
  orgId: string;
  preferred?: string | null;
  onDone: (chosen: ChosenComputer | null) => void;
}) {
  const me = useMe();
  const org = me.data?.organizations.find((o) => o.id === orgId);
  // Not one of theirs (yet): the server says which computer it takes, or why it takes none.
  const unknown = !me.isPending && !org;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once it is known
  useEffect(() => {
    if (unknown) onDone({});
  }, [unknown]);
  if (!me.data || !org) return null;
  return (
    <OrgProvider org={org} me={me.data}>
      <Choice preferred={preferred} onDone={onDone} />
    </OrgProvider>
  );
}

function Choice({ preferred, onDone }: { preferred?: string | null; onDone: (chosen: ChosenComputer | null) => void }) {
  const { t } = useTranslation();
  const [connecting, setConnecting] = useState(false);
  const [asked, setAsked] = useState(false);
  const computer = useNewAgentComputer({ preferred, pollMs: asked ? POLL_MS : false });
  const { state, options, machineId } = computer;
  // Only one and nothing was asked yet: there is nothing to choose.
  const single = !asked && state === "choose" && options.length === 1;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once the computers are known
  useEffect(() => {
    if (single) onDone({ machineId });
    else if (state !== "loading") setAsked(true);
  }, [single, state]);
  if (!asked) return null;
  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => !open && onDone(null)}
        title={t("newAgent.computer.title")}
        description={state === "none" ? undefined : t("newAgent.computer.lead")}
        closeLabel={t("common.close")}
        width={440}
      >
        <DialogBody>
          <NewAgentComputerField computer={computer} onConnect={() => setConnecting(true)} />
        </DialogBody>
        <DialogFooter>
          <Button onClick={() => onDone(null)}>{t("common.cancel")}</Button>
          <Button variant="primary" disabled={!computer.ready} onClick={() => onDone({ machineId })}>
            {t("common.continue")}
          </Button>
        </DialogFooter>
      </Dialog>
      {connecting && (
        <Suspense fallback={null}>
          <LazyConnectDialog start={{ step: "choose" }} stay onClose={() => setConnecting(false)} />
        </Suspense>
      )}
    </>
  );
}
