import type { AiCockpit } from "@contobot/client";
import { useApi } from "@contobot/client";
import { accountTitle, breakableEmail } from "@contobot/client/lib/ai-accounts";
import {
  canAssignAccount,
  escalationLadderSteps,
  partitionAccountSlots,
  type SlottedAccount,
} from "@contobot/client/lib/ai-cockpit";
import { namesText } from "@contobot/client/lib/format";
import { planName } from "@contobot/client/lib/plans";
import { Button, Card, CardHeader, PlanMeter, ProviderLogo, Select } from "@contobot/ui";
import { blockingWindow, usageForModel } from "@contobot/ui/plan-state";
import { Fragment, useEffect, useId } from "react";
import { useTranslation } from "react-i18next";
import {
  type BrainModelChoiceList,
  SlotBadge,
  SlotControls,
  SlotTags,
  type SlottedMachineAccount,
  slotAccountName,
  useAccountSlots,
} from "@/components/ai/AccountSlots";
import { useConnectAi, useMayConnectAi } from "@/components/ConnectAi";
import { useOrg } from "@/components/org-context";
import { accountOwner, brandOf, planMeterText } from "@/lib/plan-usage";
import { usePlanHold } from "./plan-hold";
import "./account-slots.css";

/**
 * Surgical account slots card (`docs/adr/doug-0171-surgical-plan-control.md`): renders numbered queue slots
 * (`Conta #1 · Titular`, `Reserva #1..#N`), isolated/paused accounts, inline guardrail inspector, and live escalation
 * ladder. Only on the `/org/$orgId/ai` cockpit: Settings › IA e uso has the same controls on its own accounts' rows
 * (`PlanUsageCards`), where a second list would repeat every account.
 */
