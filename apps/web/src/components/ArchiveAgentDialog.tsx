import { useAgents, usePeople } from "@contobot/client";
import {
  type AgentArchiveDependencies,
  ARCHIVE_GROUPS,
  type ArchiveChoice,
  type ArchiveGroup,
  type ArchiveItem,
  archiveChannelRole,
  archiveChoiceValue,
  archiveItemLabel,
  archiveOptions,
  pendingArchiveGroups,
} from "@contobot/client/lib/agent-archive";
import { errorText } from "@contobot/client/lib/errors";
import { agentGrammar } from "@contobot/client/lib/grammar";
import { useAgentArchive } from "@contobot/client/lib/use-agent-archive";
import { Avatar, Button, Dialog, DialogBody, DialogFooter, Field, Locked, Select, Spinner } from "@contobot/ui";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { useOrg } from "@/components/org-context";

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
  const g = agentGrammar(agent?.name ?? "");
  const { deps, data, choices, choose, blocked, error, submit, disabled, pending, reset } = useAgentArchive(
    org.id,
    agent?.id ?? null,
    () => {
      onClose();
      onArchived();
    },
  );
  const missing = blocked.length
    ? t("agentPage.archive.deps.missing", {
        groups: blocked.map((b) => t(`agentPage.archive.deps.groups.${b}`)).join(", "),
      })
    : null;
  const problem = data && [error && errorText(t, error), missing].filter(Boolean).join(" ");
  const close = () => {
    if (pending) return;
    reset();
    onClose();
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
        <Locked when={pending}>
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
            ) : data ? (
              <div className="agp-archive">
                <p>
                  {pendingArchiveGroups(data).length
                    ? t("agentPage.archive.deps.intro", g)
                    : t("agentPage.archive.deps.none", g)}
                </p>
                {ARCHIVE_GROUPS.map((group) => (
                  <GroupChoice
                    key={group}
                    group={group}
                    agentId={agent?.id ?? ""}
                    data={data}
                    choice={choices[group]}
                    error={
                      blocked.includes(group)
                        ? group === "approvals"
                          ? t("agentPage.archive.deps.missing", {
                              groups: t("agentPage.archive.deps.groups.approvals"),
                            })
                          : t("agentPage.archive.deps.choose")
                        : undefined
                    }
                    onChoose={(c) => choose(group, c)}
                  />
                ))}
              </div>
            ) : null}
          </DialogBody>
        </Locked>
        <DialogFooter
          note={
            problem ? (
              <span className="agp-archive__missing" role="alert">
                {problem}
              </span>
            ) : undefined
          }
        >
          <Button type="button" onClick={close} disabled={pending}>
            {t("common.cancel")}
          </Button>
          {deps.isError ? (
            <Button type="button" icon="refresh" loading={deps.isFetching} onClick={() => void deps.refetch()}>
              {t("agentPage.archive.deps.retry")}
            </Button>
          ) : (
            <Button type="submit" variant="danger" icon="archive" disabled={disabled} loading={pending}>
              {t("agentPage.archive.button")}
            </Button>
          )}
        </DialogFooter>
      </form>
    </Dialog>
  );
}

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
  const items: ArchiveItem[] = data[group];
  const label = t(`agentPage.archive.deps.count.${group}`, { count: items.length });
  if (!items.length) return <p className="agp-archive__muted">{label}</p>;
  const options = archiveOptions(t, data, group, agentId, agents, people).map((option) => ({
    ...option,
    leading:
      option.choice.kind === "agent" ? (
        <AgentAvatar agentId={option.choice.id} size="sm" name={option.label} />
      ) : option.choice.kind === "person" ? (
        <Avatar kind="person" name={option.label} size="sm" imageUrl={option.image ?? null} />
      ) : null,
  }));
  const named = items.filter((i) => i.id !== null);
  const hidden = items.length - named.length;
  return (
    <section className="agp-archive__group" aria-label={t(`agentPage.archive.deps.groups.${group}`)}>
      <Field label={label} id={`agp-archive-${group}`} error={error}>
        <Select
          id={`agp-archive-${group}`}
          value={choice ? archiveChoiceValue(choice) : ""}
          onValueChange={(v) => {
            const option = options.find((o) => o.value === v);
            if (option) onChoose(option.choice);
          }}
          options={options}
          placeholder={t(`agentPage.archive.deps.who.${group}`)}
        />
      </Field>
      <ul className="agp-archive__items">
        {named.map((item) => (
          <li key={item.id}>
            <ItemLink item={item} />
          </li>
        ))}
        {hidden > 0 && <li className="agp-archive__muted">{t("agentPage.archive.deps.more", { count: hidden })}</li>}
      </ul>
    </section>
  );
}

/** Inspecting an item in a new tab keeps the decisions in the open dialog. */
function ItemLink({ item }: { item: ArchiveItem }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const id = item.id;
  if (!id) return null;
  const title = archiveItemLabel(t, item);
  const link = { className: "ac-link", target: "_blank", rel: "noopener noreferrer" };
  if ("scheduled" in item)
    return (
      <Link {...link} to="/org/$orgId/approvals" params={{ orgId: org.id }} search={{ open: id }}>
        {title}
      </Link>
    );
  if ("lead" in item)
    return (
      <>
        <Link {...link} to="/org/$orgId/c/$channelId" params={{ orgId: org.id, channelId: id }}>
          {title}
        </Link>{" "}
        <span className="agp-archive__muted">{archiveChannelRole(t, item)}</span>
      </>
    );
  if ("number" in item)
    return (
      <Link {...link} to="/org/$orgId/issues/$number" params={{ orgId: org.id, number: String(item.number) }}>
        {title}
      </Link>
    );
  return (
    <Link {...link} to="/org/$orgId/routines" params={{ orgId: org.id }} search={{ open: id }}>
      {title}
    </Link>
  );
}
