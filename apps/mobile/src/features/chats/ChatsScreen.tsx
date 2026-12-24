import {
  type AgentGroup,
  keys,
  useAgentGroups,
  useArchivedChannels,
  useChannelCategories,
  useChannels,
  useCreateWorkspaceFolder,
  useMarkChannelRead,
  useMe,
  useMuteChannel,
  usePortalOverview,
  useServerUpdate,
  useWorkspaceFolders,
} from "@contobot/client";
import { canTalk } from "@contobot/client/lib/audience";
import { FOLDER_LIMIT, sectorFolders, sectorOfTab, sectorTab } from "@contobot/client/lib/lab-list";
import { waitingComputerByAgent } from "@contobot/client/lib/machine-outages";
import { can } from "@contobot/client/lib/permissions";
import { groupsAreClients } from "@contobot/client/lib/portal";
import { rightHandOf } from "@contobot/client/lib/right-hand";
import { labShape } from "@contobot/client/lib/simple-mode";
import { WORKING_POLL_MS } from "@contobot/client/lib/working";
import { isPersonal, modeKey } from "@contobot/client/lib/workspace-mode";
import { useQueryClient } from "@tanstack/react-query";
import { useIsFocused } from "expo-router";
import {
  type ComponentProps,
  type ReactNode,
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "react-i18next";
import { RefreshControl, Text as RNText, StyleSheet, View } from "react-native";
import { LivePause } from "@/agent/live";
import { DB_FONTES } from "@/brand/tokens";
import { readValueSync, STORED, writeValueSync } from "@/lib/storage";
import { useOrg } from "@/providers/org";
import {
  Button,
  FILTER_MARK,
  Filters,
  GroupedRow,
  PULL_TINT,
  PullOrbit,
  RoleMark,
  SCREEN_X,
  SkeletonList,
  SwipeRow,
  Text,
  useTheme,
} from "@/ui";
import { glassInk } from "@/ui/glass-look";
import { router } from "@/ui/navigation";
import { useSettledFocus } from "@/ui/settled-focus";
import { useCreateAgent } from "../agents/elsewhere";
import { HouseTextsNotice } from "../agents/HouseTexts";
import { AiLimitNotices } from "../ai/AiLimitNotices";
import { useCategoryMenus } from "../categories/menus";
import { warmConversation } from "../chat/warm";
import { SetupNotice } from "../computer/SetupWait";
import { AddWidgetSheet } from "../home/AddWidgetSheet";
import { HomeWidgets } from "../home/HomeWidgets";
import { SectionLabel } from "../home/SectionLabel";
import { useHomeWidgets } from "../home/useHomeWidgets";
import { useAvailableWidgets } from "../home/WidgetBodies";
import { widgetsShown } from "../home/widgets";
import { chatHref } from "../links/logic";
import { useOpenStart } from "../me/useStart";
import { mayCreate } from "../new/logic";
import { useOpenDm } from "../new/useOpenDm";
import { OutageNotices } from "../outages/OutageNotice";
import { useMachineOutages } from "../outages/queries";
import { usePortalOn } from "../portal/hooks";
import type { SearchFilter } from "../search/logic";
import { SearchResults } from "../search/SearchResults";
import { AgentFace } from "../shared/Face";
import { useColors, useDirectory, useOrgId, usePullRefresh } from "../shared/hooks";
import { firstName, greetingKey } from "../shared/logic";
import { showActionSheet } from "../shared/PickerSheet";
import { PromptForm } from "../shared/PromptForm";
import { useConversations, useHiddenAgents, useWorkingNow } from "../shared/queries";
import { SectionErrorBoundary } from "../shared/SectionErrorBoundary";
import { SheetHostProvider, useSheet } from "../shared/SheetHost";
import { useTabHeader } from "../shared/tabHeader";
import { TabScreen } from "../shell/TabScreen";
import { useWhatsAppShown } from "../whatsapp/logic";
import { CHATS_SEARCH_ROOM, ChatsSearchBar } from "./ChatsSearchBar";
import { ConversationRowView, UnreadPill } from "./ConversationRowView";
import {
  type ChatSort,
  favoriteRows,
  filedKeysOf,
  folderIsOpen,
  looseAgentRows,
  looseChannelRows,
  loosePeopleRows,
  mentionQuery,
  moreActionIds,
  sortConversations,
  toggleFolderOpen,
  unreadChannelIds,
} from "./clean-list";
import { DeletingNotice } from "./DeletingNotice";
import { FavoritesStrip } from "./FavoritesStrip";
import { FirstAgentEmpty } from "./Greeting";
import { CollapsibleSection, SeeAllRow, useCollapsedSections, useHomeCollapsed } from "./HomeSection";
import { HomeServerError, HomeServerNotice } from "./HomeServerError";
import { type LabRow, labHome, labKeyOf, splitUnreadLab, unreadSectionWords, withoutPinnedLab } from "./lab-list";
import { categoryHref, useLabMenus } from "./lab-menus";
import {
  agentStarters,
  type ConversationRow,
  type HomeBlock,
  homeLayout,
  type ListKind,
  teamLast,
  withoutPinnedAgent,
  withoutQuietGeneral,
  withRightHand,
} from "./logic";
import { PinnedContoCard } from "./PinnedContoCard";
import { PlacesDrawer } from "./PlacesDrawer";
import { shouldShowPinnedConto } from "./pinned-conto";
import { usePins } from "./pins";
import {
  labParts,
  openSectorOf,
  partOpen,
  partSummary,
  partsOpenByDefault,
  REST_PART,
  sectorPart,
  sectorsShown,
  setAllParts,
  togglePart,
} from "./sectors";
import { TodayStrip } from "./TodayStrip";
import { UpdateHero, UpdateHeroChangelog } from "./UpdateHero";
import { dismissUpdateHero, resolveUpdateHero } from "./update-hero";
import { useAgentRowStates } from "./useHomeNow";
import { useHidesQuietGeneral, useLabSource } from "./useLabSource";
import { useWaitingItems } from "./useWaitingItems";
import { type FolderBranch, groupSections, workspaceTree } from "./workspace-tree";

/** A section's "Ver todos", pushed: a kind, or one channel category (ADR 0080). */
export const openKindList = (kind: ListKind | `category-${string}`) => router.push(`/conversations/${kind}`);

/**
 * Início, the home (docs/adr/doug-0014-latest-first.md): no large title and no greeting, the bar holds ContoBot's
 * signature alone. First the tools (WhatsApp, Mídia, Buscar, Tarefas, and "Mais" with "Novo agente" and the rest),
 * small cards of what the team asks about all day, the agents waiting on your reply, then Agentes, Canais and Pessoas,
 * each collapsible (remembered), five rows and "Ver todos". Agents and people go by their latest message alone, the
 * right hand among them; only a channel may be pinned on top. Above it, the workspace's own computer while it is being
 * prepared, and a notice per computer that went offline with agents waiting for it. An agent's row says it waits on
 * your ok, waits for its computer, or what it is doing. A channel swiped left pins it on top (or takes it off), the
 * long press's menu has the rest. While the list loads, rows of its own shape stand in (no spinner, nothing moves when
 * it lands). Empty, it invites the first agent. Nothing opens over it on its own. When the server doesn't answer it
 * says so (`HomeServerError`), over the kept rows as a card, and tries again on its own. A personal workspace (ADR
 * 0159) calls its channels group conversations and, while its person is alone in it, leaves a quiet #general out.
 */
const OTHER_CHANNELS = "otherChannels";
/** The chips over the lab's list that aren't a category of the person's: Todas and Não lidas. */
const ALL_TAB = "all";
const UNREAD_TAB = "unread";
const NO_GROUPS: AgentGroup[] = [];
/** A closed part's faces of who works in it: at most this many. */
const PART_FACES = 3;
/** A sector's mark beside its part's name. */
const PART_MARK = 18;

export function ChatsScreen({ pane = "chats" }: { pane?: "summary" | "chats" }) {
  return (
    <SheetHostProvider>
      <Home pane={pane} />
    </SheetHostProvider>
  );
}

function Home({ pane }: { pane: "summary" | "chats" }) {
  const summary = pane === "summary";
  const { t, i18n } = useTranslation();
  const c = useColors();
  const { scheme } = useTheme();
  const ink = glassInk(scheme);
  const orgId = useOrgId();
  const { org } = useOrg();
  const personal = isPersonal(org);
  const hideGeneral = useHidesQuietGeneral();
  const focused = useSettledFocus();
  // The bar holds ContoBot's signature alone: Buscar is one of the tools, "+" is in their "Mais".
  const header = useTabHeader();
  const createAgent = useCreateAgent();
  const createFolder = useCreateWorkspaceFolder(orgId);
  const markRead = useMarkChannelRead(orgId);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sort, setSort] = useState<ChatSort>(() => (readValueSync(STORED.chatSort) === "name" ? "name" : "latest"));
  const [foldersOpen, setFoldersOpen] = useState<string[]>(() => {
    try {
      const raw = readValueSync(STORED.cleanFoldersOpen);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  });
  const sheet = useSheet();
  // Procurar in place: the roster and the messages that match, as the words come; a chip keeps one kind.
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<SearchFilter>("all");
  const kinds: { key: SearchFilter; label: string }[] = [
    { key: "all", label: t("mobile.find.filter.all") },
    { key: "chats", label: t("mobile.find.conversations") },
    { key: "messages", label: t("mobile.find.messages") },
    { key: "files", label: t("mobile.find.files") },
  ];
  const dir = useDirectory();
  const list = useConversations();
  const work = useWorkingNow();
  const waiting = useWaitingItems();
  const { collapsed, toggle } = useHomeCollapsed();
  const categories = useChannelCategories(orgId);
  // An administrator reads every channel (ADR 0151): the ones they aren't in wait at the end of the home.
  const allChannels = useChannels(orgId).data;
  const others = (allChannels ?? []).filter((c) => c.seenAsAdmin);
  // "Clientes" or "Grupos": the web's rule (`groupsAreClients`), a group matched to one of the portal's clients.
  const portalOn = usePortalOn();
  const portal = usePortalOverview(orgId, !personal && portalOn);
  const clientsHere = groupsAreClients(allChannels ?? [], {
    team: !personal,
    portalOn,
    clients: portal.data?.clients,
    failed: portal.isError,
  });
  const archived = useArchivedChannels(orgId).data?.length ?? 0;
  const menus = useCategoryMenus();
  const mute = useMuteChannel(orgId);

  const outages = useMachineOutages();
  const offline = useMemo(() => waitingComputerByAgent(outages.outages), [outages.outages]);
  const { hidden } = useHiddenAgents();
  const agentStates = useAgentRowStates(list.rows, work, waiting.items, offline);
  const pull = usePullRefresh(() => Promise.allSettled([list.refetch(), waiting.refetch(), outages.refetch()]));
  const openDm = useOpenDm();
  const startDm = useCallback((agentId: string) => void openDm({ agentId }), [openDm]);
  // The right hand (ADR 0137) is one of Agentes' rows, by its latest message as every agent; before its first
  // conversation it waits at the list's end, to start one. Outside its audience, none.
  const rightHand = rightHandOf(dir.agents);
  // ContoBot is pinned above the tools (docs/adr/doug-0016-doug-pinned.md): its row leaves Agentes while it is there.
  const pinnedId = rightHand && canTalk(rightHand) ? rightHand.id : undefined;
  const allRows = withRightHand(list.rows, rightHand && canTalk(rightHand) ? rightHand : undefined);
  const rows = withoutPinnedAgent(allRows, pinnedId);
  const starters = useMemo(
    () => withoutPinnedAgent(agentStarters(dir.agents, hidden), pinnedId),
    [dir.agents, hidden, pinnedId],
  );
  const pins = usePins();
  // The lab's shape (docs/adr/doug-0045-simple-mode.md, addendum 2026-11-26), the web's rule: one list as a chat
  // app's, the ContoBot first, the pins, then everything by its last message, no sections; the person's categories are
  // chips over the list (the owner, 29 November 2026).
  // Modo Dev and a personal workspace keep the sections below.
  const lab = labShape(org);
  const labMenus = useLabMenus(pinnedId);
  const labSource = useLabSource();
  const pinnedRow = pinnedId
    ? (allRows.find(
        (r): r is Extract<ConversationRow, { kind: "dm" }> =>
          r.kind === "dm" && r.with.type === "agent" && r.with.id === pinnedId,
      ) ??
      (lab
        ? labSource.find(
            (r): r is Extract<ConversationRow, { kind: "dm" }> =>
              r.kind === "dm" && r.with.type === "agent" && r.with.id === pinnedId,
          )
        : undefined))
    : undefined;
  // The team's sectors (agent groups, ADR 0083; docs/adr/doug-0045-simple-mode.md, addendum 2026-12-09): a chip each
  // after Não lidas and, on Todas, parts of the list that close. Only the ones with an agent the list shows.
  const groups = useAgentGroups(orgId).data ?? NO_GROUPS;
  const sectors = lab ? sectorsShown(groups, labSource) : NO_GROUPS;
  // The chip chosen over the list, as the web's tabs: Todas (null), Não lidas, a sector, or one of the person's
  // categories; one that went falls back to Todas.
  const [labTab, setLabTab] = useState<string | null>(null);
  const unreadOnly = labTab === UNREAD_TAB;
  const openSector = unreadOnly ? null : openSectorOf(labTab, sectors);
  const openFolder = labTab && !unreadOnly ? (labMenus.folders.find((f) => f.id === labTab) ?? null) : null;
  const chosenTab = unreadOnly ? UNREAD_TAB : openSector ? sectorTab(openSector.id) : (openFolder?.id ?? ALL_TAB);
  // A press answers in the chips and in the lists already drawn at once (`usePressedTab`); the rest of the screen
  // follows in a transition.
  const [pressed] = useState(createPressedTab);
  const [picks, setPicks] = useState(0);
  const pickTab = useCallback(
    (k: string) => {
      pressed.set(k);
      startTransition(() => {
        setLabTab(k === ALL_TAB ? null : k);
        setPicks((n) => n + 1);
      });
    },
    [pressed],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: each press the screen caught up with, the same chip again too.
  useEffect(() => {
    // One pressed since is still on its way.
    if (pressed.get() === chosenTab) pressed.set(null);
  }, [picks, chosenTab, pressed]);
  const unreadCount = allRows.filter((r) => r.unread > 0).length;
  const showPinnedConto = shouldShowPinnedConto({
    hasPinnedRow: Boolean(pinnedRow),
    pinnedUnread: pinnedRow?.unread ?? 0,
    lab,
    unreadOnly,
    hasOpenFolder: Boolean(openFolder || openSector),
  });
  // A sector's chip: its agents alone, newest first, its pinned on top, never the ContoBot (the web's).
  const everyLab = !lab
    ? null
    : openSector
      ? withoutPinnedLab(
          labHome(
            labSource,
            pins.pins,
            sectorFolders([openSector]),
            pinnedId,
            labMenus.nameOf,
            sectorTab(openSector.id),
            pins.pinOrder,
          ),
          pinnedId,
        )
      : labHome(
          labSource,
          pins.pins,
          labMenus.folders,
          pinnedId,
          labMenus.nameOf,
          openFolder?.id ?? null,
          pins.pinOrder,
        );
  const baseLab = everyLab && showPinnedConto ? withoutPinnedLab(everyLab, pinnedId) : everyLab;
  const onTodas = !unreadOnly && !openFolder && !openSector;
  const layout = useWorkspaceFolders(orgId).data;
  const tree =
    layout?.folders.length && (!lab || onTodas) ? workspaceTree(layout, withoutPinnedAgent(labSource, pinnedId)) : null;
  const loose = tree?.loose ?? (() => true);
  // Todas with folders, as the sidebar (docs/adr/doug-0172-workspace-folders.md): the loose conversations, then the
  // folders, then the loose groups in a section of their own that closes. With no folder it stays one list.
  const channels =
    tree && baseLab ? [...baseLab.pinned, ...baseLab.rest].filter((r) => loose(r.row) && r.row.kind === "channel") : [];
  const inList = (r: LabRow) => loose(r.row) && r.row.kind !== "channel";
  // The pinned rows Todas shows, for "Mover para cima" / "Mover para baixo" (only there, where all of them are).
  labMenus.shownPins.current =
    onTodas && baseLab ? baseLab.pinned.filter((r) => r.key !== `a:${pinnedId}`).map((r) => r.key) : [];
  // Não lidas: only what has something new in it, the pinned rows too, still newest first.
  const labList =
    baseLab && unreadOnly
      ? { pinned: baseLab.pinned.filter((r) => r.row.unread > 0), rest: baseLab.rest.filter((r) => r.row.unread > 0) }
      : baseLab && tree
        ? { pinned: baseLab.pinned.filter(inList), rest: baseLab.rest.filter(inList) }
        : baseLab;
  // Agents and people by their latest message alone, as WhatsApp's chats (docs/adr/doug-0014-latest-first.md): a pin
  // keeps only channels on top.
  const laid = homeLayout(
    withoutQuietGeneral(rows, hideGeneral).filter(loose),
    categories.data ?? [],
    undefined,
    starters.filter(loose),
    {
      ...pins.pins,
      agents: [],
      people: [],
    },
  );
  // The redesign's order (rule 3's roster): Fixado (ContoBot), Clientes (channels and their categories), then Time.
  const sections = groupSections(teamLast(laid), collapsed);
  // A section's title: a fixed one by its key (a personal workspace's channels are its group conversations), a
  // category by its name.
  const sectionTitle = (b: HomeBlock) =>
    b.name !== undefined
      ? b.name
      : personal && b.key === "channels"
        ? t("shell.channelsPersonal")
        : b.key === "channels"
          ? clientsHere
            ? t("mobile.vidro.home.clients")
            : t("shell.channels")
          : b.key === "agents"
            ? t("mobile.vidro.home.team")
            : t(`mobile.chats.section.${b.key as ListKind}`);
  // A list that failed to load isn't an empty workspace: it says the server didn't answer.
  const failed = list.failed && list.rows.length === 0;
  // Agents already in the team fill the home (Agentes) instead of the invitation to create the first one.
  const empty = !tree && !list.loading && !failed && allRows.length === 0 && starters.length === 0 && !pinnedId;
  // One conversation's row: its long press (the lab's menu or the sections'), and swiped left Fixar no topo (or
  // Desafixar) and on a channel Silenciar (or Reativar), on panes.
  const rowMenus = lab ? labMenus : menus;
  // Every visible row joins the shared mobile live-avatar budget (working agents first, capped at MOBILE_ALIVE_MAX).
  const rowOf = (r: ConversationRow, shown: boolean, pinned: boolean, divider = false) => {
    const view = (
      <ConversationRowView
        key={r.key}
        row={r}
        live={shown}
        divider={divider}
        agent={agentStates.get(r.key)}
        pinned={pinned}
        onHold={rowMenus.openRowMenu}
        holdLabel={t("sidebarPins.pin")}
        holdActions={rowMenus.rowActionsOf}
        {...(r.kind === "dm" && !r.channelId ? { onStart: startDm } : {})}
      />
    );
    // Swiped left: Fixar no topo (or Desafixar), the menu's first action, and on a channel Silenciar (or
    // Reativar) beside it, on panes; the row stays opaque over them (the hairline and the sky never show).
    const pin = rowMenus.rowActionsOf(r).find((a) => a.key === "pin");
    if (!pin) return view;
    const pinPane = {
      label: pin.label,
      icon: "pin" as const,
      color: c.agent,
      ink: c.onAgent,
      onAction: pin.run,
    };
    const mutePane =
      r.kind === "channel"
        ? {
            label: t(r.muted ? "mobile.chats.swipe.unmute" : "mobile.chats.swipe.mute"),
            icon: "mute" as const,
            color: c.muted,
            ink: c.bg,
            onAction: () => mute.mutate({ channelId: r.channelId, muted: !r.muted }),
          }
        : null;
    return (
      <SwipeRow key={r.key} right={mutePane ? [pinPane, mutePane] : pinPane}>
        {/* On the stage itself (its lights show through), the swipe's panes hidden until it moves. */}
        <View>{view}</View>
      </SwipeRow>
    );
  };
  // The lab's list (the owner's passes of 4 December 2026): one list, the unread conversations grouped on top when
  // viewing Todas, the pinned rows, and the rest by latest message, a thin line between rows. Over it, the web's tabs
  // as the kit's chips from the first day: Todas, Não lidas, the person's categories (held: Editar, Excluir) and the
  // round "+" that makes one, choosing its conversations as it is made (or from a conversation's long press, "Mover
  // para categoria").
  // A chip shows its first screen of conversations at once and the rest right after, and stays drawn once seen.
  const keptTabs = useKeptTabs(chosenTab);
  let room = keptTabs.includes(chosenTab) ? Number.POSITIVE_INFINITY : FIRST_ROWS;
  const labRowsOf = (rows: readonly LabRow[], pinned: boolean, after: boolean) => {
    const now = rows.slice(0, room);
    room -= now.length;
    return now.map((r, i) =>
      rowOf(r.row, true, pinned && !(r.row.kind === "dm" && r.row.with.id === pinnedId), after || i > 0),
    );
  };
  const unreadWords = unreadSectionWords(i18n.language);
  // Todas in the team's sectors, under the ContoBot and the pinned rows, each a part that closes, then "Outras
  // conversas" (the web's). Here the unread conversations stay in their own part instead of a group on top: each
  // conversation in one place, a closed part saying on its head how many messages wait in it and who of it works.
  const parts = labList && onTodas && !tree ? labParts(labList.rest, sectors) : null;
  const unreadSplit = labList && onTodas && !tree && !parts ? splitUnreadLab(labList.pinned, labList.rest) : null;
  const partState = useCollapsedSections<string>(STORED.sectorParts, null);
  const agentsShown = new Set(labSource.flatMap((r) => (r.kind === "dm" && r.with.type === "agent" ? [r.with.id] : [])))
    .size;
  // A long team's sectors start closed, as the web's; "Outras conversas" starts open.
  const sectorsOpen = partsOpenByDefault(agentsShown);
  const partIds = [...sectors.map((g) => sectorPart(g.id)), REST_PART];
  const setAllOpen = (open: boolean) => partState.change((list) => setAllParts(list, partIds, open));
  const atWork = useMemo(() => new Set(work.map((w) => w.agentId)), [work]);
  const partOf = (id: string, title: string, rows: readonly LabRow[], sector?: AgentGroup) => {
    const byDefault = sector ? sectorsOpen : true;
    const open = partOpen(partState.collapsed, id, byDefault);
    const sum = partSummary(rows, atWork);
    const said = [
      sum.working.length > 0 ? t("sidebarAgents.working", { count: sum.working.length }) : null,
      sum.unread > 0 ? t("mobile.chats.unreadLabel", { count: sum.unread }) : null,
    ].filter((x): x is string => x !== null);
    return (
      <CollapsibleSection
        key={id}
        title={title}
        count={rows.length}
        collapsed={!open}
        onToggle={() => partState.change((list) => togglePart(list, id, byDefault))}
        {...(sector
          ? { mark: <RoleMark color={sector.color ?? "graphite"} icon={sector.icon ?? "person"} size={PART_MARK} /> }
          : {})}
        menuDots={false}
        menu={{
          label: t("lab.folders.options", { name: title }),
          onPress: () => labMenus.partsMenu(title, setAllOpen, sector?.id),
        }}
        summary={
          said.length > 0
            ? {
                label: said.join(", "),
                node: (
                  <View style={styles.partSummary}>
                    {sum.working.slice(0, PART_FACES).map((agentId) => (
                      <AgentFace key={agentId} agentId={agentId} size={20} live={false} />
                    ))}
                    {sum.unread > 0 ? <UnreadPill value={sum.unread} mention={sum.mention} /> : null}
                  </View>
                ),
              }
            : null
        }
      >
        {labRowsOf(rows, false, false)}
      </CollapsibleSection>
    );
  };
  const unreadPillBg = scheme === "dark" ? "#9CFA05" : "#CFF57F";
  const unreadPillInk = scheme === "dark" ? "#0A0A0A" : "#173A00";
  const labReady = lab && !org?.deletion && !failed && !empty && !list.loading;
  const labChips = labReady ? (
    <View style={styles.chips}>
      <TabFilters
        pressed={pressed}
        items={[
          { key: ALL_TAB, label: t("lab.all") },
          { key: UNREAD_TAB, label: t("lab.unread"), ...(unreadCount > 0 ? { count: unreadCount } : {}) },
          // The team's sectors, each with its mark, then the person's own categories.
          ...sectors.map((g) => ({
            key: sectorTab(g.id),
            label: g.name,
            mark: <RoleMark color={g.color ?? "graphite"} icon={g.icon ?? "person"} size={FILTER_MARK} />,
          })),
          ...labMenus.folders.map((f) => ({ key: f.id, label: f.name })),
        ]}
        value={chosenTab}
        onChange={pickTab}
        onHold={{
          keys: [...sectors.map((g) => sectorTab(g.id)), ...labMenus.folders.map((f) => f.id)],
          label: (k) => {
            const id = sectorOfTab(k);
            const name = id ? sectors.find((g) => g.id === id)?.name : labMenus.folders.find((f) => f.id === k)?.name;
            return t("lab.folders.options", { name: name ?? "" });
          },
          run: (k) => {
            const sector = openSectorOf(k, sectors);
            if (sector) {
              labMenus.partsMenu(sector.name, setAllOpen, sector.id);
              return;
            }
            const folder = labMenus.folders.find((f) => f.id === k);
            if (folder) labMenus.folderMenu(folder);
          },
        }}
        // At the most categories there may be (`FOLDER_LIMIT`), no "+": one goes before another comes.
        {...(labMenus.folders.length < FOLDER_LIMIT
          ? { add: { label: t("lab.folders.new"), onPress: labMenus.newFolder } }
          : {})}
      />
    </View>
  ) : undefined;
  const labNothing = !showPinnedConto && (labList ? labList.pinned.length === 0 && labList.rest.length === 0 : false);
  // A closed folder or Grupos says how much is unread in it.
  const unreadIn = (rows: readonly ConversationRow[]) => {
    const unread = rows.reduce((n, r) => n + r.unread, 0);
    return unread > 0
      ? { label: t("mobile.chats.unreadLabel", { count: unread }), node: <UnreadPill value={unread} mention={false} /> }
      : null;
  };
  const rowsBelow = (b: FolderBranch): ConversationRow[] => [...b.rows, ...b.children.flatMap(rowsBelow)];
  const folderView = (branch: FolderBranch): ReactNode => {
    const { folder, rows, children, count } = branch;
    const key = `workspace-folder:${folder.id}`;
    const closed = summary ? collapsed.includes(key) : !folderIsOpen(foldersOpen, folder.id);
    return (
      <CollapsibleSection
        key={key}
        title={folder.name}
        count={count}
        collapsed={closed}
        onToggle={() => {
          if (summary) {
            toggle(key);
            return;
          }
          setFoldersOpen((now) => {
            const next = toggleFolderOpen(now, folder.id);
            writeValueSync(STORED.cleanFoldersOpen, JSON.stringify(next));
            return next;
          });
        }}
        summary={unreadIn(rowsBelow(branch))}
      >
        <View style={styles.folderContents}>
          {rows.map((r, i) => rowOf(r, !closed, false, i > 0))}
          {children.map(folderView)}
          {!count && !children.length ? (
            <Text variant="small" tone="faint" style={styles.folderEmpty}>
              {t("lab.qg.empty")}
            </Text>
          ) : null}
        </View>
      </CollapsibleSection>
    );
  };
  const labView =
    labList && !onTodas ? (
      <>
        {unreadSplit && unreadSplit.unread.length > 0 ? (
          <View>
            <View style={styles.unreadHead}>
              <RNText
                accessibilityRole="header"
                maxFontSizeMultiplier={1.3}
                style={[styles.unreadLabel, { color: ink.ink3 }]}
              >
                {unreadWords.unread.toUpperCase()}
              </RNText>
              <View style={[styles.unreadCountPill, { backgroundColor: unreadPillBg }]}>
                <RNText maxFontSizeMultiplier={1.2} style={[styles.unreadCountText, { color: unreadPillInk }]}>
                  {String(unreadSplit.unread.length)}
                </RNText>
              </View>
            </View>
            {labRowsOf(unreadSplit.unread, false, false)}
            {unreadSplit.pinned.length > 0 || unreadSplit.rest.length > 0 ? (
              <SectionLabel text={unreadWords.all} />
            ) : null}
            {unreadSplit.pinned.length > 0 ? <View>{labRowsOf(unreadSplit.pinned, pins.chosen, false)}</View> : null}
            {unreadSplit.rest.length > 0 ? (
              <View>{labRowsOf(unreadSplit.rest, false, unreadSplit.pinned.length > 0)}</View>
            ) : null}
          </View>
        ) : parts ? (
          <>
            {labList.pinned.length > 0 ? <View>{labRowsOf(labList.pinned, pins.chosen, false)}</View> : null}
            {parts.sectors.map(({ sector, rows }) => partOf(sectorPart(sector.id), sector.name, rows, sector))}
            {parts.rest.length > 0 ? partOf(REST_PART, t("lab.sectors.rest"), parts.rest) : null}
          </>
        ) : (
          <>
            {labList.pinned.length > 0 ? <View>{labRowsOf(labList.pinned, pins.chosen, false)}</View> : null}
            {labList.rest.length > 0 ? <View>{labRowsOf(labList.rest, false, labList.pinned.length > 0)}</View> : null}
          </>
        )}
        {tree?.folders.map(folderView)}
        {channels.length ? (
          <CollapsibleSection
            title={clientsHere ? t("mobile.vidro.home.clients") : t("shell.channels")}
            count={channels.length}
            collapsed={collapsed.includes("channels")}
            onToggle={() => toggle("channels")}
            summary={unreadIn(channels.map((r) => r.row))}
          >
            {channels.map((r, i) => rowOf(r.row, true, pins.chosen && !!baseLab?.pinned.includes(r), i > 0))}
          </CollapsibleSection>
        ) : null}
        {labNothing && (openFolder || unreadOnly) ? (
          <Text variant="small" tone="faint" style={styles.folderEmpty}>
            {openFolder ? t("lab.folders.empty") : t("lab.noUnread")}
          </Text>
        ) : null}
        {/* An empty category's way to fill it, as the web's: the screen that made it. */}
        {labNothing && openFolder ? (
          <SeeAllRow label={t("lab.folders.edit")} onPress={() => router.push(categoryHref({ id: openFolder.id }))} />
        ) : null}
      </>
    ) : null;

  const me = useMe();
  const serverUpdate = useServerUpdate();
  const [, setHeroRev] = useState(0);
  const [notesOpen, setNotesOpen] = useState(false);
  const heroModel = resolveUpdateHero({
    notice: me.data?.updateAvailable ?? null,
    serverUpdate: serverUpdate.data ?? null,
    locale: i18n.language,
  });
  const showHero = Boolean(summary && heroModel && !query.trim() && !org?.deletion && !failed && !list.loading);
  const [pickingWidgets, setPickingWidgets] = useState(false);
  const { widgets, defaults, setWidgets } = useHomeWidgets();
  const availableWidgets = useAvailableWidgets(useWhatsAppShown());
  const widgetsOn = widgetsShown(widgets, availableWidgets, defaults);
  const greetName = firstName(me.data?.user.name ?? "");
  const greeting = greetName
    ? t(`mobile.home.greeting.${greetingKey()}`, { name: greetName })
    : t(`mobile.home.hello.${greetingKey()}`);
  const dateLabel = new Intl.DateTimeFormat(i18n.language, {
    weekday: "long",
    day: "numeric",
    month: "short",
  }).format(new Date());
  const waitingCount = waiting.items.length;
  const todayCount = work.length;
  const summaryLine = [
    dateLabel,
    todayCount > 0 ? t("mobile.vidro.toolLive.calendar", { count: todayCount }) : "",
    waitingCount > 0 ? t("home.summary.waiting", { count: waitingCount }) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const looseAgents = (labSource.length ? labSource : rows).filter(
    (r) => r.kind === "dm" && r.with.type === "agent" && loose(r),
  );
  const summaryRoster = (
    <>
      {tree?.folders.map(folderView)}
      {channels.length ? (
        <CollapsibleSection
          title={clientsHere ? t("mobile.vidro.home.clients") : t("shell.channels")}
          count={channels.length}
          collapsed={collapsed.includes("channels")}
          onToggle={() => toggle("channels")}
          summary={unreadIn(channels.map((r) => r.row))}
        >
          {channels.map((r, i) => rowOf(r.row, true, pins.chosen && !!baseLab?.pinned.includes(r), i > 0))}
        </CollapsibleSection>
      ) : (
        sections
          .filter((s) => s.key === "channels" || s.categoryId)
          .map((s) => {
            const off = collapsed.includes(s.key);
            return (
              <CollapsibleSection
                key={s.key}
                title={sectionTitle(s)}
                count={s.total}
                collapsed={off}
                onToggle={() => toggle(s.key)}
              >
                {s.rows.map((r, i) => rowOf(r, !off, false, i > 0))}
              </CollapsibleSection>
            );
          })
      )}
      {looseAgents.length ? (
        <CollapsibleSection
          title={t("mobile.vidro.home.team")}
          count={looseAgents.length}
          collapsed={collapsed.includes("agents")}
          onToggle={() => toggle("agents")}
        >
          {looseAgents.map((r, i) => rowOf(r, true, false, i > 0))}
        </CollapsibleSection>
      ) : null}
    </>
  );

  useEffect(() => {
    if (!showHero) setNotesOpen(false);
  }, [showHero]);

  const dismissHero = useCallback(() => {
    if (!heroModel) return;
    setNotesOpen(false);
    dismissUpdateHero(heroModel.key);
    setHeroRev((n) => n + 1);
  }, [heroModel]);

  const todayStripNode =
    summary && labReady ? (
      <SectionErrorBoundary component="TodayStrip" screen="/">
        <View style={styles.widgets}>
          <TodayStrip />
        </View>
      </SectionErrorBoundary>
    ) : undefined;

  const sourceRows = labSource.length ? labSource : withoutQuietGeneral(allRows, hideGeneral);
  const filed = filedKeysOf(layout?.items ?? []);
  const favorites = favoriteRows(sourceRows, pins.order, pinnedId);
  const favoriteKeys = new Set(favorites.flatMap((r) => labKeyOf(r) ?? []));
  const cleanAgents = sortConversations(looseAgentRows(sourceRows, filed, favoriteKeys), sort);
  const cleanPeople = sortConversations(loosePeopleRows(sourceRows, filed, favoriteKeys), sort);
  const cleanChannels = sortConversations(looseChannelRows(sourceRows, filed, favoriteKeys), sort);
  const asked = mentionQuery(query);
  const searchWords = asked.mention ? asked.words : query.trim();
  const openMore = () => {
    const ids = moreActionIds({
      canAgent: mayCreate(org, "agent"),
      canFolder: can(org, "administrator"),
      canChannel: mayCreate(org, "channel"),
      archived,
    });
    const run: Record<(typeof ids)[number], () => void> = {
      agent: () => createAgent(),
      folder: () =>
        sheet.open(
          <PromptForm
            title={t("mobile.clean.newFolder")}
            placeholder={t("mobile.clean.folderName")}
            submitLabel={t("mobile.clean.folderCreate")}
            onSubmit={async (name) => {
              await createFolder.mutateAsync({ name });
              sheet.close();
            }}
          />,
        ),
      channel: () => router.push("/new-channel"),
      sort: () =>
        showActionSheet(t("mobile.clean.sort"), [
          {
            label: t("mobile.clean.sortLatest"),
            checked: sort === "latest",
            onPress: () => {
              setSort("latest");
              writeValueSync(STORED.chatSort, "latest");
            },
          },
          {
            label: t("mobile.clean.sortName"),
            checked: sort === "name",
            onPress: () => {
              setSort("name");
              writeValueSync(STORED.chatSort, "name");
            },
          },
        ]),
      read: () => {
        for (const id of unreadChannelIds(sourceRows)) markRead.mutate(id);
      },
      archived: () => router.push("/archived-channels"),
    };
    const labels: Record<(typeof ids)[number], string> = {
      agent: t("mobile.clean.addAgent"),
      folder: t("mobile.clean.newFolder"),
      channel: t(personal ? "shell.sidebarMenu.newChannelPersonal" : "mobile.clean.newChannel"),
      sort: t("mobile.clean.sort"),
      read: t("mobile.clean.markRead"),
      archived: t("mobile.clean.archived"),
    };
    showActionSheet(
      t("mobile.clean.more"),
      ids.map((id) => ({ label: labels[id], onPress: run[id] })),
    );
  };
  const cleanView = (
    <>
      <FavoritesStrip rows={favorites} onStart={startDm} />
      {tree?.folders.map(folderView)}
      {cleanAgents.length ? (
        <CollapsibleSection
          title={t("mobile.chats.section.agents")}
          count={cleanAgents.length}
          collapsed={collapsed.includes("agents")}
          onToggle={() => toggle("agents")}
        >
          {cleanAgents.map((r, i) => rowOf(r, true, false, i > 0))}
        </CollapsibleSection>
      ) : null}
      {cleanChannels.length ? (
        <CollapsibleSection
          title={clientsHere ? t("mobile.vidro.home.clients") : t("shell.channels")}
          count={cleanChannels.length}
          collapsed={collapsed.includes("channels")}
          onToggle={() => toggle("channels")}
          summary={unreadIn(cleanChannels)}
        >
          {cleanChannels.map((r, i) => rowOf(r, true, false, i > 0))}
        </CollapsibleSection>
      ) : null}
      {cleanPeople.length ? (
        <CollapsibleSection
          title={t("mobile.chats.section.people")}
          count={cleanPeople.length}
          collapsed={collapsed.includes("people")}
          onToggle={() => toggle("people")}
        >
          {cleanPeople.map((r, i) => rowOf(r, true, false, i > 0))}
        </CollapsibleSection>
      ) : null}
      <View style={{ height: CHATS_SEARCH_ROOM }} />
    </>
  );

  const tabScreen = (
    <TabScreen
      title={summary ? t("home.start.home") : t("mobile.vidro.place.chats")}
      bare
      {...header}
      refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={PULL_TINT} />}
      pullMark={<PullOrbit refreshing={pull.refreshing} />}
      hidePullConto={showHero}
      find={
        summary
          ? undefined
          : {
              query,
              onQuery: setQuery,
              chips: <Filters items={kinds} value={kind} onChange={(k) => setKind(k as SearchFilter)} />,
            }
      }
      // The owner on 4 December 2026: over the large title, "Hoje" closed to one line, its chevron opening the
      // person's own widgets small (each one's choice, the web's), the search a round glass button in the top bar.
      large={lab || !summary}
      // Search sits at the foot of Conversas; Início has none.
      noSearch
      {...(!summary
        ? {
            actions: [
              {
                icon: "list" as const,
                sf: "line.3.horizontal" as const,
                label: t("mobile.clean.menu"),
                onPress: () => setDrawerOpen(true),
              },
              { icon: "more" as const, sf: "ellipsis" as const, label: t("mobile.clean.more"), onPress: openMore },
            ],
          }
        : {})}
      {...(todayStripNode && !showHero ? { above: todayStripNode } : {})}
      below={summary || query.trim() ? undefined : labChips}
      aboveWithScroll={
        showHero && heroModel
          ? (scrollY) => (
              <>
                <UpdateHero
                  model={heroModel}
                  scrollY={scrollY}
                  notesOpen={notesOpen}
                  paused={notesOpen}
                  onToggleNotes={() => setNotesOpen((prev) => !prev)}
                  onDismiss={dismissHero}
                />
                {todayStripNode}
              </>
            )
          : undefined
      }
    >
      {searchWords && !summary ? (
        <SearchResults q={searchWords} filter={asked.mention ? "chats" : kind} />
      ) : (
        <>
          {summary ? (
            <View style={styles.summaryHead}>
              <Text variant="display2" accessibilityRole="header">
                {greeting}
              </Text>
              <Text variant="small" tone="muted">
                {summaryLine}
              </Text>
              <View style={styles.summaryActs}>
                <Button
                  variant="secondary"
                  size="sm"
                  label={t("home.customize.button")}
                  onPress={() => setPickingWidgets(true)}
                />
                <Button
                  variant="primary"
                  size="sm"
                  label={t("mobile.vidro.home.widget")}
                  onPress={() => setPickingWidgets(true)}
                />
              </View>
              <AddWidgetSheet
                open={pickingWidgets}
                onClose={() => setPickingWidgets(false)}
                chosen={defaults ? widgetsOn : widgets}
                available={availableWidgets}
                onChange={setWidgets}
              />
            </View>
          ) : null}
          {/* Being deleted, its line comes first and alone: its work stopped, nothing else is news (ADR 0088 §7). */}
          {org?.deletion ? (
            <DeletingNotice />
          ) : (
            <>
              <SetupNotice />
              {lab ? null : <HouseTextsNotice />}
              {/* In the lab's list what stopped work is a row inside "Hoje" (`TodayStrip`), its notices whole in a
                  sheet: nothing pushes the conversations down. */}
              {lab ? null : <OutageNotices />}
              {lab ? null : <AiLimitNotices />}
            </>
          )}
          {list.stale && !failed ? <HomeServerNotice retry={list.refetch} /> : null}
          {failed || empty || list.loading ? null : (
            <>
              {/* The redesign's widgets (rule 11): Decisões and Alterações first, two to a page, hold to edit. The
                  lab's list has them over its title. */}
              {summary ? (
                <SectionErrorBoundary component="HomeWidgets" screen="/">
                  <HomeWidgets />
                </SectionErrorBoundary>
              ) : null}
              {/* Fixado: ContoBot pinned #1 at the top in a compact green Liquid Glass card (never duplicated below). */}
              {showPinnedConto && pinnedRow ? (
                <PinnedContoCard
                  row={pinnedRow}
                  agent={agentStates.get(pinnedRow.key)}
                  onStart={startDm}
                  onHold={rowMenus.openRowMenu}
                  holdLabel={t("sidebarPins.pin")}
                />
              ) : null}
            </>
          )}
          {failed ? (
            <HomeServerError retry={list.refetch} />
          ) : empty ? (
            <FirstAgentEmpty />
          ) : list.loading ? (
            // While the list loads: the redesign's labels over quiet rows, never a count (a "0" read as nothing there).
            <>
              <CollapsibleSection
                title={t("mobile.chats.section.agents")}
                count={0}
                collapsed={false}
                onToggle={() => {}}
                panel
              >
                <SkeletonList rows={4} />
              </CollapsibleSection>
              {/* A personal workspace's person alone in it rarely has a group conversation: no rows stand in for one. */}
              {hideGeneral ? null : (
                <CollapsibleSection
                  title={personal ? t("shell.channelsPersonal") : t("mobile.chats.section.channels")}
                  count={0}
                  collapsed={false}
                  onToggle={() => {}}
                  panel
                >
                  <SkeletonList rows={2} />
                </CollapsibleSection>
              )}
            </>
          ) : summary ? (
            summaryRoster
          ) : (
            <KeptLists key={orgId} shown={chosenTab} kept={keptTabs} pressed={pressed}>
              {labView ?? cleanView}
            </KeptLists>
          )}
          {!summary && others.length > 0 ? (
            <CollapsibleSection
              title={t(modeKey(org, "shell.otherChannels"))}
              count={others.length}
              collapsed={collapsed.includes(OTHER_CHANNELS)}
              onToggle={() => toggle(OTHER_CHANNELS)}
            >
              {others.map((o) => (
                <GroupedRow key={o.id} icon="lock" label={`#${o.name}`} onPress={() => router.push(chatHref(o.id))} />
              ))}
            </CollapsibleSection>
          ) : null}
          {!summary && archived > 0 && !failed && !list.loading ? (
            <SeeAllRow
              label={t("channel.archivedCount", { count: archived })}
              onPress={() => router.push("/archived-channels")}
            />
          ) : null}
        </>
      )}
    </TabScreen>
  );

  const notesShown = Boolean(showHero && heroModel && notesOpen);
  return (
    <View style={styles.root}>
      <WhileOnShow orgId={orgId} summary={summary} />
      {/* Under the open release notes the page rests: its loops stop (its own reconnect banner too, one is enough) and
          a screen reader stays in the notes. */}
      <LivePause paused={notesShown}>
        <View
          style={styles.root}
          accessibilityElementsHidden={notesShown}
          importantForAccessibility={notesShown ? "no-hide-descendants" : "auto"}
        >
          {tabScreen}
          {!summary && !searchWords ? <ChatsSearchBar query={query} onQuery={setQuery} /> : null}
          <PlacesDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} />
        </View>
      </LivePause>
      {showHero && heroModel && notesOpen ? (
        <LivePause paused={!focused}>
          <UpdateHeroChangelog
            model={heroModel}
            paused={!focused}
            onClose={() => setNotesOpen(false)}
            onDismiss={dismissHero}
          />
        </LivePause>
      ) : null}
    </View>
  );
}

/** Conversations drawn in the frame a chip is pressed: a tall phone's screen of them. */
const FIRST_ROWS = 12;

/** Lists kept drawn behind the one on show: the last chips the person was in. */
const KEPT_TABS = 4;

/**
 * The chips whose whole list is drawn, the latest first. A chip pressed for the first time draws its first rows now and
 * joins them right after, in a transition: the tap answers in the next frame however long the list is.
 */
function useKeptTabs(tab: string): readonly string[] {
  const [kept, setKept] = useState<readonly string[]>([]);
  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      startTransition(() =>
        setKept((k) => (k[0] === tab ? k : [tab, ...k.filter((x) => x !== tab)].slice(0, KEPT_TABS))),
      ),
    );
    return () => cancelAnimationFrame(frame);
  }, [tab]);
  return kept;
}

