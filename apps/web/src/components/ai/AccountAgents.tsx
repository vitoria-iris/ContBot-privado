import type { AccountReleaseResult } from "@contobot/client";
import { keys, useAiAccounts, useAiStatus, useApi, useMachines } from "@contobot/client";
import { type AccountAgentLock, accountAgentRows, accountTitle, groupPlans } from "@contobot/client/lib/ai-accounts";
import { agentAi, aiStateOf } from "@contobot/client/lib/no-ai";
import { Button, Checkbox, Dialog, DialogBody, DialogFooter, DialogSearchList, SettingNote } from "@contobot/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { LoadingLine } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { useToast } from "@/lib/toast";

/**
 * An account's "Agentes" (docs/adr/doug-0175-ai-accounts-without-api-keys.md, decision 3): one sign-in, then the agents
 * that think with it, checked. Checking one gives it the account (the agent's own brain setting); unchecking one takes
 * it off, to its computer's own sign-in or the API, which a second step says before anything changes. `fresh`: opened
 * right after the account signed in, so its title says so.
 */
export function AccountAgentsDialog({
  machineId,
  accountId,
  fresh = false,
  onClose,
}: {
  machineId: string;
  accountId: string;
  fresh?: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const ai = useAiAccounts(org.id);
  const machines = useMachines(org.id);
  const status = useAiStatus(org.id);
  const dir = useDirectory(org.id);
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState<Set<string> | null>(null);
  // Unchecking asks first: where each agent would go (the server's preview).
  const [preview, setPreview] = useState<AccountReleaseResult[] | null>(null);
  const [busy, setBusy] = useState(false);

  const account = groupPlans(ai.data?.accounts ?? []).find((g) =>
    g.logins.some((l) => l.id === accountId && l.machineId === machineId),
  );
  const login = account?.logins.find((l) => l.shared === true) ?? account?.logins[0];
  const machine = machines.data?.find((m) => m.id === machineId);
  const rows = account
    ? accountAgentRows({
        account: account.logins,
        agents: dir.agents,
        machine,
        viewerId: me.user.id,
        onKey: (id) => agentAi(dir.agentById.get(id), aiStateOf(status.data, id)) === "key",
      })
    : [];
  const before = new Set(rows.filter((r) => r.checked).map((r) => r.agent.id));
  const picked = draft ?? before;
  const added = rows.filter((r) => !before.has(r.agent.id) && picked.has(r.agent.id)).map((r) => r.agent);
  const removed = rows.filter((r) => before.has(r.agent.id) && !picked.has(r.agent.id)).map((r) => r.agent);
  const shown = rows.filter((r) => r.agent.name.toLowerCase().includes(q.trim().toLowerCase()));
  const loading = ai.isPending || machines.isPending;

  const toggle = (id: string, on: boolean) => {
    const next = new Set(picked);
    if (on) next.add(id);
    else next.delete(id);
    setDraft(next);
    setPreview(null);
  };
  const lockText = (lock: AccountAgentLock) =>
    lock === "not_yours"
      ? t("aiAccounts.agentList.locked_not_yours")
      : lock === "restricted"
        ? t("aiAccounts.agentList.locked_restricted")
        : t("aiAccounts.agentList.locked_on_key");

  const refresh = () => {
    for (const key of [keys.aiAccounts(org.id), keys.agents(org.id), keys.aiStatus(org.id), keys.planUsage(org.id)])
      void qc.invalidateQueries({ queryKey: key });
  };

  const save = async () => {
    if (!login) return;
    setBusy(true);
    try {
      if (removed.length > 0 && !preview) {
        const { results } = await api.machines.releaseAccountAgents(org.id, accountId, {
          agentIds: removed.map((a) => a.id),
          preview: true,
        });
        setPreview(results);
        return;
      }
      let failed = 0;
      for (const agent of added) {
        try {
          await api.agents.setBrain(org.id, agent.id, { brain: login.kind, account: login.id });
        } catch {
          failed += 1;
        }
      }
      if (removed.length > 0) {
        const { results } = await api.machines.releaseAccountAgents(org.id, accountId, {
          agentIds: removed.map((a) => a.id),
        });
        failed += results.filter((r) => r.status === "skipped").length;
      }
      refresh();
      if (failed > 0) toast.show(t("aiAccounts.agentList.someFailed", { count: failed }), "error");
      else toast.show(t("aiAccounts.agentList.saved", { label: accountTitle(login) }));
      onClose();
    } catch {
      toast.show(t("agentPage.work.failed"), "error");
    } finally {
      setBusy(false);
    }
  };

  const toOwn = preview?.filter((r) => r.status === "moved" && r.to?.kind === "own").length ?? 0;
  const toApi = preview?.filter((r) => r.status === "moved" && r.to?.kind === "api").length ?? 0;
  const title = login
    ? t(fresh ? "aiAccounts.agentList.titleFresh" : "aiAccounts.agentList.title", { label: accountTitle(login) })
    : t("aiAccounts.agentList.titlePlain");

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={title} closeLabel={t("common.close")} width={520}>
      <DialogBody>
        {loading ? (
          <LoadingLine />
        ) : rows.length === 0 ? (
          <SettingNote icon="info">{t("aiAccounts.agentList.none", { computer: login?.computer ?? "" })}</SettingNote>
        ) : (
          <DialogSearchList
            query={q}
            onQueryChange={setQ}
            search={rows.length > 8}
            searchLabel={t("aiAccounts.agentList.search")}
            searchPlaceholder={t("aiAccounts.agentList.search")}
            listLabel={t("aiAccounts.agentList.titlePlain")}
            isEmpty={shown.length === 0}
            emptyText={t("aiAccounts.agentList.noMatch", { q })}
          >
            {shown.map((r) => {
              const id = `account-agent-${r.agent.id}`;
              return (
                <label key={r.agent.id} htmlFor={id} className="scope-row" data-off={r.locked ? true : undefined}>
                  <Checkbox
                    id={id}
                    checked={picked.has(r.agent.id)}
                    disabled={r.locked !== undefined || busy}
                    onCheckedChange={(on) => toggle(r.agent.id, on)}
                  />
                  <AgentAvatar agentId={r.agent.id} name={r.agent.name} size="sm" />
                  <span className="scope-row__text">
                    <span>{r.agent.name}</span>
                    {r.locked && <span className="small muted">{lockText(r.locked)}</span>}
                  </span>
                </label>
              );
            })}
          </DialogSearchList>
        )}
        {preview && (toOwn > 0 || toApi > 0) && (
          <SettingNote icon="info">
            {[
              toOwn > 0 ? t("aiAccounts.agentList.toOwn", { count: toOwn }) : null,
              toApi > 0 ? t("aiAccounts.agentList.toApi", { count: toApi }) : null,
            ]
              .filter(Boolean)
              .join(" ")}
          </SettingNote>
        )}
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button
          variant="primary"
          disabled={busy || loading || (added.length === 0 && removed.length === 0)}
          onClick={() => void save()}
        >
          {preview ? t("aiAccounts.agentList.confirm") : t("common.save")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
