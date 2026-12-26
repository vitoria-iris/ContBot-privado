import {
  type ChosenComputer,
  type NewAgentComputer,
  type OrgSummary,
  useNewAgentComputer as useChoice,
  useComputerSetup,
  useMachines,
  useMe,
} from "@contobot/client";
import { computerEdition } from "@contobot/client/lib/computer";
import { computerState, machineTitle } from "@contobot/client/lib/machines";
import { modeKey } from "@contobot/client/lib/workspace-mode";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { useOrgMaybe } from "@/providers/org";
import { Button, GroupedList, GroupedRow, haptics, InkOrbit, Sheet, Text } from "@/ui";
import { router } from "@/ui/navigation";
import { Note, Step, StepsCard } from "../ai/parts";
import { computerIcon } from "../outages/logic";

/** Over the first run no socket says a computer was connected: read again while the person connects it. */
const POLL_MS = 4000;

/** The computer the agent being made here works on (docs/adr/doug-0228-new-agent-computer.md). */
export function useNewAgentComputer(
  org: OrgSummary | null,
  { preferred, enabled = true }: { preferred?: string | null | undefined; enabled?: boolean } = {},
) {
  const meId = useMe().data?.user.id ?? null;
  const setup = useComputerSetup(org?.id ?? "", enabled && org !== null);
  return useChoice({ org, meId, edition: computerEdition(setup.data), preferred, enabled });
}

export const openConnectComputer = () => router.push("/settings/devices/connect");

/**
 * The computers to choose from, a row each (never a picker over the sheet this may be in), or, with none, why nothing
 * is made yet and how one connects: it shows up here by itself. `onConnect`: the other ways to connect one, where a
 * screen can open over this one.
 */
export function NewAgentComputerField({
  org,
  computer,
  disabled = false,
  onPick = computer.pick,
  onConnect,
}: {
  org: OrgSummary | null;
  computer: NewAgentComputer;
  disabled?: boolean;
  onPick?: (value: string) => void;
  onConnect?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  if (computer.state === "loading") return <ActivityIndicator />;
  if (computer.state === "failed")
    return (
      <View style={styles.none}>
        <Note icon="x">{t("newAgent.computer.failed")}</Note>
        <Button size="sm" variant="secondary" label={t("mobile.common.retry")} onPress={computer.retry} />
      </View>
    );
  if (computer.state === "none")
    return (
      <View style={styles.none}>
        <Text variant="subhead" tone="muted">
          {t("newAgent.computer.none")}
        </Text>
        <StepsCard>
          <Step n={1} title={t("mobile.devices.connect.appStep1")} />
          <Step n={2} divider title={t("mobile.devices.connect.appStep2")} />
          <Step n={3} divider title={t("mobile.devices.connect.appStep3", { org: org?.name ?? "" })} />
        </StepsCard>
        <AwaitComputer orgId={org?.id ?? ""} />
        {onConnect ? (
          <Button wide variant="secondary" label={t("newAgent.computer.connect")} onPress={onConnect} />
        ) : null}
      </View>
    );
  const host = t("machines.host.label");
  return (
    <GroupedList>
      {computer.options.map(({ value, machine }) => (
        <GroupedRow
          key={value}
          icon={machine ? computerIcon(machine.os) : "server"}
          label={
            machine ? machineTitle(machine, host) : t(modeKey(org, "computerSetup.title"), { org: org?.name ?? "" })
          }
          labelLines={2}
          sub={machine ? t(`computers.agents.state.${computerState(machine)}`) : t("newAgent.computer.onItsWay")}
          checked={computer.value === value}
          disabled={disabled}
          onPress={() => {
            haptics.selection();
            onPick(value);
          }}
        />
      ))}
    </GroupedList>
  );
}

function AwaitComputer({ orgId }: { orgId: string }) {
  const { t } = useTranslation();
  useMachines(orgId, true, POLL_MS);
  return (
    <Note icon={<InkOrbit size={15} />} live>
      {t("mobile.devices.connect.appWaiting")}
    </Note>
  );
}

type Ask = { orgId: string; preferred: string | null; done: (chosen: ChosenComputer | null) => void };

let present: ((ask: Ask) => void) | null = null;

/**
 * Asked before anything that makes agents without a computer field of its own: a card's Criar, a ready-made team, an
 * import, the Marketplace (docs/adr/doug-0228-new-agent-computer.md). A single computer is taken without a word,
 * several are asked about, and with none it says how to connect one. Null: the person gave up, so nothing is made.
 */
export function chooseComputer(orgId: string, preferred: string | null = null): Promise<ChosenComputer | null> {
  return new Promise((done) => (present ? present({ orgId, preferred, done }) : done({})));
}

/** The host of `chooseComputer`, mounted once at the app's root, over the first run too. */
export function ChooseComputerHost() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const current = useRef<Ask | null>(null);
  useEffect(() => {
    present = (next) => {
      // Asked again over an open one: the first gives way.
      current.current?.done(null);
      current.current = next;
      setAsk(next);
    };
    return () => {
      present = null;
      current.current?.done(null);
      current.current = null;
    };
  }, []);
  const answer = (chosen: ChosenComputer | null) => {
    const pending = current.current;
    current.current = null;
    pending?.done(chosen);
  };
  // Gone from the screen, unless a new one came meanwhile.
  const gone = () => {
    if (!current.current) setAsk(null);
  };
  return ask ? <Choice key={ask.orgId} ask={ask} onAnswer={answer} onGone={gone} /> : null;
}

