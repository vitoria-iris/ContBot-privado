import type { AccountPolicyInput, AccountRunOrigin, MachineAccount, MachineAccountRole } from "@contobot/client";
import { keys, useApi, useSetAccountPolicy } from "@contobot/client";
import { standInLevels, standInLevelText, stuckAtLimit } from "@contobot/client/lib/ai-accounts";
import { ceilingReservedPercent, partitionAccountSlots, type SlottedAccount } from "@contobot/client/lib/ai-cockpit";
import { errorText } from "@contobot/client/lib/errors";
import {
  ANTIGRAVITY_MODELS,
  DEVIN_CLI_MODELS,
  GROK_BUILD_MODELS,
  planModelValue,
  planOf,
  STAND_IN_ORDER_MAX,
  type StandInEffort,
  standInEfforts,
} from "@contobot/client/lib/plans";
import { Button, Checkbox, Field, Select } from "@contobot/ui";
import { useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { accountName } from "@/lib/plan-usage";
import { useToast } from "@/lib/toast";
import "./account-slots.css";

/*
 * An account's place in the backup queue and its rules (`docs/adr/doug-0171-surgical-plan-control.md`), in pieces: the
 * cockpit's list (`AccountSlotsCard`) and the accounts' rows in Configurações › IA e uso (`PlanUsageCards`) draw the
 * same ones, so neither screen needs a second list of the same accounts.
 */

export type SlottedMachineAccount = MachineAccount & { machineId: string; computer: string };

const CEILING_PRESETS = [50, 70, 80, 90, 100] as const;
const ALL_ORIGINS: readonly AccountRunOrigin[] = ["chat", "routine", "handoff"];
const AUTO_VALUE = "__auto__";

export type BrainModelChoiceList = Partial<Record<string, readonly { value: string; label: string }[]>>;

export const slotAccountName = (t: TFunction, a: SlottedMachineAccount) =>
  accountName(t, { ...a, machineName: a.computer });

function reserveModelOptions(
  t: TFunction,
  account: SlottedMachineAccount,
  byKind?: BrainModelChoiceList,
): { value: string; label: string }[] {
  const fromBrain = byKind?.[account.kind];
  let list: { value: string; label: string }[] = [];
  if (fromBrain && fromBrain.length > 0) {
    list = fromBrain.map((m) => ({ value: m.value, label: m.label }));
  } else {
    const plan = account.provider ? planOf(account.provider) : undefined;
    if (plan) {
      list = plan.claudeCode.models.map((m) => ({ value: planModelValue(m), label: m.label }));
    } else if (account.kind === "antigravity") {
      list = ANTIGRAVITY_MODELS.map((m) => ({ value: m.id, label: m.label }));
    } else if (account.kind === "grok") {
      list = GROK_BUILD_MODELS.map((m) => ({ value: m.id, label: m.label }));
    } else if (account.kind === "devin") {
      list = DEVIN_CLI_MODELS.map((m) => ({ value: m.id, label: m.label }));
    } else if (account.kind === "claude_code") {
      list = [
        { value: "opus", label: "Opus" },
        { value: "sonnet", label: "Sonnet" },
        { value: "haiku", label: "Haiku" },
      ];
    } else if (account.kind === "codex") {
      list = [
        { value: "gpt-6-sol", label: "GPT-6 Sol" },
        { value: "gpt-6-luna", label: "GPT-6 Luna" },
      ];
    }
  }
  const current = account.standInModel;
  if (current && !list.some((m) => m.value === current)) {
    list = [{ value: current, label: current }, ...list];
  }
  return [{ value: AUTO_VALUE, label: t("aiCockpit.modelAutoDefault") }, ...list];
}

/** Whether an account's badge says something of its own: its number, or that the queue leaves it out. */
export const slotSays = (slot: SlottedAccount<SlottedMachineAccount>) =>
  slot.queueSlot !== null || slot.role !== "queue";

export function slotBadgeText(t: TFunction, slot: SlottedAccount<SlottedMachineAccount>): string {
  if (slot.queueSlot === 1) return t("aiCockpit.primaryBadge");
  if (typeof slot.queueSlot === "number" && slot.reserveIndex !== null) {
    return t("aiCockpit.reserveBadge", { n: slot.reserveIndex });
  }
  if (slot.role === "isolated") return t("aiCockpit.isolatedBadge");
  if (slot.role === "paused") return t("aiCockpit.pausedBadge");
  return t("aiCockpit.unplaced");
}

function originLabel(t: TFunction, origin: AccountRunOrigin): string {
  if (origin === "chat") return t("aiCockpit.originChat");
  if (origin === "routine") return t("aiCockpit.originRoutines");
  return t("aiCockpit.originHandoffs");
}

/** The viewer's accounts by place in the queue, and what changes them. One account's rules are open at a time. */
export function useAccountSlots(
  accounts: readonly SlottedMachineAccount[],
  /** The accounts on screen when a computer filters the list: moving swaps with the neighbour shown. */
  shown: readonly SlottedMachineAccount[] = accounts,
) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const policyMutation = useSetAccountPolicy(org.id);
  const [openId, setOpenId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);

  const partition = partitionAccountSlots(accounts);
  // `movable` describes automatic moves within one CLI. Saving the explicit order replaces it for every CLI.
  const myQueueIds = partition.queue.filter((s) => s.account.mine).map((s) => s.account.id);
  const visibleIds = partitionAccountSlots(shown)
    .queue.filter((s) => s.account.mine)
    .map((s) => s.account.id);
  const full = myQueueIds.length >= STAND_IN_ORDER_MAX;
  const busy = reordering || policyMutation.isPending;

  const invalidateAll = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: keys.aiCockpit(org.id) }),
      qc.invalidateQueries({ queryKey: keys.aiAccounts(org.id) }),
      qc.invalidateQueries({ queryKey: keys.planUsage(org.id) }),
    ]);

  const handleMove = async (accountId: string, delta: -1 | 1) => {
    const neighbor = visibleIds[visibleIds.indexOf(accountId) + delta];
    if (!neighbor) return;
    const nextIds = [...myQueueIds];
    nextIds[myQueueIds.indexOf(accountId)] = neighbor;
    nextIds[myQueueIds.indexOf(neighbor)] = accountId;
    setReordering(true);
    try {
      await api.machines.setStandInOrder(org.id, nextIds);
      await invalidateAll();
    } catch (err) {
      toast.show(errorText(t, err));
    } finally {
      setReordering(false);
    }
  };

  // An account of the viewer's read as at its limit: asked again without signing in again (`recheckAiAccount`).
  const handleRecheck = async (account: SlottedMachineAccount) => {
    setReordering(true);
    try {
      await api.machines.recheckAccount(org.id, account.id);
      await invalidateAll();
      toast.show(t("aiAccounts.page.rechecked", { label: slotAccountName(t, account) }));
    } catch (err) {
      toast.show(errorText(t, err));
    } finally {
      setReordering(false);
    }
  };

  const handleEffortChange = async (accountId: string, nextEffort: StandInEffort | null) => {
    setReordering(true);
    try {
      await api.machines.setStandInOrder(org.id, myQueueIds, { [accountId]: nextEffort });
      await invalidateAll();
    } catch (err) {
      toast.show(errorText(t, err));
    } finally {
      setReordering(false);
    }
  };

  const applyPolicy = async (accountId: string, input: AccountPolicyInput) => {
    try {
      await policyMutation.mutateAsync({ accountId, input });
      await invalidateAll();
      toast.show(t("aiCockpit.policySaved"));
    } catch (err) {
      toast.show(errorText(t, err));
    }
  };

  const toggle = (accountId: string) => setOpenId((cur) => (cur === accountId ? null : accountId));

  return {
    partition,
    myQueueIds,
    visibleIds,
    full,
    busy,
    openId,
    toggle,
    handleMove,
    handleRecheck,
    handleEffortChange,
    applyPolicy,
  };
}

