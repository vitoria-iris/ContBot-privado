import {
  type InstallableCli,
  instanceQuery,
  type Machine,
  type MachineAccountKind,
  useApi,
  useCliInstall,
} from "@contobot/client";
import { type CliSetupTarget, useCliSetup } from "@contobot/client/lib/cli-setup";
import { errorText } from "@contobot/client/lib/errors";
import { cliInstallFailure, cliKind, installableCli } from "@contobot/client/lib/machines";
import { Button, HintLine, Icon, SettingNote, Spinner } from "@contobot/ui";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "@/lib/toast";
import { CommandBlock } from "../command-block";
import { useOrg } from "../org-context";

/** Keep the original warning at the caller for managed computers and programs outside the installer. */
export function CliMissing({
  machine,
  kind,
  ...props
}: {
  machine: Machine | undefined;
  kind: MachineAccountKind;
  computer: string;
  reason: "not_installed" | "cant_start";
  useKey?: ReactNode;
  onReady?: () => void;
}) {
  const cli = installableCli(kind);
  if (!machine || !cli || machine.kind === "managed") return null;
  return <InstallPanel key={`${machine.id}:${cli}:${props.reason}`} machine={machine} cli={cli} {...props} />;
}

function InstallPanel({ useKey, ...target }: CliSetupTarget & { useKey?: ReactNode }) {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const toast = useToast();
  const instance = useQuery(instanceQuery(useApi())).data;
  const setup = useCliSetup(target, org.id, me.user.id, instance?.url ?? location.origin, t, (message) =>
    toast.show(message),
  );
  return (
    <>
      {setup.busy ? (
        <p className="ac-setnote ac-iconline ac-setnote--live" role="status">
          <Spinner size={14} />
          <span>{setup.text}</span>
        </p>
      ) : (
        <SettingNote icon="alert" live>
          {setup.whyClaude ? (
            <HintLine name={t("common.about", { label: setup.program })} hint={t("connectAi.cli.claudeApp")}>
              {setup.text}
            </HintLine>
          ) : (
            setup.text
          )}
        </SettingNote>
      )}
      {setup.help && <p className="small muted">{setup.help}</p>}
      {setup.command && <CommandBlock command={setup.command} labelled />}
      <div className="ac-acts">
        {setup.link && (
          <Button asChild size="sm" variant="primary">
            <a href={setup.link.href} target="_blank" rel="noopener noreferrer">
              <Icon name="external" size={14} />
              {setup.link.label}
            </a>
          </Button>
        )}
        {setup.actions.map((action) => (
          <Button
            key={action.label}
            size="sm"
            variant={action.primary ? "primary" : "default"}
            disabled={setup.pending || action.disabled}
            loading={action.loading}
            onClick={action.press}
          >
            {action.label}
          </Button>
        ))}
        {useKey}
      </div>
    </>
  );
}

/**
 * The inbox row's one click for whoever connected the computer, when someone asked them for a coding CLI there: it
 * installs it, and says so while it runs.
 */
export function CliInstallButton({
  machineId,
  machineName,
  cli,
}: {
  machineId: string;
  machineName: string;
  cli: InstallableCli;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const run = useCliInstall(org.id, machineId, cli, true);
  const running = run.install?.state === "running";
  const program = t(`brain.card.${cliKind(cli)}`);
  // An install that ended badly says why where it was started; one that ended before this row opened says nothing.
  const was = useRef(run.install?.state);
  useEffect(() => {
    const failed = was.current === "running" && cliInstallFailure(t, run.install, { program, computer: machineName });
    if (failed) toast.show(failed, "error");
    was.current = run.install?.state;
  }, [run.install, t, program, machineName, toast]);
  return (
    <Button
      size="sm"
      variant="primary"
      loading={run.start.isPending || running}
      onClick={() => run.start.mutate(undefined, { onError: (err) => toast.show(errorText(t, err), "error") })}
    >
      {t("connectAi.cli.install", { program })}
    </Button>
  );
}
