import { type NewAgentComputer, useNewAgentComputer as useChoice } from "@contobot/client";
import { NO_COMPUTER, WORKSPACE_COMPUTER_KIND } from "@contobot/client/lib/computer";
import { computerKind, computerState, machineTitle } from "@contobot/client/lib/machines";
import { modeKey } from "@contobot/client/lib/workspace-mode";
import { Button, ComputerIcon, Select, type SelectOption } from "@contobot/ui";
import { useTranslation } from "react-i18next";
import { useConnectAi } from "@/components/ConnectAi";
import { LoadingLine } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useComputerEdition } from "@/components/WorkspaceComputer";

type Options = Omit<Parameters<typeof useChoice>[0], "org" | "meId" | "edition">;

/** The computer the agent being made here works on (docs/adr/doug-0228-new-agent-computer.md). */
export function useNewAgentComputer(options: Options = {}) {
  const { org, me } = useOrg();
  return useChoice({ ...options, org, meId: me.user.id, edition: useComputerEdition(org.id) });
}

/**
 * The computer field of every place that makes an agent: the computers to choose from, or, with none, why nothing is
 * made yet and "Conectar computador" over what was already filled in.
 */
export function NewAgentComputerField({
  computer,
  id,
  invalid,
  onPick = computer.pick,
  onConnect,
}: {
  computer: NewAgentComputer;
  id?: string;
  invalid?: boolean;
  onPick?: (value: string) => void;
  /** Outside the workspace's shell, where its Connect isn't. */
  onConnect?: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const shell = useConnectAi();
  const connect = onConnect ?? (shell ? () => shell.pair({ step: "choose" }) : undefined);
  if (computer.state === "loading") return <LoadingLine width={240} />;
  if (computer.state === "failed")
    return (
      <div className="ac-actline">
        <span className="small muted">{t("newAgent.computer.failed")}</span>
        <Button size="sm" icon="refresh" onClick={computer.retry}>
          {t("common.retry")}
        </Button>
      </div>
    );
  if (computer.state === "none")
    return (
      <div className="ac-actline" role={invalid ? "alert" : undefined}>
        <span className="small muted">{t("newAgent.computer.none")}</span>
        {connect && (
          <Button size="sm" icon="plus" onClick={connect}>
            {t("newAgent.computer.connect")}
          </Button>
        )}
      </div>
    );
  const host = t("machines.host.label");
  const options: SelectOption[] = computer.options.map(({ value, machine }) => ({
    value,
    label: machine ? machineTitle(machine, host) : t(modeKey(org, "computerSetup.title"), { org: org.name }),
    description: machine ? t(`computers.agents.state.${computerState(machine)}`) : t("newAgent.computer.onItsWay"),
    leading: (
      <ComputerIcon kind={value === NO_COMPUTER ? WORKSPACE_COMPUTER_KIND : computerKind(machine?.os)} size={16} />
    ),
  }));
  return (
    <Select
      id={id}
      aria-label={t("newAgent.computer.label")}
      placeholder={t("newAgent.computer.placeholder")}
      value={computer.value ?? undefined}
      options={options}
      onValueChange={onPick}
    />
  );
}
