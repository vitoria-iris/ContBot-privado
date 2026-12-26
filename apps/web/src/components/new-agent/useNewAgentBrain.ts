import {
  useAiAccounts,
  useBrainMachines,
  useCredentials,
  useModels,
  useNewAgentSetup,
  usePlatformKey,
} from "@contobot/client";
import { newAgentStart } from "@contobot/client/lib/agent-setup";
import {
  brainPickInput,
  brainPickOptions,
  ownSignInOption,
  planAccountOption,
  planAccountOptionOf,
} from "@contobot/client/lib/brain-picker";
import { can } from "@contobot/client/lib/permissions";
import { AUTO, modelChoices, usableModels } from "@contobot/client/lib/providers";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "@/api/context";
import type { PlanChoice } from "@/components/AgentFields";
import { usePlanHold } from "@/components/ai/plan-hold";
import { useOrg } from "@/components/org-context";
import { useComputerEdition } from "@/components/WorkspaceComputer";

/**
 * What a new agent made from its card thinks with (ADR 0164), as "Criar agente" starts it (ADR 0094): the last setup
 * saved or used on other agents, where it can think for it; else a plan account of the person's own with room for one
 * more agent; else a computer of theirs whose Claude Code or Codex is signed in; else Automático on the API.
 * `hasAi`: it will be able to think right away (else its chat asks for an AI).
 * `accountId`: a plan account of the person's own it starts on instead ("Criar um agente com este plano").
 * `machineId`: the computer chosen for it. Its plan is one of that computer's, never one that would move it elsewhere.
 */
export function useNewAgentBrain(accountId: string | undefined, machineId: string | null) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const api = useApi();
  const models = useModels();
  const credentials = useCredentials(org.id);
  const platform = usePlatformKey(org.id);
  const brainMachines = useBrainMachines(org.id);
  const aiAccounts = useAiAccounts(org.id);
  const lastSetup = useNewAgentSetup(org.id);
  const held = usePlanHold() !== null;
  const edition = useComputerEdition(org.id);
  const choices = useMemo(
    () => modelChoices(models.data?.models ?? [], credentials.data ?? [], platform.data ?? false),
    [models.data, credentials.data, platform.data],
  );
  const usable = useMemo(() => usableModels(choices), [choices]);
  const lastStart = newAgentStart(lastSetup.data, {
    ownerIsMe: true,
    admin: can(org, "manage_agents"),
    usable,
    keys: credentials.data ?? [],
  });
  const elsewhere = (id: string) => machineId !== null && id !== machineId;
  // The last setup thinks on another computer: this one's own plans, as with no last setup.
  const start = lastStart && lastStart.brain !== "model" && elsewhere(lastStart.machineId) ? null : lastStart;
  const options = useMemo(
    () =>
      brainPickOptions(t, i18n.language, {
        api: choices,
        machines: (brainMachines.data ?? []).filter((m) => machineId === null || m.machineId === machineId),
        accounts: (aiAccounts.data?.accounts ?? []).filter((a) => machineId === null || a.machineId === machineId),
        ownerIsMe: true,
        held,
        edition,
      }),
    [t, i18n.language, choices, brainMachines.data, aiAccounts.data, held, edition, machineId],
  );
  const asked = accountId ? planAccountOptionOf(options, accountId)?.pick : undefined;
  const last = asked ? null : start;
  const own =
    asked ??
    (start === null
      ? (planAccountOption(options) ?? ownSignInOption(options, aiAccounts.data?.computers))?.pick
      : undefined);
  const plan: PlanChoice | null =
    last && last.brain !== "model"
      ? {
          kind: last.brain,
          machineId: last.machineId,
          ...(last.account ? { accountId: last.account.id, label: last.account.label } : {}),
        }
      : own && own.kind !== "model" && own.kind !== "connect"
        ? {
            kind: own.kind,
            machineId: own.machineId,
            ...(own.accountId ? { accountId: own.accountId, label: own.account } : {}),
            model: AUTO,
          }
        : null;
  const onModel = last?.brain === "model" ? last : null;
  return {
    hasAi: !held && (plan !== null || onModel !== null || usable.size > 0),
    input: {
      model: onModel?.model ?? AUTO,
      credentialId: onModel?.key ?? null,
      ...(lastStart?.autonomy ? { autonomy: lastStart.autonomy } : {}),
    },
    /** Its plan, once it exists on its computer: its "Quem pensa". */
    apply: async (agentId: string) => {
      if (!plan) return;
      await api.agents.setBrain(org.id, agentId, last && last.brain !== "model" ? last.input : brainPickInput(plan));
    },
  };
}
