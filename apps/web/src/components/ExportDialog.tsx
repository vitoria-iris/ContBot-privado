import { type MigrationBundle, useApi } from "@contobot/client";
import {
  chooseExport,
  EVERYTHING,
  EXPORT_PARTS,
  type ExportChoice,
  type ExportPart,
  emptyExport,
  exportCount,
  ownCount,
  toggled,
} from "@contobot/client/lib/export-choice";
import { formatBytes } from "@contobot/client/lib/files";
import {
  Button,
  Checkbox,
  CountChip,
  Dialog,
  DialogBody,
  DialogFooter,
  Icon,
  type IconName,
  normalizeAppearance,
  Spinner,
} from "@contobot/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { kindsLine } from "@/lib/import-flow";
import { saveBundle, saveDrive } from "@/lib/workspace-export";
import "./import-flow.css";

const PART_ICON: Record<ExportPart, IconName> = {
  skill: "bulb",
  channel: "channel",
  routine: "routines",
  note: "book",
};

/**
 * What goes in the file, chosen before it is made: the kinds of thing and the agents, everything checked to start
 * with. The Drive's files are asked for apart, off to start with: they come as a second file, a zip. The footer says
 * what the file will hold as it stands.
 */
export function ExportDialog({ orgId, onClose }: { orgId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const api = useApi();
  const [choice, setChoice] = useState<ExportChoice>(EVERYTHING);
  // Read as the dialog opens and dropped with it: the file is what the workspace holds now.
  const query = useQuery({
    queryKey: ["org", orgId, "export"],
    queryFn: () => api.imports.exportBundle(orgId),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    retry: false,
  });
  const [drive, setDrive] = useState(false);
  const files = useQuery({
    queryKey: ["org", orgId, "export", "drive"],
    queryFn: () => api.imports.driveExportSummary(orgId),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    retry: false,
  }).data;
  const bundle = query.data;
  const chosen = bundle ? chooseExport(bundle, choice) : undefined;

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("settings.import.chooseTitle")}
      closeLabel={t("common.close")}
      width={520}
    >
      <DialogBody>
        {bundle ? (
          <>
            <Choices bundle={bundle} choice={choice} onChange={setChoice} />
            {files && <DriveChoice summary={files} checked={drive} onChange={setDrive} />}
          </>
        ) : query.isError ? (
          <div role="alert">
            <p className="imp-note">{t("common.loadFailed")}</p>
            <Button size="sm" onClick={() => void query.refetch()}>
              {t("common.retry")}
            </Button>
          </div>
        ) : (
          <Spinner />
        )}
      </DialogBody>
      <DialogFooter note={chosen ? kindsLine(t, (kind) => exportCount(chosen, kind)) : undefined}>
        <Button
          variant="primary"
          icon="download"
          disabled={!chosen || (emptyExport(chosen) && !drive)}
          onClick={() => {
            if (!chosen) return;
            const file = !emptyExport(chosen);
            if (file) saveBundle(chosen);
            if (drive) saveDrive(api, orgId, file);
            onClose();
          }}
        >
          {t("settings.import.download")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/** The Drive's files, all the person sees there, whatever agents are chosen. */
function DriveChoice({
  summary,
  checked,
  onChange,
}: {
  summary: { files: number; bytes: number; tooLarge: boolean };
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const size = formatBytes(i18n.language, summary.bytes);
  return (
    <div className="imp-group">
      <ul className="imp-rows">
        <li className="imp-row">
          <Checkbox
            id="export-drive"
            checked={checked}
            disabled={summary.tooLarge || summary.files === 0}
            onCheckedChange={(on) => onChange(on === true)}
          />
          <span className="imp-row__lead">
            <Icon name="folder" size={16} />
          </span>
          <label htmlFor="export-drive" className="imp-row__text">
            <span className="imp-row__title">{t("settings.import.driveFiles")}</span>
            <span className="imp-row__line">
              {t(summary.tooLarge ? "settings.import.driveTooLarge" : "settings.import.driveLine", { size })}
            </span>
          </label>
          <CountChip size="sm">{summary.files}</CountChip>
        </li>
      </ul>
    </div>
  );
}

function Choices({
  bundle,
  choice,
  onChange,
}: {
  bundle: MigrationBundle;
  choice: ExportChoice;
  onChange: (choice: ExportChoice) => void;
}) {
  const { t } = useTranslation();
  const picked = bundle.agents.filter((a) => !choice.agents.has(a.key)).length;
  const all = picked === bundle.agents.length;
  return (
    <>
      <p className="imp-note">{t("settings.import.chooseHint")}</p>
      <div className="imp-group">
        <ul className="imp-rows">
          {EXPORT_PARTS.map((part) => {
            const id = `export-part-${part}`;
            // What the kind would bring, also while it is unchecked.
            const parts = new Set(choice.parts);
            parts.delete(part);
            return (
              <li key={part} className="imp-row">
                <Checkbox
                  id={id}
                  checked={!choice.parts.has(part)}
                  onCheckedChange={() => onChange({ ...choice, parts: toggled(choice.parts, part) })}
                />
                <span className="imp-row__lead">
                  <Icon name={PART_ICON[part]} size={16} />
                </span>
                <label htmlFor={id} className="imp-row__text">
                  <span className="imp-row__title">{t(`onboarding.import.groups.${part}`)}</span>
                </label>
                <CountChip size="sm">{exportCount(chooseExport(bundle, { ...choice, parts }), part)}</CountChip>
              </li>
            );
          })}
        </ul>
      </div>
      {bundle.agents.length > 0 && (
        <section className="imp-group" aria-labelledby="export-agents">
          <div className="imp-group__head">
            <Checkbox
              checked={picked === 0 ? false : all ? true : "indeterminate"}
              onCheckedChange={(on) =>
                onChange({ ...choice, agents: new Set(on ? [] : bundle.agents.map((a) => a.key)) })
              }
              aria-label={t("onboarding.import.groups.agent")}
            />
            <h3 id="export-agents" className="imp-group__title">
              {t("onboarding.import.groups.agent")}
            </h3>
            <CountChip size="sm">{bundle.agents.length}</CountChip>
          </div>
          <ul className="imp-rows">
            {bundle.agents.map((a) => {
              const id = `export-agent-${a.key}`;
              const own = kindsLine(t, (kind) =>
                kind === "skill" || kind === "routine" || kind === "note" ? ownCount(bundle, a.key, kind) : 0,
              );
              return (
                <li key={a.key} className="imp-row">
                  <Checkbox
                    id={id}
                    checked={!choice.agents.has(a.key)}
                    onCheckedChange={() => onChange({ ...choice, agents: toggled(choice.agents, a.key) })}
                  />
                  <span className="imp-row__lead">
                    <AgentAvatar name={a.name} appearance={normalizeAppearance(a.appearance)} size="sm" />
                  </span>
                  <label htmlFor={id} className="imp-row__text">
                    <span className="imp-row__title">{a.role ? `${a.name} · ${a.role}` : a.name}</span>
                    {own && <span className="imp-row__line">{own}</span>}
                  </label>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </>
  );
}