function Choice({
  ask,
  onAnswer,
  onGone,
}: {
  ask: Ask;
  onAnswer: (chosen: ChosenComputer | null) => void;
  onGone: () => void;
}) {
  const { t } = useTranslation();
  const me = useMe();
  const here = useOrgMaybe();
  const org = me.data?.organizations.find((o) => o.id === ask.orgId) ?? null;
  const computer = useNewAgentComputer(org, { preferred: ask.preferred });
  const { state, options, machineId } = computer;
  // Whose sheet is up: a second ask of the same workspace opens it again.
  const [shown, setShown] = useState<Ask | null>(null);
  const [answered, setAnswered] = useState<Ask | null>(null);
  const after = useRef<(() => void) | null>(null);
  const waiting = answered !== ask;
  // Not one of theirs (yet): the server says which computer it takes, or why it takes none.
  const unknown = !me.isPending && !org;
  const single = shown !== ask && state === "choose" && options.length === 1;
  const finish = (chosen: ChosenComputer | null) => {
    if (!waiting) return;
    setAnswered(ask);
    onAnswer(chosen);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: once the computers are known
  useEffect(() => {
    if (!waiting) return;
    if (unknown || single) {
      finish(unknown ? {} : { machineId });
      onGone();
    } else if (org && state !== "loading") setShown(ask);
  }, [ask, unknown, single, state]);
  // The rest of Connect is a screen of the workspace open, never of the first run.
  const connects = here?.orgId === ask.orgId;
  return (
    <Sheet
      open={waiting && shown === ask}
      onClose={() => finish(null)}
      solid
      onGone={() => {
        after.current?.();
        after.current = null;
        onGone();
      }}
    >
      <View style={styles.sheet}>
        <View style={styles.head}>
          <Text variant="title2" accessibilityRole="header">
            {t("newAgent.computer.title")}
          </Text>
          {state === "none" ? null : (
            <Text variant="small" tone="muted">
              {t("newAgent.computer.lead")}
            </Text>
          )}
        </View>
        <NewAgentComputerField
          org={org}
          computer={computer}
          onConnect={
            connects
              ? () => {
                  after.current = openConnectComputer;
                  finish(null);
                }
              : undefined
          }
        />
        <Button
          variant="primary"
          wide
          label={t("common.continue")}
          disabled={!computer.ready}
          onPress={() => finish({ machineId })}
        />
        <Button variant="ghost" wide label={t("common.cancel")} onPress={() => finish(null)} />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  none: { gap: 12 },
  sheet: { gap: 16 },
  head: { gap: 4 },
});