export type AccountSlots = ReturnType<typeof useAccountSlots>;

/** "Conta #1 · Titular", "Reserva #1", "Isolada · Dedicada", "Pausada". */
export function SlotBadge({ slot }: { slot: SlottedAccount<SlottedMachineAccount> }) {
  const { t } = useTranslation();
  return (
    <span
      className={`slots-badge${slot.queueSlot === 1 ? " slots-badge--primary" : slot.role === "isolated" ? " slots-badge--isolated" : slot.role === "paused" ? " slots-badge--paused" : ""}`}
    >
      {slotBadgeText(t, slot)}
    </span>
  );
}

const originsOf = (account: SlottedMachineAccount): AccountRunOrigin[] =>
  account.policy?.allowedOrigins && account.policy.allowedOrigins.length > 0
    ? account.policy.allowedOrigins
    : [...ALL_ORIGINS];

/** The rules in force, each a tag: the ceiling, the only origins it takes, the model it runs as a backup. */
export function SlotTags({ account }: { account: SlottedMachineAccount }) {
  const { t } = useTranslation();
  const currentOrigins = originsOf(account);
  const originRestricted = currentOrigins.length < ALL_ORIGINS.length;
  const currentCeiling = account.policy?.maxWindowPercent ?? null;
  if (currentCeiling === null && !originRestricted && !account.standInModel) return null;
  return (
    <div className="slots-tags">
      {currentCeiling !== null && (
        <span className="slots-tag">{t("aiCockpit.ceilingMarker", { pct: currentCeiling })}</span>
      )}
      {originRestricted &&
        currentOrigins.map((origin) => (
          <span key={origin} className="slots-tag">
            {originLabel(t, origin)}
          </span>
        ))}
      {account.standInModel && <span className="slots-tag">{account.standInModel}</span>}
    </div>
  );
}

