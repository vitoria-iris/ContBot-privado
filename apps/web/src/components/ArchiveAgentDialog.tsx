import { ApiError, keys, useAgents, usePeople } from "@dougbot/client";
import {
  type AgentArchiveDependencies,
  type ArchiveChoice,
  type ArchiveChoices,
  type ArchiveDependencyItem,
  type ArchiveGroup,
  archivePlanOf,
  missingArchiveDecisions,
  pendingArchiveGroups,
  refusedArchiveGroups,
} from "@dougbot/client/lib/agent-archive";
import { errorText } from "@dougbot/client/lib/errors";
import { agentGrammar } from "@dougbot/client/lib/grammar";
import {
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  Field,
  Locked,
  Select,
  type SelectOption,
  Spinner,
} from "@dougbot/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "@/api/context";
import { useOrg } from "@/components/org-context";

/** How many items a group names before "+N". */
const SHOWN = 5;

/**
 * Archiving an agent (docs/adr/doug-0209-archive-agent-dependencies.md): what would be left without it, in four groups
 * with their counts and links, and who takes each one. Archive stays off until every group is decided, and a list
 * that couldn't be read archives nothing.
 */
export function ArchiveAgentDialog({
  agent,
  onClose,
  onArchived,
}: {
  agent: { id: string; name: string } | null;
  onClose: () => void;
  onArchived: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const api = useApi();
  const qc = useQueryClient();
  const [choices, setChoices] = useState<ArchiveChoices>({});
  const [tried, setTried] = useState(false);
  const g = agentGrammar(agent?.name ?? "");
  const deps = useQuery({
    queryKey: ["agent-archive-dependencies", org.id, agent?.id],
    queryFn: () => api.agents.archiveDependencies(org.id, agent?.id ?? ""),
    enabled: agent !== null,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const archive = useMutation({
    mutationFn: (data: AgentArchiveDependencies) => {
      const plan = archivePlanOf(data, choices);
      if (!plan) throw new Error("undecided");
      return api.agents.archiveWith(org.id, agent?.id ?? "", plan);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.agents(org.id) });
      close();
      onArchived();
    },
    // The list changed meanwhile: read it again, the choices made stay where their group still is.
    onError: (e) => {
      if (e instanceof ApiError && e.code === "agent.dependencies_changed") void deps.refetch();
    },
  });
  const close = () => {
    setChoices({});
    setTried(false);
    archive.reset();
    onClose();
  };
  const data = deps.data;
  const missing = data ? missingArchiveDecisions(data, choices) : [];
  const refused =
    archive.error instanceof ApiError && archive.error.code === "agent.dependencies_required"
      ? refusedArchiveGroups(archive.error.params)
      : [];
  const blocked = tried ? [...new Set([...missing, ...refused])] : refused;
  const submit = () => {
    setTried(true);
    if (!data || missing.length > 0 || archive.isPending) return;
    archive.mutate(data);
  };
  return (
    <Dialog
      open={agent !== null}
      onOpenChange={(open) => !open && close()}
      title={t("agentPage.archive.title", g)}
      description={t("agentPage.archive.text", g)}
      closeLabel={t("common.close")}
      width={520}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Locked when={archive.isPending}>
          <DialogBody>
            {deps.isPending ? (
              <p className="agp-archive__state ac-iconline" role="status">
                <Spinner />
                <span>{t("agentPage.archive.deps.loading", g)}</span>
              </p>
            ) : deps.isError ? (
              <div className="agp-archive__state" role="alert">
                <p>{t("agentPage.archive.deps.failed", g)}</p>
                <p className="agp-archive__muted">{errorText(t, deps.error)}</p>
              </div>
            ) : data && pendingArchiveGroups(data).length === 0 ? (
              <p className="agp-archive__state">{t("agentPage.archive.deps.none", g)}</p>
            ) : data ? (
              <div className="agp-archive">
                <p>{t("agentPage.archive.deps.intro", g)}</p>
                {pendingArchiveGroups(data).map((group) => (
                  <GroupChoice
                    key={group}
                    group={group}
                    agentId={agent?.id ?? ""}
                    data={data}
                    choice={choices[group]}
                    error={blocked.includes(group) ? t("agentPage.archive.deps.choose") : undefined}
                    onChoose={(c) => setChoices((now) => ({ ...now, [group]: c }))}
                  />
                ))}
                {blocked.length > 0 && (
                  <p className="agp-archive__missing" role="alert">
                    {t("agentPage.archive.deps.missing", {
                      groups: blocked.map((b) => t(`agentPage.archive.deps.groups.${b}`)).join(", "),
                    })}
                  </p>
                )}
              </div>
            ) : null}
            {archive.error && refused.length === 0 && (
              <p className="agp-archive__missing" role="alert">
                {errorText(t, archive.error)}
              </p>
            )}
          </DialogBody>
        </Locked>
        <DialogFooter>
          <Button type="button" onClick={close}>
            {t("common.cancel")}
          </Button>
          {deps.isError ? (
            <Button type="button" icon="refresh" loading={deps.isFetching} onClick={() => void deps.refetch()}>
              {t("agentPage.archive.deps.retry")}
            </Button>
          ) : (
            <Button
              type="submit"
              variant="danger"
              icon="archive"
              disabled={!data || archive.isPending}
              loading={archive.isPending}
            >
              {t("agentPage.archive.button")}
            </Button>
          )}
        </DialogFooter>
      </form>
    </Dialog>
  );
}

const NONE = "none";
const CANCEL = "cancel";

/** One group: its count, the items it names (links) and who takes it. */
function GroupChoice({
  group,
  agentId,
  data,
  choice,
  error,
  onChoose,
}: {
  group: ArchiveGroup;
  agentId: string;
  data: AgentArchiveDependencies;
  choice: ArchiveChoice | undefined;
  error: string | undefined;
  onChoose: (choice: ArchiveChoice) => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const agents = useAgents(org.id).data ?? [];
  const people = usePeople(org.id).data ?? [];
  const items: ArchiveDependencyItem[] = data[group];
  const others = agents.filter((a) => a.id !== agentId);
  const options: SelectOption[] = [];
  if (group === "approvals") {
    options.push({ value: CANCEL, label: t("agentPage.archive.deps.cancelApprovals") });
  } else {
    const transfers = group !== "routines" || data.canTransferRoutines;
    if (transfers) {
      for (const a of others)
        options.push({ value: `agent:${a.id}`, label: a.name, group: t("agentPage.archive.deps.agents") });
      if (group === "tasks")
        for (const p of people)
          options.push({ value: `person:${p.userId}`, label: p.name, group: t("agentPage.archive.deps.people") });
    }
    options.push({ value: NONE, label: t(`agentPage.archive.deps.leave.${group}`) });
  }
  const value =
    choice === undefined
      ? undefined
      : choice.kind === "none"
        ? NONE
        : choice.kind === "cancel"
          ? CANCEL
          : `${choice.kind}:${choice.id}`;
  const choose = (v: string) => {
    if (v === NONE) onChoose({ kind: "none" });
    else if (v === CANCEL) onChoose({ kind: "cancel" });
    else {
      const [kind, id] = v.split(":") as ["agent" | "person", string];
      onChoose({ kind, id });
    }
  };
  const named = items.filter((i) => i.id !== null);
  const hidden = items.length - named.length;
  const shown = named.slice(0, SHOWN);
  const more = named.length - shown.length + hidden;
  return (
    <section className="agp-archive__group" aria-label={t(`agentPage.archive.deps.groups.${group}`)}>
      <Field
        label={t(`agentPage.archive.deps.count.${group}`, { count: items.length })}
        id={`agp-archive-${group}`}
        error={error}
      >
        <Select
          id={`agp-archive-${group}`}
          value={value}
          onValueChange={choose}
          options={options}
          placeholder={t(`agentPage.archive.deps.who.${group}`)}
        />
      </Field>
      <ul className="agp-archive__items">
        {shown.map((item) => (
          <li key={item.id}>
            <ItemLink group={group} item={item} data={data} />
          </li>
        ))}
        {more > 0 && <li className="agp-archive__muted">{t("agentPage.archive.deps.more", { count: more })}</li>}
      </ul>
    </section>
  );
}

/** Where an item opens: its routine, task, channel or approval in the app. */
function ItemLink({
  group,
  item,
  data,
}: {
  group: ArchiveGroup;
  item: ArchiveDependencyItem;
  data: AgentArchiveDependencies;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const id = item.id ?? "";
  const title = item.title || t("agentPage.archive.deps.untitled");
  if (group === "routines")
    return (
      <Link className="ac-link" to="/org/$orgId/routines" params={{ orgId: org.id }} search={{ open: id }}>
        {title}
      </Link>
    );
  if (group === "approvals")
    return (
      <Link className="ac-link" to="/org/$orgId/approvals" params={{ orgId: org.id }} search={{ open: id }}>
        {title}
      </Link>
    );
  if (group === "channels") {
    const room = data.channels.find((c) => c.id === id);
    const role = room?.lead && room.browser ? "both" : room?.browser ? "browser" : "lead";
    return (
      <>
        <Link className="ac-link" to="/org/$orgId/c/$channelId" params={{ orgId: org.id, channelId: id }}>
          #{title}
        </Link>{" "}
        <span className="agp-archive__muted">{t(`agentPage.archive.deps.role.${role}`)}</span>
      </>
    );
  }
  const task = data.tasks.find((x) => x.id === id);
  return task?.number != null ? (
    <Link className="ac-link" to="/org/$orgId/issues/$number" params={{ orgId: org.id, number: String(task.number) }}>
      #{task.number} {title}
    </Link>
  ) : (
    <span>{title}</span>
  );
}
