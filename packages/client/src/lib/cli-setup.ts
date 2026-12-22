import type { TFunction } from "i18next";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useCheckMachineClis, useCliInstall } from "../api/feature-queries";
import type { InstallableCli, Machine } from "../api/types";
import { knownErrorText } from "./errors";
import { firstName } from "./format";
import {
  CLI_GIT_MISSING,
  cliInstallFailure,
  cliKind,
  cliManualCommand,
  cliOneClick,
  GIT_FOR_WINDOWS_URL,
  isPaused,
  OPENCODE_DOWNLOAD_URL,
  serverCliCommand,
} from "./machines";

export interface CliSetupTarget {
  machine: Machine;
  cli: InstallableCli;
  computer: string;
  reason: "not_installed" | "cant_start";
  onReady?: () => void;
}

interface Action {
  label: string;
  primary?: boolean;
  loading?: boolean;
  disabled?: boolean;
  press: () => void;
}

/** Mount once per computer and program. Only the second press can start an install. A check never starts one. */
export function useCliSetup(
  { machine, cli, computer, reason, onReady }: CliSetupTarget,
  orgId: string,
  meId: string | null | undefined,
  origin: string,
  t: TFunction,
  notify: (message: string) => void,
) {
  const program = t(`brain.card.${cliKind(cli)}`);
  const words = { program, computer: machine.name || computer };
  const click = cliOneClick(machine, meId, cli);
  // System services install for all OS users as root. Connection here is strictly a user install.
  const personal = machine.mode !== "system";
  const broken = reason === "cant_start" ? (machine.cliErrors?.[cli] ?? "") : null;
  const online = machine.online && !isPaused(machine);
  const allowed =
    personal &&
    online &&
    click?.kind === "allow" &&
    broken === null &&
    (machine.execAllowed || !!machine.access?.tools);
  const run = useCliInstall(orgId, machine.id, cli, allowed, true);
  const check = useCheckMachineClis(orgId);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { install } = run;
  const state = install?.state;
  const running = state === "running" && !run.statusError;
  const pending = run.start.isPending || run.cancel.isPending || run.ask.isPending || check.isPending;
  const fail = (err: unknown) => setError(knownErrorText(t, err) ?? t("connectAi.cli.lost", words));
  const verify = () => {
    setError(null);
    check.mutate(machine.id, {
      onSuccess: ({ found }) => {
        if (!found.includes(cli)) return;
        notify(t("connectAi.cli.ready", words));
        onReady?.();
      },
      onError: fail,
    });
  };

  // An old "done" in the runner's single result slot must never restart a failed sign-in.
  const finished = useEffectEvent(() => {
    if (state === "done") verify();
    else if (!state || run.statusError) fail(run.statusError);
  });
  const watching = useRef(false);
  useEffect(() => {
    if (running) {
      watching.current = true;
      setConfirm(false);
    } else if (watching.current && !run.start.isPending) {
      watching.current = false;
      finished();
    }
  }, [running, run.start.isPending]);

  const start = () => {
    setConfirm(false);
    setError(null);
    check.reset();
    run.start.mutate(undefined, {
      onError: fail,
      onSuccess: ({ install: started }) => {
        if (!started || started.tool !== cli) return fail(null);
        if (started.state === "done") verify();
      },
    });
  };
  const git = install?.cause === "git_missing" || broken === CLI_GIT_MISSING;
  const checked = check.data?.found;
  const found = checked?.includes(cli);
  const ask = personal && click?.kind === "ask" && broken === null ? firstName(click.ownerName) : null;
  const failed = cliInstallFailure(t, install, words);
  const missing = t("connectAi.cli.missing", words);
  const confirming = confirm && allowed && !running;
  const actions: Action[] = [];
  let text = missing;
  let manual = false;
  if (check.isPending) text = t("connectAi.cli.checking", words);
  else if (running || run.start.isPending) {
    text = t("connectAi.cli.installing", words);
    if (running)
      actions.push({ label: t("common.cancel"), press: () => run.cancel.mutate(undefined, { onError: fail }) });
  } else if (confirming) {
    text = t("connectAi.cli.prompt", words);
    actions.push(
      { label: t("connectAi.cli.confirm"), primary: true, press: start },
      { label: t("common.cancel"), press: () => setConfirm(false) },
    );
  } else {
    if (error) text = error;
    else if (git) text = t("connectAi.cli.gitMissing", words);
    else if (broken !== null)
      text = broken
        ? t("connectAi.cli.cantStart", { ...words, message: broken })
        : t("brain.reasons.cant_start", words);
    else if (checked) text = t(found ? "connectAi.cli.ready" : "connectAi.cli.checked", words);
    else if (failed) text = failed;
    else if (state === "unsupported") text = t("connectAi.cli.failure.installer", words);
    else if (!machine.cliInstall || (click?.kind === "outdated" && machine.kind !== "host"))
      text = t("common.joinSentences", { a: missing, b: t("connectAi.cli.outdated", words) });
    manual =
      broken === null &&
      !found &&
      !ask &&
      (!allowed || !!error || !!failed || !!checked || state === "unsupported" || state === "canceled");
    if (allowed && !found && state !== "unsupported")
      actions.push({ label: t("connectAi.cli.installHere"), primary: !git, press: () => setConfirm(true) });
    if (ask)
      actions.push({
        label: t("machines.oneClick.ask", { name: ask }),
        loading: run.ask.isPending,
        press: () =>
          run.ask.mutate(undefined, {
            onSuccess: () => notify(t("connectAi.cli.asked", { name: ask })),
            onError: fail,
          }),
      });
    actions.push({ label: t("connectAi.cli.check"), disabled: !online, press: verify });
  }

  const windows = machine.os === "windows";
  const standalone = manual && windows && cli === "opencode";
  const command =
    manual && personal ? (serverCliCommand(machine, click, cli, origin) ?? cliManualCommand(machine.os, cli)) : null;
  const help = !manual
    ? null
    : standalone
      ? t("connectAi.cli.windowsOpenCode", words)
      : command
        ? t("connectAi.cli.manual", { ...words, terminal: windows ? "PowerShell" : "Terminal" })
        : t("connectAi.cli.path", {
            ...words,
            program:
              machine.mode === "system"
                ? `${program} (/usr/local/bin/${cli === "antigravity" ? "agy" : cli})`
                : program,
          });
  const link = standalone
    ? { href: OPENCODE_DOWNLOAD_URL, label: t("connectAi.cli.getOpenCode") }
    : git && !confirming && !running
      ? { href: GIT_FOR_WINDOWS_URL, label: t("connectAi.cli.getGit") }
      : null;
  const whyClaude = cli === "claude" && (windows || machine.os === "darwin") && text === missing;
  return {
    program,
    text,
    whyClaude,
    help,
    command,
    link,
    pending,
    busy: running || run.start.isPending || check.isPending,
    actions,
  };
}
