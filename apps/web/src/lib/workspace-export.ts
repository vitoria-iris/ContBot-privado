import type { ApiClient, MigrationBundle } from "@contobot/client";
import { fileSaver, SAVE_GAP_MS } from "@/components/artifacts/fileSaver";

const fileName = () => `dougbot-${new Date().toISOString().slice(0, 10)}.json`;

/** Downloads the workspace as a file: its agents, skills, routines and shared memory, never conversations. The Drive's files are apart (`saveDrive`). */
export const saveExport = (api: ApiClient, orgId: string) => fileSaver.save(api.imports.exportUrl(orgId), fileName());

/** Saves a bundle already cut to what the person chose (`ExportDialog`), as the same file. */
export function saveBundle(bundle: MigrationBundle) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(bundle)], { type: "application/json" }));
  fileSaver.save(url, fileName());
  // The click only starts the download: the address stays for a moment.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The Drive's files, the zip the server streams; after the workspace's file, when both were chosen. */
export function saveDrive(api: ApiClient, orgId: string, afterFile: boolean) {
  const save = () => fileSaver.save(api.imports.driveExportUrl(orgId), `dougbot-drive-${fileName().slice(8, -5)}.zip`);
  if (afterFile) setTimeout(save, SAVE_GAP_MS);
  else save();
}
