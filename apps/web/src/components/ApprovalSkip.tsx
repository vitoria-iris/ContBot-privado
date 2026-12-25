import { useApprovalSkip, useSetApprovalSkip } from "@contobot/client";
import { Button, cx, Icon, Popover } from "@contobot/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";

/**
 * "Skip approvals" in your own direct message with an agent (docs/adr/doug-0223-skip-approvals-in-a-conversation.md):
 * the shield beside its model says what goes ahead without asking and what still asks, and the line over the message
 * box stays for as long as it is on, with the way to turn it off.
 */
function useSkip(channelId: string) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const state = useApprovalSkip(org.id, channelId);
  const set = useSetApprovalSkip(org.id, channelId);
  return {
    state: state.data,
    pending: set.isPending,
    change: (on: boolean, done?: () => void) =>
      set.mutate(on, { onSuccess: done, onError: () => toast.show(t("approvalSkip.failed"), "error") }),
  };
}

export function ApprovalSkipShield({ channelId, agentName }: { channelId: string; agentName: string }) {
  const { t } = useTranslation();
  const { state, pending, change } = useSkip(channelId);
  const [open, setOpen] = useState(false);
  if (!state?.available) return null;
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      side="bottom"
      align="end"
      sideOffset={8}
      label={t("approvalSkip.title")}
      className="approval-skip"
      trigger={
        <Button
          size="sm"
          variant="ghost"
          iconOnly
          icon="shield"
          className={cx("channel__icon", state.on && "approval-skip__on")}
          aria-label={t("approvalSkip.title")}
          aria-pressed={state.on}
          title={t("approvalSkip.title")}
        />
      }
    >
      <div className="approval-skip__card">
        <strong>{t("approvalSkip.title")}</strong>
        <p>{t("approvalSkip.lead", { name: agentName })}</p>
        <p>
          <span className="approval-skip__head">{t("approvalSkip.passesTitle")}</span> {t("approvalSkip.passes")}
        </p>
        <p>
          <span className="approval-skip__head">{t("approvalSkip.staysTitle")}</span> {t("approvalSkip.stays")}
        </p>
        <Button
          size="sm"
          variant={state.on ? "secondary" : "primary"}
          disabled={pending}
          loading={pending}
          onClick={() => change(!state.on, () => setOpen(false))}
        >
          {t(state.on ? "approvalSkip.turnOff" : "approvalSkip.turnOn")}
        </Button>
      </div>
    </Popover>
  );
}

export function ApprovalSkipBanner({ channelId }: { channelId: string }) {
  const { t } = useTranslation();
  const { state, pending, change } = useSkip(channelId);
  if (!state?.on) return null;
  return (
    <div className="composer-quote approval-skip__line" role="status">
      <Icon name="shield" size={16} />
      <span className="approval-skip__text">{t("approvalSkip.on")}</span>
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => change(false)}>
        {t("approvalSkip.turnOff")}
      </Button>
    </div>
  );
}
