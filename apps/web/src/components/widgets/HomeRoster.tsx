import { useChannels, useDms, usePortalOverview, useWorkspaceFolders } from "@contobot/client";
import { canTalk, hiddenAgentIds } from "@contobot/client/lib/audience";
import { channelTitle } from "@contobot/client/lib/channel-name";
import { GROUP_MARK } from "@contobot/client/lib/group-faces";
import { previewBody } from "@contobot/client/lib/message-body";
import { clientRoomOf } from "@contobot/client/lib/portal";
import { isRightHand } from "@contobot/client/lib/right-hand";
import { shownName } from "@contobot/client/lib/shown-name";
import { badgeCount, looksUnread } from "@contobot/client/lib/unread";
import { Avatar, Icon } from "@contobot/ui";
import { Link } from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { AgentDoingLine } from "@/components/AgentDoingLine";
import { useNavDrawer } from "@/components/NavDrawer";
import { useOrg } from "@/components/org-context";
import { ChannelPhoto } from "@/components/ProfilePhotoView";
import { ClientFaces } from "@/components/sidebar-helpers";
import { usePortalOn, useTeamFirst } from "@/components/sidebar-setup-hooks";
import { useDirectory } from "@/hooks/useDirectory";
import { useAgentPresence } from "@/hooks/usePresence";
import { useSidebarPins } from "@/hooks/useSidebarPins";
import { useSidebarSections } from "@/hooks/useSidebarSections";

const LazyQgTree = lazy(() => import("@/components/lab/QgTree").then((m) => ({ default: m.QgTree })));

/** A conversation's key in the workspace's folders. */
const agentKey = (id: string) => `a:${id}`;
const channelKey = (id: string) => `c:${id}`;

/** How many clients the home lists. The groups are all there: their section closes, and a phone has no sidebar. */
const CLIENTS = 6;

/**
 * Conversas at a narrow width (docs/adr/doug-0055-redesign-vidro.md, phone.html's list): under the widgets, Fixado (the
 * Doug), the workspace's folders as the sidebar draws them (docs/adr/doug-0172-workspace-folders.md), only to open and
 * close, and Clientes (the groups with something said, latest first), each with who spoke last and what they said. What
 * is in a folder is there alone. On a wide window the sidebar holds them, so this shows nothing there.
 */
