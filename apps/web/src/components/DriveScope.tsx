import type { DriveScopeFolder } from "@contobot/client";
import { useGoogleDriveFolders, useGoogleDriveScope, useSetDriveScope } from "@contobot/client";
import { errorText } from "@contobot/client/lib/errors";
import { Alert, Button, Checkbox, Dialog, DialogBody, DialogFooter, SearchField, Segmented } from "@contobot/ui";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import "./drive-scope.css";

/*
 * Which folders of a Google Drive account agents reach: the whole Drive, or folders ticked on a tree of My Drive
 * (a ticked folder takes its subfolders; a folder with something ticked inside shows partly ticked). Shown where
 * connecting ends and from the connection's menu. The server enforces it; this only chooses.
 */

const MAX_FOLDERS = 50;

type Picked = Map<string, DriveScopeFolder>;

/** The choice being made for a connection, started from what is saved. */
export function useDriveScopeDraft(connectionId: string, enabled = true) {
  const { org } = useOrg();
  const saved = useGoogleDriveScope(org.id, connectionId, enabled);
  const set = useSetDriveScope(org.id, connectionId);
  const [mode, setMode] = useState<"all" | "folders">("all");
  const [picked, setPicked] = useState<Picked>(new Map());
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (!saved.data || touched) return;
    setMode(saved.data.length > 0 ? "folders" : "all");
    setPicked(new Map(saved.data.map((f) => [f.id, f])));
  }, [saved.data, touched]);
  const valid = mode === "all" || (picked.size > 0 && picked.size <= MAX_FOLDERS);
  return {
    connectionId,
    saved,
    mode,
    picked,
    valid,
    saving: set.isPending,
    error: set.error,
    setMode: (next: "all" | "folders") => {
      setTouched(true);
      setMode(next);
    },
    setPicked: (next: Picked) => {
      setTouched(true);
      setPicked(next);
    },
    /** Saves what changed; false when it couldn't (the error is shown with the fields). */
    save: async () => {
      if (!touched) return true;
      if (!valid) return false;
      try {
        await set.mutateAsync(mode === "all" ? null : [...picked.keys()]);
        setTouched(false);
        return true;
      } catch {
        return false;
      }
    },
  };
}

type Draft = ReturnType<typeof useDriveScopeDraft>;

export function DriveScopeFields({
  draft,
  titled = true,
}: {
  draft: Draft;
  /** Off where the surface's own title already says it: the legend stays for a screen reader. */
  titled?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);
  if (draft.saved.isError) return <Alert>{errorText(t, draft.saved.error, i18n.language)}</Alert>;
  return (
    <fieldset className="drive-scope" disabled={draft.saving}>
      <legend className={titled ? "drive-scope__title" : "ac-visually-hidden"}>
        {t("connectors.driveScope.title")}
      </legend>
      {draft.saved.isPending ? (
        <LoadingList count={2} />
      ) : (
        <>
          <Segmented<"all" | "folders">
            label={t("connectors.driveScope.title")}
            value={draft.mode}
            onValueChange={draft.setMode}
            options={[
              { value: "all", label: t("connectors.driveScope.all") },
              { value: "folders", label: t("connectors.driveScope.some") },
            ]}
          />
          {draft.mode === "folders" && (
            <>
              <SearchField
                size="sm"
                aria-label={t("connectors.driveScope.search")}
                placeholder={t("connectors.driveScope.search")}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onClear={() => setQuery("")}
                clearLabel={t("connectors.driveScope.clearSearch")}
              />
              <div className="drive-scope__tree">
                <Folders draft={draft} search={search} />
              </div>
              <p className="small muted drive-scope__note" role="status">
                {draft.picked.size === 0
                  ? t("connectors.driveScope.pickOne")
                  : draft.picked.size > MAX_FOLDERS
                    ? t("connectors.driveScope.tooMany", { max: MAX_FOLDERS })
                    : t("connectors.driveScope.chosen", { count: draft.picked.size })}
              </p>
              {draft.picked.size > 0 && (
                <p className="small drive-scope__note">{[...draft.picked.values()].map((f) => f.name).join(", ")}</p>
              )}
            </>
          )}
          {draft.error && <Alert>{errorText(t, draft.error, i18n.language)}</Alert>}
        </>
      )}
    </fieldset>
  );
}