export function AccountSlotsCard({
  data,
  modelOptionsByKind,
  computerId = "all",
  onComputerChange,
}: {
  data: Pick<AiCockpit, "accounts" | "computers">;
  modelOptionsByKind?: BrainModelChoiceList;
  computerId?: string;
  onComputerChange: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const headingId = useId();
  const connectAi = useConnectAi();
  const mayConnect = useMayConnectAi();
  const { accounts, computers } = data;
  const api = useApi();
  const { org } = useOrg();
  const visible = computerId === "all" ? accounts : accounts.filter((a) => a.machineId === computerId);
  const slots = useAccountSlots(accounts, visible);
  const hold = usePlanHold();
  useEffect(() => {
    // The cockpit GET only reads stored numbers. The runner throttles probes and sends machine.updated.
    void api.machines.refreshAccountUsage(org.id).catch(() => undefined);
  }, [api, org.id]);

  const computer = computers.find((item) => item.machineId === computerId);
  // The computer filtered on was disconnected: never another one in its place.
  const missing = computerId !== "all" && !computer;
  const partition = partitionAccountSlots(visible);
  const ladder = escalationLadderSteps(partition.queue);
  const firstActiveIdx = ladder.findIndex((s) => s.state === "active");

  const meterText = planMeterText(t, i18n.language);
  const renderSlotRow = (slot: SlottedAccount<SlottedMachineAccount>) => {
    const account = slot.account;
    const label = slotAccountName(t, account);
    const owner = accountOwner(t, account);
    const emailOrOwner = account.email ? breakableEmail(account.email) : owner;
    const unplaced = account.mine && slot.role === "queue" && slot.queueSlot === null;
    const currentCeiling = account.policy?.maxWindowPercent ?? null;
    const blocker =
      account.usage && currentCeiling !== null
        ? blockingWindow(usageForModel(account.usage, account.kind, account.standInModel), currentCeiling)
        : undefined;
    const subParts = [
      brandOf(account),
      emailOrOwner,
      computers.length > 1 ? account.computer : null,
      account.usedBy.length
        ? t("aiCockpit.assignment.usedBy", { names: namesText(t, account.usedBy) })
        : t("aiCockpit.assignment.unassigned"),
    ].filter(Boolean);

    return (
      <li key={account.id} className="slots-item" data-account-id={account.id}>
        <div className="slots-head">
          <ProviderLogo id={account.provider ?? account.kind} size="sm" off={account.status !== "active"} />
          <span className="slots-name">{label}</span>
          {account.plan && <span className="slots-chip">{planName(account.plan)}</span>}
          <SlotBadge slot={slot} />
        </div>

        {subParts.length > 0 && <div className="slots-sub">{subParts.join(" · ")}</div>}
        {account.kind === "antigravity" && <div className="slots-sub">{t("aiCockpit.antigravityQuota")}</div>}
        {account.status !== "active" ? (
          <div className="slots-sub">{t("aiCockpit.signInNeeded")}</div>
        ) : unplaced && slots.full ? (
          <div className="slots-sub">{t("aiCockpit.queueFull")}</div>
        ) : null}

        <SlotTags account={account} />

        {account.usage && (account.usage.windows.length > 0 || account.usage.limited) && (
          <div className="slots-meter">
            <PlanMeter usage={account.usage} text={meterText} compact={account.kind !== "antigravity"} />
            {blocker && (
              <div className="slots-sub">
                {[
                  t("aiCockpit.queueState.ceiling"),
                  meterText.window(blocker),
                  blocker.resetsAt && meterText.resets(blocker.resetsAt),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
            )}
          </div>
        )}

        {connectAi && !hold && canAssignAccount(account) && (
          <div className="slots-acts">
            <Button
              size="sm"
              disabled={slots.busy}
              aria-label={t("aiCockpit.assignment.assignLabel", { label })}
              onClick={() => connectAi.open({ addAccount: { machineId: account.machineId, assign: account } })}
            >
              {t("aiCockpit.assignment.assign")}
            </Button>
          </div>
        )}

        <SlotControls slot={slot} slots={slots} modelOptionsByKind={modelOptionsByKind} recheck />
      </li>
    );
  };

  return (
    <Card padded aria-labelledby={headingId}>
      <CardHeader
        id={headingId}
        title={t("aiCockpit.slotsTitle")}
        action={
          <div className="slots-head-acts">
            {(computers.length > 1 || missing) && (
              <Select
                size="sm"
                aria-label={t("aiCockpit.computerFilter")}
                value={missing ? undefined : computerId}
                placeholder={t("aiCockpit.assignment.chooseComputer")}
                onValueChange={onComputerChange}
                options={[
                  { value: "all", label: t("aiCockpit.allComputers") },
                  ...computers.map((c) => ({ value: c.machineId, label: c.name })),
                ]}
              />
            )}
            {mayConnect && connectAi && (
              <Button
                size="sm"
                icon="plus"
                variant={partition.all.length ? "default" : "primary"}
                disabled={missing}
                onClick={() => connectAi.open({ addAccount: { machineId: computer?.machineId } })}
              >
                {t("aiCockpit.connectAccount")}
              </Button>
            )}
          </div>
        }
      />

      {partition.all.length === 0 ? (
        <p className="slots-empty" role="status">
          {missing
            ? t("aiCockpit.assignment.missingComputer")
            : computer
              ? t("aiCockpit.assignment.emptyHere", { computer: computer.name })
              : t("aiCockpit.ladderEmpty")}
        </p>
      ) : (
        <ul className="slots-list">{partition.all.map(renderSlotRow)}</ul>
      )}

      {ladder.length > 0 && (
        <section className="slots-ladder" aria-label={t("aiCockpit.ladderLabel")}>
          <span className="slots-ladder__label">{t("aiCockpit.ladderLabel")}</span>
          <div className="slots-ladder__track">
            {ladder.map((step, i) => {
              const slotLabel =
                step.queueSlot === 1
                  ? t("aiCockpit.primaryShort")
                  : t("aiCockpit.reserveBadge", { n: step.reserveIndex ?? i });
              const accountLabel = accountTitle({ ...step.account, label: slotAccountName(t, step.account) });
              const isNextActive = i === firstActiveIdx;
              const isBlocked = step.state !== "active";
              return (
                <Fragment key={step.account.id}>
                  {i > 0 && (
                    <span className="slots-ladder__arrow" aria-hidden="true">
                      →
                    </span>
                  )}
                  <span
                    className={`slots-ladder__step${isNextActive ? " slots-ladder__step--active" : isBlocked ? " slots-ladder__step--blocked" : ""}`}
                    data-state={step.state}
                  >
                    {t("aiCockpit.ladderStep", {
                      pos: `#${step.queueSlot}`,
                      slot: slotLabel,
                      label: accountLabel,
                    })}
                    {step.ceilingPercent !== null
                      ? ` · ${t("aiCockpit.ceilingMarker", { pct: step.ceilingPercent })}`
                      : ""}
                    {(isNextActive || isBlocked) && ` · ${t(`aiCockpit.queueState.${step.state}`)}`}
                  </span>
                </Fragment>
              );
            })}
            <span className="slots-ladder__arrow" aria-hidden="true">
              →
            </span>
            <span className="slots-ladder__end">{t("aiCockpit.ladderEndStop")}</span>
          </div>
        </section>
      )}
    </Card>
  );
}