export function HomeRoster({
  listLooseAgents = false,
  clean = false,
  sort = "latest",
  filter = "",
}: {
  listLooseAgents?: boolean;
  clean?: boolean;
  sort?: "latest" | "name";
  filter?: string;
} = {}) {
  const { t, i18n } = useTranslation();
  const { org, me } = useOrg();
  const drawer = useNavDrawer();
  const dir = useDirectory(org.id);
  const channels = useChannels(org.id).data ?? [];
  const doug = dir.agents.find((a) => isRightHand(a));
  // Lime only while it works (the mock's "··· Montando o relatório semanal"); otherwise its role, muted.
  const working = useAgentPresence(doug?.id)?.work?.state === "working";
  // Clientes holds the clients' rooms (a group matched to one of this workspace's portal clients, `clientRoomOf`); the
  // other groups (#general, a team's HQs) are Grupos, as the sidebar's.
  const portalOn = usePortalOn();
  const overview = usePortalOverview(org.id, portalOn && Boolean(drawer?.compact || listLooseAgents));
  const portalClients = overview.data?.clients;
  // The team, one row with its faces (the sidebar's Time on a phone): before the groups where there is no client yet (a
  // new workspace sees the team it just made on its first screen), after the clients' rooms otherwise.
  const teamFirst = useTeamFirst(org.id, false);
  const tree = useWorkspaceFolders(org.id).data;
  const dms = useDms(org.id).data ?? [];
  const parts = useSidebarSections(me.user.id, org.id);
  const pins = useSidebarPins();
  if (!drawer?.compact && !listLooseAgents) return null;
  const hasFolders = (tree?.folders.length ?? 0) > 0;
  const filed = new Set(
    hasFolders ? tree?.items.map((i) => (i.kind === "agent" ? agentKey(i.itemId) : channelKey(i.itemId))) : [],
  );
  const dmOf = new Map(dms.map((d) => [d.with.id, d]));
  const team = dir.agents.filter((a) => !isRightHand(a));
  const favoriteAgentIds = new Set(clean ? pins.order.filter((k) => k.startsWith("a:")).map((k) => k.slice(2)) : []);
  const q = filter.trim().toLocaleLowerCase();
  const looseAgents = listLooseAgents
    ? team
        .filter(
          (a) =>
            canTalk(a) &&
            !hiddenAgentIds(org, dir.agents).has(a.id) &&
            !filed.has(agentKey(a.id)) &&
            !favoriteAgentIds.has(a.id) &&
            (!q || shownName(a.name).toLocaleLowerCase().includes(q)),
        )
        .sort((a, b) =>
          sort === "name"
            ? shownName(a.name).localeCompare(shownName(b.name))
            : (dmOf.get(b.id)?.lastMessage?.createdAt ?? "").localeCompare(
                dmOf.get(a.id)?.lastMessage?.createdAt ?? "",
              ),
        )
    : [];
  const unfiledChannels = channels.filter((c) => c.isMember && !filed.has(channelKey(c.id)));
  const talked = unfiledChannels
    .filter((c) => c.lastMessage)
    .sort((a, b) => (b.lastMessage?.createdAt ?? "").localeCompare(a.lastMessage?.createdAt ?? ""));
  const quiet = unfiledChannels.filter((c) => !c.lastMessage);
  const recent = listLooseAgents ? [...talked, ...quiet] : talked.length > 0 ? talked : unfiledChannels;
  const isClientRoom = (c: (typeof recent)[number]) => Boolean(portalClients && clientRoomOf(c, portalClients));
  // While the clients load, one list under a quiet bar (the sidebar's `pending`): the title never flips. A read that
  // failed is known too (no clients until a later read brings them): the bar never stays.
  const clientsKnown = !portalOn || portalClients !== undefined || overview.isError;
  const clients = clientsKnown ? recent.filter(isClientRoom).slice(0, CLIENTS) : recent.slice(0, CLIENTS);
  const groups = clientsKnown ? recent.filter((c) => !isClientRoom(c)) : [];
  const groupsOpen = parts.isOpen("channels");
  const groupsUnread = groups.some(looksUnread);
  const time = (iso: string) =>
    new Intl.DateTimeFormat(i18n.language, { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
  const hidden = hiddenAgentIds(org, dir.agents);
  // Only what is in a folder: the rest is in the sections under it.
  const folderRows = !hasFolders
    ? []
    : [
        ...team
          .filter((a) => canTalk(a) && !hidden.has(a.id) && filed.has(agentKey(a.id)))
          .map((a) => ({
            key: agentKey(a.id),
            kind: "agent" as const,
            name: shownName(a.name),
            unread: dmOf.get(a.id)?.unread ?? 0,
            calls: true,
            channelId: dmOf.get(a.id)?.channelId ?? null,
            agent: a,
          })),
        ...channels
          .filter((c) => c.isMember && filed.has(channelKey(c.id)))
          .map((c) => ({
            key: channelKey(c.id),
            kind: "group" as const,
            name: channelTitle(c),
            unread: looksUnread(c) ? (c.unreadCount ?? 0) : 0,
            calls: (c.mentionCount ?? 0) > 0,
            channelId: c.id,
            channel: c,
          })),
      ];
  const favoriteAgents = clean
    ? [
        ...(doug && canTalk(doug) ? [doug] : []),
        ...pins.order
          .filter((k) => k.startsWith("a:") && k !== `a:${doug?.id}`)
          .map((k) => dir.agents.find((a) => a.id === k.slice(2)))
          .filter((a): a is NonNullable<typeof a> => Boolean(a && canTalk(a))),
      ]
    : [];
  const favoriteChannels = clean
    ? pins.order
        .filter((k) => k.startsWith("c:"))
        .map((k) => channels.find((c) => c.id === k.slice(2)))
        .filter((c): c is NonNullable<typeof c> => Boolean(c?.isMember))
    : [];
  return (
    <div className={clean ? "vd-roster vd-roster--clean" : "vd-roster"}>
      {clean && (favoriteAgents.length > 0 || favoriteChannels.length > 0) && (
        <section aria-label={t("places.clean.favorites")} className="vd-favs">
          <h2 className="vd-roster__title">{t("places.clean.favorites")}</h2>
          <div className="vd-favs__row">
            {favoriteAgents.map((a) => {
              const unread = dmOf.get(a.id)?.unread ?? 0;
              return (
                <Link
                  key={a.id}
                  to="/org/$orgId/dm/agent/$agentId"
                  params={{ orgId: org.id, agentId: a.id }}
                  className="vd-favs__item"
                >
                  <AgentAvatar agentId={a.id} name={shownName(a.name)} size="lg" />
                  <span>{shownName(a.name)}</span>
                  {unread > 0 ? <span className="vd-roster__count">{badgeCount(unread)}</span> : null}
                </Link>
              );
            })}
            {favoriteChannels.map((c) => (
              <Link
                key={c.id}
                to="/org/$orgId/c/$channelId"
                params={{ orgId: org.id, channelId: c.id }}
                className="vd-favs__item"
              >
                {c.icon ? (
                  <ChannelPhoto icon={c.icon} size={56} />
                ) : (
                  <Avatar name={channelTitle(c)} initials={GROUP_MARK} size="lg" />
                )}
                <span>{channelTitle(c)}</span>
                {looksUnread(c) ? <span className="vd-roster__count">{badgeCount(c.unreadCount ?? 0)}</span> : null}
              </Link>
            ))}
          </div>
        </section>
      )}
      {doug && !clean && (
        <section aria-label={t("places.fixed")}>
          <h2 className="vd-roster__title">{t("places.fixed")}</h2>
          <Link
            to="/org/$orgId/dm/agent/$agentId"
            params={{ orgId: org.id, agentId: doug.id }}
            className="vd-roster__row vd-roster__row--doug"
          >
            <AgentAvatar agentId={doug.id} name={shownName(doug.name)} size="md" />
            <span className="vd-roster__text">
              <b>{shownName(doug.name)}</b>
              {working ? (
                <AgentDoingLine agentId={doug.id} className="vd-roster__doing" askStep />
              ) : (
                <small>{doug.role}</small>
              )}
            </span>
          </Link>
        </section>
      )}
      {hasFolders && (
        <section aria-label={t("lab.qg.tree")}>
          <h2 className="vd-roster__title">{t("lab.qg.tree")}</h2>
          <Suspense fallback={null}>
            <LazyQgTree
              rows={folderRows}
              isOpen={parts.isOpen}
              toggle={parts.toggle}
              entries={() => []}
              onPrefetch={() => {}}
              readOnly
              foldersOpenByDefault={!clean}
            />
          </Suspense>
        </section>
      )}
      {looseAgents.length > 0 && (
        <section aria-label={t("shell.agents")}>
          <h2 className="vd-roster__title">{t("shell.agents")}</h2>
          {looseAgents.map((a) => {
            const dm = dmOf.get(a.id);
            const unread = dm?.unread ?? 0;
            return (
              <Link
                key={a.id}
                to="/org/$orgId/dm/agent/$agentId"
                params={{ orgId: org.id, agentId: a.id }}
                className="vd-roster__row"
              >
                <AgentAvatar agentId={a.id} name={shownName(a.name)} size="md" />
                <span className="vd-roster__text">
                  <b>{shownName(a.name)}</b>
                  {a.role ? <small>{a.role}</small> : null}
                </span>
                {unread > 0 ? (
                  <span className="vd-roster__end">
                    <span className="vd-roster__count">{badgeCount(unread)}</span>
                  </span>
                ) : null}
              </Link>
            );
          })}
        </section>
      )}
      {teamFirst && !listLooseAgents && <TeamRow agents={team} />}
      {[
        { key: "clients", title: clientsKnown ? t("places.clients") : null, list: clients },
        { key: "groups", title: t("shell.channels"), list: groups },
      ].map(
        ({ key, title, list }) =>
          list.length > 0 && (
            <section key={key} aria-label={title ?? t("common.loadingList")}>
              {key === "groups" ? (
                <h2 className="vd-roster__title">
                  <button
                    type="button"
                    className="vd-roster__toggle"
                    aria-expanded={groupsOpen}
                    onClick={() => parts.toggle("channels")}
                  >
                    <span>{title}</span>
                    {!groupsOpen && groupsUnread && (
                      <span className="qg__dot" role="img" aria-label={t("lab.qg.unread")} />
                    )}
                    <span className="vd-roster__total">{list.length}</span>
                    <Icon name="chevronDown" size={16} className="vd-roster__chevron" />
                  </button>
                </h2>
              ) : title ? (
                <h2 className="vd-roster__title">{title}</h2>
              ) : (
                <span className="vd-roster__title sidebar__label--wait" aria-hidden="true" />
              )}
              {(key === "groups" && !groupsOpen ? [] : list).map((c) => {
                const last = c.lastMessage;
                const body = last ? previewBody(t, last.preview, last.meta ?? null, last.mediaKind) : (c.topic ?? "");
                const unread = looksUnread(c) ? (c.unreadCount ?? 0) : 0;
                const title = channelTitle(c);
                return (
                  <Link
                    key={c.id}
                    to="/org/$orgId/c/$channelId"
                    params={{ orgId: org.id, channelId: c.id }}
                    className="vd-roster__row"
                  >
                    {/* Who spoke last stands for a client's room only: any other group is its photo or a round "#",
                        never a person's face nor its name's first letter (`groupFaces`). */}
                    {last && key === "clients" && clientsKnown ? (
                      <ClientFaces last={last} rightHandId={doug?.id ?? null} />
                    ) : c.icon ? (
                      <ChannelPhoto icon={c.icon} size={36} />
                    ) : (
                      <Avatar name={title} initials={GROUP_MARK} size="md" />
                    )}
                    <span className="vd-roster__text">
                      <b>{title}</b>
                      {body && (
                        <small>
                          {last?.authorType === "person" && last.authorId === me.user.id
                            ? `${t("shell.you")}: ${body}`
                            : last?.authorName
                              ? `${shownName(last.authorName)}: ${body}`
                              : body}
                        </small>
                      )}
                    </span>
                    <span className="vd-roster__end">
                      {last && <small>{time(last.createdAt)}</small>}
                      {unread > 0 && <span className="vd-roster__count">{badgeCount(unread)}</span>}
                    </span>
                  </Link>
                );
              })}
            </section>
          ),
      )}
      {!teamFirst && !listLooseAgents && <TeamRow agents={team} />}
    </div>
  );
}

/** How many faces the team's row shows before its count says the rest. */
const TEAM_FACES = 4;

/** "Seu time": the agents' first faces and how many they are; Equipe opens on a press. */
function TeamRow({ agents }: { agents: { id: string; name: string }[] }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  if (agents.length === 0) return null;
  return (
    <section aria-label={t("places.yourTeam")}>
      <h2 className="vd-roster__title">{t("places.yourTeam")}</h2>
      <Link to="/org/$orgId/team" params={{ orgId: org.id }} className="vd-roster__row vd-roster__row--team">
        <span className="vd-roster__faces" aria-hidden="true">
          {agents.slice(0, TEAM_FACES).map((a) => (
            <AgentAvatar key={a.id} agentId={a.id} name={shownName(a.name)} size="sm" />
          ))}
        </span>
        <span className="vd-roster__text">
          <b>
            {agents
              .slice(0, 3)
              .map((a) => shownName(a.name))
              .join(", ")}
          </b>
          <small>{t("sidebarAgents.count", { count: agents.length })}</small>
        </span>
      </Link>
    </section>
  );
}