/** One level of the tree (the top of My Drive, or inside `parent`), or a search's matches. */
function Folders({
  draft,
  parent,
  above = [],
  search = "",
}: {
  draft: Draft;
  parent?: string;
  /** The folders above this level, nearest first. */
  above?: string[];
  search?: string;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const list = useGoogleDriveFolders(org.id, draft.connectionId, search ? { query: search } : { parent });
  if (list.isPending) return <LoadingList count={2} />;
  if (list.isError) {
    return (
      <Alert>
        {errorText(t, list.error, i18n.language)}{" "}
        <Button size="sm" onClick={() => void list.refetch()}>
          {t("common.retry")}
        </Button>
      </Alert>
    );
  }
  return (
    <>
      {list.data.folders.length === 0 ? (
        <p className="small muted drive-scope__note">
          {t(search ? "connectors.driveScope.noMatch" : "connectors.driveScope.empty")}
        </p>
      ) : (
        <ul className="drive-scope__list">
          {list.data.folders.map((f) => (
            <Folder
              key={f.id}
              draft={draft}
              folder={{ id: f.id, name: f.name, ancestorIds: f.ancestorIds ?? above }}
              path={search ? f.path : undefined}
              flat={Boolean(search)}
            />
          ))}
        </ul>
      )}
      {list.data.truncated && <p className="small muted drive-scope__note">{t("connectors.driveScope.truncated")}</p>}
    </>
  );
}

function Folder({
  draft,
  folder,
  path,
  flat,
}: {
  draft: Draft;
  folder: DriveScopeFolder;
  path?: string;
  /** A search's match: no tree under it. */
  flat: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const covered = folder.ancestorIds.some((a) => draft.picked.has(a));
  const chosen = draft.picked.has(folder.id);
  const partly = !chosen && !covered && [...draft.picked.values()].some((f) => f.ancestorIds.includes(folder.id));
  const id = `drive-folder-${folder.id}`;
  const toggle = (on: boolean) => {
    const next = new Map(draft.picked);
    if (on) {
      // What is inside it is taken along, so it no longer needs its own tick.
      for (const f of next.values()) if (f.ancestorIds.includes(folder.id)) next.delete(f.id);
      next.set(folder.id, folder);
    } else next.delete(folder.id);
    draft.setPicked(next);
  };
  return (
    <li>
      <div className="drive-scope__row">
        {!flat && (
          <Button
            size="sm"
            variant="ghost"
            iconOnly
            icon={open ? "chevronDown" : "chevronRight"}
            aria-expanded={open}
            aria-label={t(open ? "connectors.driveScope.collapse" : "connectors.driveScope.expand", {
              name: folder.name,
            })}
            onClick={() => setOpen(!open)}
          />
        )}
        <Checkbox
          id={id}
          checked={chosen || covered ? true : partly ? "indeterminate" : false}
          disabled={covered}
          onCheckedChange={toggle}
        />
        <label htmlFor={id} className="drive-scope__name">
          <span>{folder.name}</span>
          {path && <span className="small muted">{path}</span>}
        </label>
      </div>
      {open && !flat && (
        <div className="drive-scope__inside">
          <Folders draft={draft} parent={folder.id} above={[folder.id, ...folder.ancestorIds]} />
        </div>
      )}
    </li>
  );
}

/** Whether a connection is a Google account that reaches Drive. */
export const hasDriveAccess = (item: { def?: { id: string } | null; grantedBundles?: string[] | null }) =>
  item.def?.id === "google-workspace" &&
  (item.grantedBundles?.some((b) => b === "drive" || b === "drive_file") ?? true);

/** "Pastas do Drive" from the connection's menu. */
export function DriveScopeDialog({ connectionId, onClose }: { connectionId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const draft = useDriveScopeDraft(connectionId);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("connectors.driveScope.title")}
      closeLabel={t("common.close")}
      width={560}
    >
      <DialogBody>
        <DriveScopeFields draft={draft} titled={false} />
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button
          variant="primary"
          disabled={!draft.saved.data || !draft.valid}
          loading={draft.saving}
          onClick={async () => {
            if (await draft.save()) {
              toast.show(t("connectors.driveScope.saved"));
              onClose();
            }
          }}
        >
          {t("common.save")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/** The connection's line: how much of the Drive agents reach. */
export function DriveScopeLine({ connectionId }: { connectionId: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const saved = useGoogleDriveScope(org.id, connectionId);
  if (!saved.data) return null;
  return saved.data.length === 0
    ? t("connectors.driveScope.lineAll")
    : t("connectors.driveScope.lineSome", { count: saved.data.length });
}