/**
 * The chosen chip's list, the ones seen before drawn out of sight as they were left: going back to Todas shows rows
 * that already exist instead of making each again. A hidden one costs nothing meanwhile (its element is the same, its
 * loops rest) and is brought up to date as it shows.
 */
function KeptLists({
  shown,
  kept,
  pressed,
  children,
}: {
  shown: string;
  kept: readonly string[];
  pressed: PressedTab;
  children: ReactNode;
}) {
  const lists = useRef(new Map<string, ReactNode>());
  lists.current.set(shown, children);
  for (const tab of lists.current.keys()) if (tab !== shown && !kept.includes(tab)) lists.current.delete(tab);
  const now = usePressedTab(pressed, shown);
  const front = lists.current.has(now) ? now : shown;
  return [...lists.current].map(([tab, list]) => (
    <View key={tab} style={tab === front ? null : styles.away}>
      <LivePause paused={tab !== front}>{list}</LivePause>
    </View>
  ));
}

/** The chip just pressed, until the screen has caught up with it: read by the two parts that answer the press. */
type PressedTab = ReturnType<typeof createPressedTab>;
function createPressedTab() {
  let tab: string | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => tab,
    set: (next: string | null) => {
      if (next === tab) return;
      tab = next;
      for (const l of listeners) l();
    },
    follow: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const usePressedTab = (pressed: PressedTab, chosen: string) =>
  useSyncExternalStore(pressed.follow, pressed.get, pressed.get) ?? chosen;

/** The chips, the one pressed lit in the frame of the press. */
function TabFilters({
  pressed,
  value,
  ...rest
}: ComponentProps<typeof Filters> & { value: string; pressed: PressedTab }) {
  return <Filters {...rest} value={usePressedTab(pressed, value)} />;
}

/**
 * What follows the screen's focus at once, drawing nothing: the screen the person chose to open when the app starts
 * goes over Conversas, once (ADR 0108), and who is working is asked again while the list shows. Read in the list
 * itself, the focus drew every row again in the middle of opening a conversation.
 */
function WhileOnShow({ orgId, summary }: { orgId: string; summary: boolean }) {
  const qc = useQueryClient();
  const focused = useIsFocused();
  useOpenStart(focused && summary);
  useEffect(() => {
    if (!focused) return;
    const timer = setInterval(() => void qc.invalidateQueries({ queryKey: keys.working(orgId) }), WORKING_POLL_MS);
    return () => clearInterval(timer);
  }, [focused, qc, orgId]);
  // The first conversation opens as fast as the next ones.
  useEffect(() => (focused ? warmConversation() : undefined), [focused]);
  return null;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  away: { display: "none" },
  summaryHead: { paddingHorizontal: SCREEN_X, paddingTop: 8, paddingBottom: 8, gap: 8 },
  summaryActs: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  folderContents: { paddingLeft: 16 },
  folderEmpty: { paddingHorizontal: 22, paddingVertical: 8 },
  // The chips sit 4 under the title's row and 8 over the first conversation.
  chips: { paddingTop: 0, paddingBottom: 6 },
  // The widgets 8 under the top bar.
  widgets: { paddingTop: 8 },
  // A closed part's faces of who works and its unread count, 4 apart.
  partSummary: { flexDirection: "row", alignItems: "center", gap: 4 },
  unreadHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: SCREEN_X + 6,
    paddingTop: 12,
    paddingBottom: 4,
  },
  unreadLabel: {
    fontFamily: DB_FONTES.texto500,
    fontSize: 10.5,
    letterSpacing: 1.5,
  },
  unreadCountPill: {
    minWidth: 18,
    height: 18,
    paddingHorizontal: 6,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  unreadCountText: {
    fontFamily: DB_FONTES.texto700,
    fontSize: 10.5,
    lineHeight: 13,
    fontVariant: ["tabular-nums"],
  },
});