/** The queue's controls of one account (effort, up, down) and "Regras", which opens under them. */
export function SlotControls({
  slot,
  slots,
  modelOptionsByKind,
  recheck,
}: {
  slot: SlottedAccount<SlottedMachineAccount>;
  slots: AccountSlots;
  modelOptionsByKind?: BrainModelChoiceList;
  /** "Verificar de novo" here too, where no other line of the account offers it. */
  recheck?: boolean;
}) {
  const { t } = useTranslation();
  const account = slot.account;
  const label = slotAccountName(t, account);
  const busy = slots.busy;
  const isExpanded = slots.openId === account.id;
  const myIdx = slots.visibleIds.indexOf(account.id);
  const canReorder = myIdx >= 0;
  const unplaced = account.mine && slot.role === "queue" && slot.queueSlot === null;
  const inlineLevels = canReorder ? standInLevels(account) : [];
  const currentOrigins = originsOf(account);
  const currentCeiling = account.policy?.maxWindowPercent ?? null;
  const efforts = standInEfforts(account.kind);
  const modelOpts = reserveModelOptions(t, account, modelOptionsByKind);

  return (
    <>
      <div className="slots-acts">
        {unplaced && account.status === "active" && !slots.full && (
          <Button
            size="sm"
            disabled={busy}
            onClick={() => void slots.applyPolicy(account.id, { accountRole: "queue" })}
          >
            {t("aiCockpit.joinQueue")}
          </Button>
        )}
        {inlineLevels.length > 0 && (
          <Select
            size="sm"
            aria-label={t("usageViews.standIn.level", { label })}
            value={account.standInEffort ?? "auto"}
            disabled={busy}
            options={[
              { value: "auto", label: standInLevelText(t, null) },
              ...inlineLevels.map((level) => ({
                value: level,
                label: standInLevelText(t, level),
              })),
            ]}
            onValueChange={(value) =>
              void slots.handleEffortChange(account.id, value === "auto" ? null : (value as StandInEffort))
            }
          />
        )}
        {canReorder && (
          <>
            <Button
              size="sm"
              variant="ghost"
              icon="arrowUp"
              aria-label={t("usageViews.standIn.up", { label })}
              disabled={busy || myIdx <= 0}
              onClick={() => void slots.handleMove(account.id, -1)}
            />
            <Button
              size="sm"
              variant="ghost"
              icon="arrowDown"
              aria-label={t("usageViews.standIn.down", { label })}
              disabled={busy || myIdx >= slots.visibleIds.length - 1}
              onClick={() => void slots.handleMove(account.id, 1)}
            />
          </>
        )}
        {recheck && account.mine && stuckAtLimit(account) && (
          <Button size="sm" disabled={busy} onClick={() => void slots.handleRecheck(account)}>
            {t("aiAccounts.page.recheck")}
          </Button>
        )}
        {account.mine && (
          <Button
            size="sm"
            variant={isExpanded ? "primary" : "default"}
            aria-expanded={isExpanded}
            onClick={() => slots.toggle(account.id)}
          >
            {t("aiCockpit.rulesButton")}
          </Button>
        )}
      </div>

      {isExpanded && account.mine && (
        <div className="slots-inspector" data-testid={`slot-inspector-${account.id}`}>
          <div className="slots-inspector__block">
            <Field label={t("aiCockpit.roleLabel")}>
              <Select<MachineAccountRole>
                size="sm"
                value={slot.role}
                disabled={busy}
                onValueChange={(nextRole) => {
                  if (nextRole !== slot.role) {
                    void slots.applyPolicy(account.id, {
                      accountRole: nextRole,
                      policy: account.policy ?? null,
                    });
                  }
                }}
                options={[
                  { value: "queue", label: t("aiCockpit.roleQueue") },
                  { value: "isolated", label: t("aiCockpit.roleIsolated") },
                  { value: "paused", label: t("aiCockpit.rolePaused") },
                ]}
              />
            </Field>
            {slot.role === "queue" &&
              slot.queueSlot !== 1 &&
              account.status === "active" &&
              (!unplaced || !slots.full) && (
                <div>
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => void slots.applyPolicy(account.id, { makePrimary: true })}
                  >
                    {t("aiCockpit.makePrimary")}
                  </Button>
                </div>
              )}
          </div>

          <div className="slots-inspector__block">
            <span className="slots-inspector__label">{t("aiCockpit.ceilingLabel")}</span>
            <div className="slots-inspector__presets">
              {CEILING_PRESETS.map((pct) => {
                const selected = pct === 100 ? currentCeiling === null : currentCeiling === pct;
                return (
                  <Button
                    key={pct}
                    size="sm"
                    variant={selected ? "primary" : "default"}
                    aria-pressed={selected}
                    disabled={busy}
                    onClick={() =>
                      void slots.applyPolicy(account.id, {
                        policy: {
                          ...(account.policy ?? {}),
                          maxWindowPercent: pct === 100 ? null : pct,
                        },
                      })
                    }
                  >
                    {pct}%
                  </Button>
                );
              })}
            </div>
            <p className="slots-inspector__hint">
              {currentCeiling === null || currentCeiling >= 100
                ? t("aiCockpit.ceilingNone")
                : t("aiCockpit.ceilingReserved", {
                    pct: currentCeiling,
                    reserved: ceilingReservedPercent(currentCeiling),
                  })}
            </p>
          </div>

          <div className="slots-inspector__block">
            <span className="slots-inspector__label">{t("aiCockpit.originsLabel")}</span>
            <div className="slots-inspector__checks">
              {ALL_ORIGINS.map((origin) => {
                const checked = currentOrigins.includes(origin);
                const id = `origin-${account.id}-${origin}`;
                return (
                  <label key={origin} htmlFor={id} className="slots-check">
                    <Checkbox
                      id={id}
                      checked={checked}
                      disabled={busy || (checked && currentOrigins.length <= 1)}
                      onCheckedChange={(nextChecked) => {
                        const updated = nextChecked
                          ? [...new Set([...currentOrigins, origin])]
                          : currentOrigins.filter((x) => x !== origin);
                        if (updated.length === 0) return;
                        void slots.applyPolicy(account.id, {
                          policy: {
                            ...(account.policy ?? {}),
                            allowedOrigins: updated.length === ALL_ORIGINS.length ? null : updated,
                          },
                        });
                      }}
                    />
                    <span>{originLabel(t, origin)}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="slots-inspector__block">
            <Field label={t("aiCockpit.standInModelLabel")}>
              <Select
                size="sm"
                value={account.standInModel ?? AUTO_VALUE}
                disabled={busy}
                options={modelOpts}
                onValueChange={(value) =>
                  void slots.applyPolicy(account.id, {
                    standInModel: value === AUTO_VALUE ? null : value,
                  })
                }
              />
            </Field>
            {efforts.length > 0 && (
              <Field label={t("aiCockpit.standInEffortLabel")}>
                <Select
                  size="sm"
                  value={account.standInEffort ?? "auto"}
                  disabled={busy}
                  options={[
                    { value: "auto", label: t("aiCockpit.modelAutoDefault") },
                    ...efforts.map((level) => ({
                      value: level,
                      label: standInLevelText(t, level),
                    })),
                  ]}
                  onValueChange={(value) =>
                    void slots.applyPolicy(account.id, {
                      standInEffort: value === "auto" ? null : (value as StandInEffort),
                    })
                  }
                />
              </Field>
            )}
          </div>
        </div>
      )}
    </>
  );
}
