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
import { kindsLine } from "@contobot/client/lib/import/flow";
import { can } from "@contobot/client/lib/permissions";
import { useQuery } from "@tanstack/react-query";
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, Platform, StyleSheet, View } from "react-native";
import { appHeaders, readCookie } from "@/lib/auth";
import { useOrg } from "@/providers/org";
import { Button, GroupedFooter, GroupedHeader, GroupedList, GroupedRow, type IconName, useToast } from "@/ui";
import { Note } from "../ai/parts";
import { useColors } from "../shared/hooks";
import { errorHaptic, successHaptic } from "../shared/parts";
import { exportFileName } from "./logic";
import { Gap, SettingsPage } from "./parts";

const PART_ICON: Record<ExportPart, IconName> = {
  skill: "sparkle",
  channel: "hash",
  routine: "routines",
  note: "book",
};

/** The bundle written to the cache and handed to the system's share sheet, under the export's usual name. */
async function shareBundle(bundle: MigrationBundle) {
  if (!(await Sharing.isAvailableAsync())) throw new Error("sharing unavailable");
  const name = exportFileName(new Date());
  const dir = new Directory(Paths.cache, "export");
  dir.create({ intermediates: true, idempotent: true });
  const file = new File(dir, name);
  if (file.exists) file.delete();
  file.create();
  file.write(JSON.stringify(bundle));
  successHaptic();
  // On iOS the name already carries the extension; a MIME type there would add a second one.
  await Sharing.shareAsync(
    file.uri,
    Platform.OS === "android" ? { mimeType: "application/json", dialogTitle: name } : {},
  );
}

/** The Drive's zip, downloaded to the cache (never held in memory) and handed to the share sheet. */
async function shareDrive(url: string) {
  if (!(await Sharing.isAvailableAsync())) throw new Error("sharing unavailable");
  const name = `dougbot-drive-${new Date().toISOString().slice(0, 10)}.zip`;
  const dir = new Directory(Paths.cache, "export");
  dir.create({ intermediates: true, idempotent: true });
  const file = new File(dir, name);
  if (file.exists) file.delete();
  const done = await File.downloadFileAsync(url, file, {
    headers: appHeaders(await readCookie()),
    idempotent: true,
  });
  successHaptic();
  await Sharing.shareAsync(
    done.uri,
    Platform.OS === "android" ? { mimeType: "application/zip", dialogTitle: name } : {},
  );
}

/**
 * What goes in the file, chosen before it is made: the kinds of thing and the agents, everything checked to start
 * with. The Drive's files are asked for apart, off to start with: they come as a second file, a zip. The page says
 * what the file will hold as it stands.
 */
export function ExportScreen() {
  const { t, i18n } = useTranslation();
  const c = useColors();
  const api = useApi();
  const toast = useToast();
  const { orgId, org } = useOrg();
  const allowed = can(org, "manage_agents");
  const [choice, setChoice] = useState<ExportChoice>(EVERYTHING);
  const [sharing, setSharing] = useState(false);
  // Read as the screen opens and dropped with it: the file is what the workspace holds now.
  const query = useQuery({
    queryKey: ["org", orgId, "export"],
    queryFn: () => api.imports.exportBundle(orgId),
    enabled: allowed,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    retry: false,
  });
  const [drive, setDrive] = useState(false);
  const files = useQuery({
    queryKey: ["org", orgId, "export", "drive"],
    queryFn: () => api.imports.driveExportSummary(orgId),
    enabled: allowed,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    retry: false,
  }).data;
  const bundle = query.data;
  const chosen = bundle ? chooseExport(bundle, choice) : undefined;

  const share = async () => {
    if (!chosen || sharing) return;
    setSharing(true);
    try {
      // One sheet after the other: the second opens once the first is closed.
      if (!emptyExport(chosen)) await shareBundle(chosen);
      if (drive) await shareDrive(api.imports.driveExportUrl(orgId));
    } catch {
      errorHaptic();
      toast({ title: t("mobile.settings.import.failed"), icon: "x" });
    } finally {
      setSharing(false);
    }
  };

  return (
    <SettingsPage
      title={t("settings.import.chooseTitle")}
      bottom={
        chosen ? (
          <Button
            variant="primary"
            wide
            label={sharing ? t("mobile.settings.import.preparing") : t("settings.import.download")}
            loading={sharing}
            disabled={sharing || (emptyExport(chosen) && !drive)}
            onPress={() => void share()}
          />
        ) : undefined
      }
    >
      {!allowed ? (
        <View style={styles.note}>
          <Note icon="lock">{t("settings.readOnly")}</Note>
        </View>
      ) : bundle && chosen ? (
        <>
          <Gap />
          <GroupedList>
            {EXPORT_PARTS.map((part) => {
              // What the kind would bring, also while it is off.
              const parts = new Set(choice.parts);
              parts.delete(part);
              return (
                <GroupedRow
                  key={part}
                  icon={PART_ICON[part]}
                  label={t(`onboarding.import.groups.${part}`)}
                  value={String(exportCount(chooseExport(bundle, { ...choice, parts }), part))}
                  toggle={!choice.parts.has(part)}
                  onPress={() => setChoice({ ...choice, parts: toggled(choice.parts, part) })}
                />
              );
            })}
          </GroupedList>
          <GroupedFooter>{t("settings.import.chooseHint")}</GroupedFooter>
          {files ? (
            <>
              <Gap />
              <GroupedList>
                <GroupedRow
                  icon="folder"
                  label={t("settings.import.driveFiles")}
                  sub={t(files.tooLarge ? "settings.import.driveTooLarge" : "settings.import.driveLine", {
                    size: formatBytes(i18n.language, files.bytes),
                  })}
                  subLines={0}
                  value={String(files.files)}
                  toggle={drive}
                  disabled={files.tooLarge || files.files === 0}
                  onPress={() => setDrive(!drive)}
                />
              </GroupedList>
            </>
          ) : null}
          {bundle.agents.length > 0 ? (
            <>
              <GroupedHeader>{t("onboarding.import.groups.agent")}</GroupedHeader>
              <GroupedList>
                {bundle.agents.map((a) => (
                  <GroupedRow
                    key={a.key}
                    label={a.name}
                    labelLines={0}
                    sub={kindsLine(t, (kind) =>
                      kind === "skill" || kind === "routine" || kind === "note" ? ownCount(bundle, a.key, kind) : 0,
                    )}
                    subLines={0}
                    checked={!choice.agents.has(a.key)}
                    onPress={() => setChoice({ ...choice, agents: toggled(choice.agents, a.key) })}
                  />
                ))}
              </GroupedList>
            </>
          ) : null}
          <GroupedFooter>
            {[kindsLine(t, (kind) => exportCount(chosen, kind)), t("settings.import.neverLine")]
              .filter(Boolean)
              .join("\n")}
          </GroupedFooter>
        </>
      ) : query.isError ? (
        <>
          <Gap />
          <GroupedList>
            <GroupedRow icon="redo" label={t("common.retry")} onPress={() => void query.refetch()} />
          </GroupedList>
          <GroupedFooter>{t("common.loadFailed")}</GroupedFooter>
        </>
      ) : (
        <ActivityIndicator color={c.muted} style={styles.loading} />
      )}
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  note: { paddingHorizontal: 16, paddingTop: 12 },
  loading: { marginTop: 32 },
});
