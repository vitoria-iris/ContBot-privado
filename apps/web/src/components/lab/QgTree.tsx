/*
 * The workspace's folders, QGs, in the conversations sidebar (docs/adr/doug-0172-workspace-folders.md): on Todos at
 * rest, the workspace on top with what is in no folder, then its folders, each opening and closing, three deep at
 * most. Everyone sees the same tree, each person only the conversations they already see; owners and administrators
 * arrange it, by its menus or by hand (a row or a folder dragged onto a folder, or between two rows).
 */

import type { Agent, Channel, Member } from "@dougbot/client";
import {
  folderAndBelow,
  holdsSubfolder,
  itemsOf,
  movesUnder,
  subfoldersOf,
  useArchiveWorkspaceFolder,
  useCreateWorkspaceFolder,
  usePlaceInWorkspaceFolder,
  useUpdateWorkspaceFolder,
  useWorkspaceFolders,
  WORKSPACE_FOLDER_NAME_MAX,
  type WorkspaceFolder,
  type WorkspaceFolderItemKind,
  type WorkspaceFolderTree,
} from "@dougbot/client";
import { errorText } from "@dougbot/client/lib/errors";
import { can, makesAgents } from "@dougbot/client/lib/permissions";
import {
  Avatar,
  Button,
  cx,
  Dialog,
  DialogBody,
  DialogFooter,
  Field,
  Icon,
  Input,
  MASCOT_DEFAULT_COLORS,
} from "@dougbot/ui";
import { Link } from "@tanstack/react-router";
import { type CSSProperties, type DragEvent, lazy, type ReactNode, Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import type { SectionId } from "@/hooks/useSidebarSections";
import { type MenuEntry, openContextMenu } from "@/lib/context-menu";
import { entityMenu } from "@/lib/entity-menu";
import { markOpen } from "@/lib/perf";
import { useToast } from "@/lib/toast";
import { AgentAvatar } from "../AgentAvatar";
import { useNewAgent } from "../new-agent/NewAgentDialog";
import { useOrg } from "../org-context";

const LazyNewChannelDialog = lazy(() => import("../NewChannelDialog").then((m) => ({ default: m.NewChannelDialog })));

/** A conversation as the tree needs it: the sidebar's own rows fit. */
export interface QgRow {
  key: string;
  kind: "agent" | "person" | "group";
  name: string;
  unread: number;
  calls: boolean;
  channelId: string | null;
  agent?: Agent;
  member?: Member;
  channel?: Channel;
}

/** A folder's colors: the mascots' own, so a QG reads as one of the team's. */
const QG_COLORS = Object.values(MASCOT_DEFAULT_COLORS);

const ROOT: SectionId = "lab:qg-root";
const partOf = (folderId: string): SectionId => `lab:qg:${folderId}`;

/** What a row is in the tree: an agent or a channel by its id. A person's conversation is in no folder. */
function itemOf(r: QgRow): { kind: WorkspaceFolderItemKind; itemId: string } | null {
  if (r.kind === "agent" && r.agent) return { kind: "agent", itemId: r.agent.id };
  if (r.kind === "group" && r.channelId) return { kind: "channel", itemId: r.channelId };
  return null;
}
const keyOfItem = (kind: WorkspaceFolderItemKind, itemId: string) => `${kind === "agent" ? "a" : "c"}:${itemId}`;

/** What is being moved by hand, and where it would land. */
type Held = { what: "item"; kind: WorkspaceFolderItemKind; itemId: string } | { what: "folder"; id: string };
type Spot = { key: string; how: "before" | "after" | "into" };
const DRAG_TYPE = "application/x-dougbot-qg";

type Asked =
  | { mode: "new"; parent: WorkspaceFolder | null }
  | { mode: "rename"; folder: WorkspaceFolder }
  | { mode: "color"; folder: WorkspaceFolder };

export function QgTree<R extends QgRow>({
  rows,
  isOpen,
  toggle,
  entries,
  onPrefetch,
}: {
  /** Every conversation the person sees here (the Doug and the pinned included or not, as the sidebar chooses). */
  rows: readonly R[];
  isOpen: (id: SectionId, byDefault?: boolean) => boolean;
  toggle: (id: SectionId, byDefault?: boolean) => void;
  /** A row's own menu (pin, the person's categories), the tree's moves added after it. */
  entries: (r: R) => MenuEntry[];
  onPrefetch: (channelId: string) => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const newAgent = useNewAgent();
  const query = useWorkspaceFolders(org.id);
  const tree: WorkspaceFolderTree = query.data ?? { folders: [], items: [] };
  const editable = can(org, "administrator");
  const create = useCreateWorkspaceFolder(org.id);
  const update = useUpdateWorkspaceFolder(org.id);
  const archive = useArchiveWorkspaceFolder(org.id);
  const place = usePlaceInWorkspaceFolder(org.id);
  const [asked, setAsked] = useState<Asked | null>(null);
  const [channelIn, setChannelIn] = useState<string | null>(null);
  const [held, setHeld] = useState<Held | null>(null);
  const [spot, setSpot] = useState<Spot | null>(null);
  const failed = (e: unknown) => toast.show(t("lab.qg.failed", { reason: errorText(t, e) }), "error");

  const rowByKey = new Map(rows.map((r) => [r.key, r]));
  const filed = new Set(tree.items.map((i) => keyOfItem(i.kind, i.itemId)));
  // A folder's conversations the person sees, in its order, and everything below it.
  const rowsIn = (folderId: string) =>
    itemsOf(tree, folderId).flatMap((i) => {
      const r = rowByKey.get(keyOfItem(i.kind, i.itemId));
      return r ? [r] : [];
    });
  const allIn = (folderId: string): R[] => [
    ...rowsIn(folderId),
    ...subfoldersOf(tree, folderId).flatMap((f) => allIn(f.id)),
  ];
  const loose = rows.filter((r) => !filed.has(r.key));

  const moveItem = (kind: WorkspaceFolderItemKind, itemId: string, folderId: string | null, position?: number) =>
    place.mutate({ kind, itemId, folderId, position }, { onError: failed });
  const moveFolder = (id: string, parentId: string | null, position?: number) =>
    update.mutate({ folderId: id, change: { parentId, position } }, { onError: failed });

  // Where a folder may go, for its menu: the top, or any folder that takes it whole.
  const placesFor = (folderId: string | null, item: boolean) => {
    const out: { id: string | null; name: string; depth: number }[] = [];
    const walk = (parentId: string | null, depth: number) => {
      for (const f of subfoldersOf(tree, parentId)) {
        if (item || (folderId && movesUnder(tree, folderId, f.id))) out.push({ id: f.id, name: f.name, depth });
        if (!folderId || !folderAndBelow(tree, folderId).has(f.id) || item) walk(f.id, depth + 1);
      }
    };
    walk(null, 0);
    return out;
  };

  const rowEntries = (r: R): MenuEntry[] => {
    const own = entries(r);
    const item = itemOf(r);
    if (!editable || !item || tree.folders.length === 0) return own;
    const now = tree.items.find((i) => i.kind === item.kind && i.itemId === item.itemId)?.folderId ?? null;
    return [
      ...own,
      { kind: "separator" },
      { kind: "header", label: t("lab.qg.moveItemTo") },
      ...placesFor(null, true).map(
        (p): MenuEntry => ({
          kind: "item",
          id: `qg-${p.id}`,
          label: `${"  ".repeat(p.depth)}${p.name}`,
          icon: "folder",
          disabled: now === p.id,
          run: () => moveItem(item.kind, item.itemId, p.id),
        }),
      ),
      {
        kind: "item",
        id: "qg-top",
        label: t("lab.qg.top"),
        icon: "close",
        disabled: now === null,
        run: () => moveItem(item.kind, item.itemId, null),
      },
    ];
  };

  const folderEntries = (f: WorkspaceFolder): MenuEntry[] => {
    if (!editable) return [];
    const places = placesFor(f.id, false).filter((p) => p.id !== f.parentId);
    return [
      { kind: "header", label: f.name },
      ...(holdsSubfolder(tree, f.id)
        ? ([
            {
              kind: "item",
              id: "sub",
              label: t("lab.qg.newSub"),
              icon: "folderPlus",
              run: () => setAsked({ mode: "new", parent: f }),
            },
          ] satisfies MenuEntry[])
        : []),
      ...(makesAgents(org) && newAgent
        ? ([
            {
              kind: "item",
              id: "agent",
              label: t("lab.qg.newAgentHere"),
              icon: "agent",
              run: () => newAgent.open({ onMade: (agentId) => moveItem("agent", agentId, f.id) }),
            },
          ] satisfies MenuEntry[])
        : []),
      ...(can(org, "create_channels")
        ? ([
            {
              kind: "item",
              id: "channel",
              label: t("lab.qg.newChannelHere"),
              icon: "channel",
              run: () => setChannelIn(f.id),
            },
          ] satisfies MenuEntry[])
        : []),
      { kind: "separator" },
      {
        kind: "item",
        id: "rename",
        label: t("lab.qg.rename"),
        icon: "edit",
        run: () => setAsked({ mode: "rename", folder: f }),
      },
      {
        kind: "item",
        id: "color",
        label: t("lab.qg.color"),
        icon: "fillColor",
        run: () => setAsked({ mode: "color", folder: f }),
      },
      { kind: "separator" },
      { kind: "header", label: t("lab.qg.moveTo") },
      ...(f.parentId
        ? ([
            { kind: "item", id: "to-top", label: t("lab.qg.top"), icon: "folder", run: () => moveFolder(f.id, null) },
          ] satisfies MenuEntry[])
        : []),
      ...places.map(
        (p): MenuEntry => ({
          kind: "item",
          id: `to-${p.id}`,
          label: `${"  ".repeat(p.depth)}${p.name}`,
          icon: "folder",
          run: () => moveFolder(f.id, p.id),
        }),
      ),
      { kind: "separator" },
      {
        kind: "item",
        id: "archive",
        label: t("lab.qg.archive"),
        icon: "archive",
        danger: true,
        run: () =>
          archive.mutate(f.id, {
            onSuccess: () => toast.show(t("lab.qg.archived", { name: f.name })),
            onError: failed,
          }),
      },
    ];
  };

  // ── Moved by hand (owners and administrators) ────────────────────────────────────────────────────────────────────
  const canDropOn = (target: Spot, h: Held): boolean => {
    if (target.key === "root") return true;
    if (target.key.startsWith("f:")) {
      const id = target.key.slice(2);
      const f = tree.folders.find((x) => x.id === id);
      if (!f) return false;
      if (h.what === "item") return true;
      if (target.how === "into") return movesUnder(tree, h.id, id);
      return h.id !== id && movesUnder(tree, h.id, f.parentId);
    }
    // A row: an item lands beside it, in the same folder; a folder lands in the row's folder.
    const folderId = folderOfKey(target.key);
    if (h.what === "item") return true;
    return movesUnder(tree, h.id, folderId);
  };
  const folderOfKey = (key: string) => {
    const [kind, ...rest] = key.split(":");
    const itemId = rest.join(":");
    return (
      tree.items.find((i) => i.itemId === itemId && (kind === "a" ? i.kind === "agent" : i.kind === "channel"))
        ?.folderId ?? null
    );
  };
  const drop = (target: Spot, h: Held) => {
    if (target.key === "root") {
      if (h.what === "item") moveItem(h.kind, h.itemId, null);
      else moveFolder(h.id, null);
      return;
    }
    if (target.key.startsWith("f:")) {
      const id = target.key.slice(2);
      const f = tree.folders.find((x) => x.id === id);
      if (!f) return;
      if (target.how === "into") {
        if (h.what === "item") moveItem(h.kind, h.itemId, id);
        else moveFolder(h.id, id);
        return;
      }
      if (h.what === "item") {
        moveItem(h.kind, h.itemId, f.parentId);
        return;
      }
      const siblings = subfoldersOf(tree, f.parentId).filter((x) => x.id !== h.id);
      const at = siblings.findIndex((x) => x.id === id);
      moveFolder(h.id, f.parentId, target.how === "before" ? at : at + 1);
      return;
    }
    const folderId = folderOfKey(target.key);
    if (h.what === "folder") {
      moveFolder(h.id, folderId);
      return;
    }
    if (!folderId) {
      moveItem(h.kind, h.itemId, null);
      return;
    }
    const heldKey = keyOfItem(h.kind, h.itemId);
    const siblings = itemsOf(tree, folderId).filter((i) => keyOfItem(i.kind, i.itemId) !== heldKey);
    const at = siblings.findIndex((i) => keyOfItem(i.kind, i.itemId) === target.key);
    moveItem(h.kind, h.itemId, folderId, at < 0 ? undefined : target.how === "before" ? at : at + 1);
  };
  const dragProps = (h: Held) =>
    editable
      ? {
          draggable: true,
          onDragStart: (e: DragEvent) => {
            e.stopPropagation();
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData(DRAG_TYPE, "1");
            setHeld(h);
          },
          onDragEnd: () => {
            setHeld(null);
            setSpot(null);
          },
        }
      : {};
  const dropProps = (key: string, kinds: "row" | "folder" | "root") =>
    editable
      ? {
          onDragOver: (e: DragEvent<HTMLElement>) => {
            if (!held || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
            const box = e.currentTarget.getBoundingClientRect();
            const y = (e.clientY - box.top) / box.height;
            const how: Spot["how"] =
              kinds === "root"
                ? "into"
                : kinds === "folder"
                  ? y < 0.25
                    ? "before"
                    : y > 0.75
                      ? "after"
                      : "into"
                  : y < 0.5
                    ? "before"
                    : "after";
            const next = { key, how };
            if (!canDropOn(next, held)) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = "move";
            if (spot?.key !== key || spot.how !== how) setSpot(next);
          },
          onDrop: (e: DragEvent) => {
            if (!held || !spot) return;
            e.preventDefault();
            e.stopPropagation();
            drop(spot, held);
            setHeld(null);
            setSpot(null);
          },
        }
      : {};
  const spotOf = (key: string) => (spot?.key === key ? spot.how : undefined);

  // ── Drawing ──────────────────────────────────────────────────────────────────────────────────────────────────────
  const rowOf = (r: R, depth: number) => {
    const item = itemOf(r);
    const dragging =
      held?.what === "item" && item && held.kind === item.kind && held.itemId === item.itemId ? true : undefined;
    return (
      <QgRowView
        key={r.key}
        row={r}
        depth={depth}
        // Every row drawn is one of `rows`: its own menu reads it as such.
        entries={rowEntries as (r: QgRow) => MenuEntry[]}
        onPrefetch={onPrefetch}
        drop={spotOf(r.key)}
        dragging={dragging}
        {...(item ? dragProps({ what: "item", ...item }) : {})}
        {...dropProps(r.key, "row")}
      />
    );
  };
  const folderOf = (f: WorkspaceFolder, depth: number): ReactNode => {
    const open = isOpen(partOf(f.id), true);
    const inside = allIn(f.id);
    const unread = inside.filter((r) => r.unread > 0);
    const bodyId = `qg-${f.id}`;
    const fKey = `f:${f.id}`;
    return (
      <li
        key={f.id}
        className="qg__folder"
        data-open={open || undefined}
        data-dragging={(held?.what === "folder" && held.id === f.id) || undefined}
      >
        <div
          className="qg__head"
          style={{ "--qg-depth": depth } as CSSProperties}
          data-drop={spotOf(fKey)}
          {...dragProps({ what: "folder", id: f.id })}
          {...dropProps(fKey, "folder")}
          {...entityMenu(() => folderEntries(f))}
        >
          <button
            type="button"
            className="qg__toggle"
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={() => toggle(partOf(f.id), true)}
          >
            <Icon name="chevronDown" size={14} className="qg__chevron" />
            {f.color && <span className="qg__color" style={{ background: f.color }} aria-hidden="true" />}
            <span className="qg__name">{f.name}</span>
            {!open && unread.length > 0 && (
              <span
                className={cx("qg__dot", unread.some((r) => r.calls) && "qg__dot--calls")}
                role="img"
                aria-label={t("lab.qg.unread")}
              />
            )}
            <span className="qg__count" aria-hidden="true">
              {inside.length}
            </span>
            <span className="ac-visually-hidden">{t("lab.qg.count", { count: inside.length })}</span>
          </button>
          {editable && (
            <button
              type="button"
              className="qg__more"
              aria-label={t("lab.qg.options", { name: f.name })}
              title={t("lab.qg.options", { name: f.name })}
              onClick={(e) => {
                const box = e.currentTarget.getBoundingClientRect();
                openContextMenu(box.left, box.bottom + 4, folderEntries(f), undefined, e.currentTarget);
              }}
            >
              <Icon name="more" size={16} />
            </button>
          )}
        </div>
        {open && (
          <ul id={bodyId} className="qg__list">
            {rowsIn(f.id).map((r) => rowOf(r, depth + 1))}
            {subfoldersOf(tree, f.id).map((sub) => folderOf(sub, depth + 1))}
            {inside.length === 0 && subfoldersOf(tree, f.id).length === 0 && (
              <li className="qg__empty" style={{ "--qg-depth": depth + 1 } as CSSProperties}>
                {t("lab.qg.empty")}
              </li>
            )}
          </ul>
        )}
      </li>
    );
  };

  const rootOpen = isOpen(ROOT, true);
  return (
    <section className="qg" aria-label={t("lab.qg.tree")} data-holding={held ? held.what : undefined}>
      <div
        className="qg__head qg__head--root"
        style={{ "--qg-depth": 0 } as CSSProperties}
        data-drop={spotOf("root")}
        {...dropProps("root", "root")}
      >
        <button
          type="button"
          className="qg__toggle"
          aria-expanded={rootOpen}
          aria-controls="qg-root"
          onClick={() => toggle(ROOT, true)}
        >
          <Icon name="chevronDown" size={14} className="qg__chevron" />
          <span className="qg__name">{org.name}</span>
          {!rootOpen && rows.some((r) => r.unread > 0) && (
            <span
              className={cx("qg__dot", rows.some((r) => r.unread > 0 && r.calls) && "qg__dot--calls")}
              role="img"
              aria-label={t("lab.qg.unread")}
            />
          )}
          <span className="qg__count" aria-hidden="true">
            {rows.length}
          </span>
          <span className="ac-visually-hidden">{t("lab.qg.count", { count: rows.length })}</span>
        </button>
        {editable && (
          <button
            type="button"
            className="qg__more"
            aria-label={t("lab.qg.newFolder")}
            title={t("lab.qg.newFolder")}
            onClick={() => setAsked({ mode: "new", parent: null })}
          >
            <Icon name="folderPlus" size={16} />
          </button>
        )}
      </div>
      {rootOpen && (
        <ul id="qg-root" className="qg__list" data-open={rootOpen || undefined}>
          {loose.map((r) => rowOf(r, 1))}
          {subfoldersOf(tree, null).map((f) => folderOf(f, 1))}
        </ul>
      )}
      {asked && (
        <QgDialog
          asked={asked}
          busy={create.isPending || update.isPending}
          onClose={() => setAsked(null)}
          onSave={(name, color) => {
            const done = { onSuccess: () => setAsked(null), onError: failed };
            if (asked.mode === "new") create.mutate({ name, color, parentId: asked.parent?.id ?? null }, done);
            else update.mutate({ folderId: asked.folder.id, change: { name, color } }, done);
          }}
        />
      )}
      {channelIn && (
        <Suspense fallback={null}>
          <LazyNewChannelDialog
            open
            onOpenChange={(open) => !open && setChannelIn(null)}
            onCreated={(channel) => moveItem("channel", channel.id, channelIn)}
          />
        </Suspense>
      )}
    </section>
  );
}

/** A conversation in the tree: its face, its name, a dot while something waits in it. */
function QgRowView({
  row: r,
  depth,
  entries,
  onPrefetch,
  drop,
  dragging,
  ...hand
}: {
  row: QgRow;
  depth: number;
  entries: (r: QgRow) => MenuEntry[];
  onPrefetch: (channelId: string) => void;
  drop?: Spot["how"];
  dragging?: true;
  draggable?: boolean;
  onDragStart?: (e: DragEvent) => void;
  onDragEnd?: () => void;
  onDragOver?: (e: DragEvent<HTMLElement>) => void;
  onDrop?: (e: DragEvent) => void;
}) {
  const { org } = useOrg();
  const common = {
    className: "qg__row",
    "data-unread": r.unread > 0 || undefined,
    draggable: hand.draggable ? true : undefined,
    onMouseEnter: () => r.channelId && onPrefetch(r.channelId),
    onFocus: () => r.channelId && onPrefetch(r.channelId),
    onClick: () => r.channelId && markOpen(r.channelId),
    ...entityMenu(() => entries(r)),
  };
  const face = r.agent ? (
    <AgentAvatar agentId={r.agent.id} name={r.name} size="xs" />
  ) : r.member ? (
    <Avatar name={r.name} size="xs" imageUrl={r.member.image} />
  ) : (
    <Icon name="channel" size={14} className="qg__hash" />
  );
  const body = (
    <>
      <span className="qg__face">{face}</span>
      <span className="qg__row-name">{r.name}</span>
      {r.unread > 0 && <span className={cx("qg__dot", r.calls && "qg__dot--calls")} aria-hidden="true" />}
    </>
  );
  return (
    <li
      className="qg__item"
      data-row-key={r.key}
      data-drop={drop}
      data-dragging={dragging}
      style={{ "--qg-depth": depth } as CSSProperties}
      onDragStart={hand.onDragStart}
      onDragEnd={hand.onDragEnd}
      onDragOver={hand.onDragOver}
      onDrop={hand.onDrop}
    >
      {r.agent ? (
        <Link {...common} to="/org/$orgId/dm/agent/$agentId" params={{ orgId: org.id, agentId: r.agent.id }}>
          {body}
        </Link>
      ) : r.member ? (
        <Link {...common} to="/org/$orgId/dm/person/$userId" params={{ orgId: org.id, userId: r.member.userId }}>
          {body}
        </Link>
      ) : (
        <Link {...common} to="/org/$orgId/c/$channelId" params={{ orgId: org.id, channelId: r.channelId ?? "" }}>
          {body}
        </Link>
      )}
    </li>
  );
}

/** A new folder, a new name or a new color: one small dialog. */
function QgDialog({
  asked,
  busy,
  onClose,
  onSave,
}: {
  asked: Asked;
  busy: boolean;
  onClose: () => void;
  onSave: (name: string, color: string | null) => void;
}) {
  const { t } = useTranslation();
  const folder = asked.mode === "new" ? null : asked.folder;
  const [name, setName] = useState(folder?.name ?? "");
  const [color, setColor] = useState<string | null>(folder?.color ?? null);
  const title =
    asked.mode === "rename"
      ? t("lab.qg.renameTitle", { name: asked.folder.name })
      : asked.mode === "color"
        ? t("lab.qg.colorTitle", { name: asked.folder.name })
        : asked.parent
          ? t("lab.qg.newSubTitle", { name: asked.parent.name })
          : t("lab.qg.newTitle");
  const showsName = asked.mode !== "color";
  const showsColor = asked.mode !== "rename";
  const clean = name.trim();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title={title} closeLabel={t("common.close")} width={400}>
      <form
        style={{ display: "contents" }}
        onSubmit={(e) => {
          e.preventDefault();
          if (clean) onSave(clean, color);
        }}
      >
        <DialogBody className="qg-dialog">
          {showsName && (
            <Field label={t("lab.qg.name")} id="qg-name">
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={WORKSPACE_FOLDER_NAME_MAX}
                autoComplete="off"
                autoFocus
                placeholder={t("lab.qg.placeholder")}
              />
            </Field>
          )}
          {showsColor && (
            <fieldset className="qg-dialog__colors">
              <legend className="ac-field__label">{t("lab.qg.color")}</legend>
              <div className="qg-dialog__swatches">
                <button
                  type="button"
                  className="qg-dialog__swatch qg-dialog__swatch--none"
                  aria-pressed={color === null}
                  aria-label={t("lab.qg.noColor")}
                  title={t("lab.qg.noColor")}
                  onClick={() => setColor(null)}
                />
                {QG_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className="qg-dialog__swatch"
                    style={{ background: c }}
                    aria-pressed={color === c}
                    aria-label={c}
                    title={c}
                    onClick={() => setColor(c)}
                  />
                ))}
              </div>
            </fieldset>
          )}
        </DialogBody>
        <DialogFooter bar>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button type="submit" variant="primary" disabled={!clean || busy}>
            {asked.mode === "new" ? t("lab.qg.create") : t("lab.qg.save")}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

/** "Nova pasta" from the sidebar's "+": a QG on the workspace's own level, the tree's first one too. */
export function QgNewFolder({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const create = useCreateWorkspaceFolder(org.id);
  return (
    <QgDialog
      asked={{ mode: "new", parent: null }}
      busy={create.isPending}
      onClose={onClose}
      onSave={(name, color) =>
        create.mutate(
          { name, color, parentId: null },
          {
            onSuccess: onClose,
            onError: (e) => toast.show(t("lab.qg.failed", { reason: errorText(t, e) }), "error"),
          },
        )
      }
    />
  );
}
