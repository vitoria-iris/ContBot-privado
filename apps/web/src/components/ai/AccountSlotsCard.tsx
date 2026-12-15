import type { AiCockpit } from "@dougbot/client";
import { breakableEmail } from "@dougbot/client/lib/ai-accounts";
import { escalationLadderSteps, partitionAccountSlots, type SlottedAccount } from "@dougbot/client/lib/ai-cockpit";
import { planName } from "@dougbot/client/lib/plans";
import { Button, Card, CardHeader, PlanMeter, ProviderLogo, Select } from "@dougbot/ui";
import { Fragment, useId, useState } from "react";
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
import { accountOwner, brandOf, planMeterText } from "@/lib/plan-usage";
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
}: {
  data: Pick<AiCockpit, "accounts" | "computers">;
  modelOptionsByKind?: BrainModelChoiceList;
}) {
  const { t, i18n } = useTranslation();
  const headingId = useId();
  const connectAi = useConnectAi();
  const mayConnect = useMayConnectAi();
  const { accounts, computers } = data;
  const slots = useAccountSlots(accounts);

  const [computerId, setComputerId] = useState<string>("all");

  const visible = computerId === "all" ? accounts : accounts.filter((a) => a.machineId === computerId);
  const partition = partitionAccountSlots(visible);
  const ladder = escalationLadderSteps(partition.queue);
  const firstActiveIdx = ladder.findIndex((s) => s.state === "active");

  const renderSlotRow = (slot: SlottedAccount<SlottedMachineAccount>) => {
    const account = slot.account;
    const label = slotAccountName(t, account);
    const owner = accountOwner(t, account);
    const emailOrOwner = account.email ? breakableEmail(account.email) : owner;
    const subParts = [brandOf(account), emailOrOwner, computers.length > 1 ? account.computer : null].filter(Boolean);

    return (
      <li key={account.id} className="slots-item" data-account-id={account.id}>
        <div className="slots-head">
          <ProviderLogo id={account.provider ?? account.kind} size="sm" off={account.status !== "active"} />
          <span className="slots-name">{label}</span>
          {account.plan && <span className="slots-chip">{planName(account.plan)}</span>}
          <SlotBadge slot={slot} />
        </div>

        {subParts.length > 0 && <div className="slots-sub">{subParts.join(" · ")}</div>}

        <SlotTags account={account} />

        {account.usage && (account.usage.windows.length > 0 || account.usage.limited) && (
          <div className="slots-meter">
            <PlanMeter usage={account.usage} text={planMeterText(t, i18n.language)} compact />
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
            {computers.length > 1 && (
              <Select
                size="sm"
                aria-label={t("aiCockpit.computerFilter")}
                value={computerId}
                onValueChange={setComputerId}
                options={[
                  { value: "all", label: t("aiCockpit.allComputers") },
                  ...computers.map((c) => ({ value: c.machineId, label: c.name })),
                ]}
              />
            )}
            {mayConnect && connectAi && (
              <Button size="sm" icon="plus" onClick={() => connectAi.open({})}>
                {t("aiCockpit.connectAccount")}
              </Button>
            )}
          </div>
        }
      />

      {partition.all.length === 0 ? (
        <p className="slots-empty">{t("aiCockpit.ladderEmpty")}</p>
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
                  ? t("aiCockpit.primaryBadge")
                  : t("aiCockpit.reserveBadge", { n: step.reserveIndex ?? i });
              const accountLabel = slotAccountName(t, step.account);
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
                    {step.ceilingPercent !== null ? ` · ${step.ceilingPercent}%` : ""}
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
