import type { ApiClient, MigrationBundle } from "@contobot/client";
import { fileSaver } from "@/components/artifacts/fileSaver";

const fileName = () => `dougbot-${new Date().toISOString().slice(0, 10)}.json`;

/** Downloads the workspace as a file: its agents, skills, routines and shared memory, never conversations or files. */
export const saveExport = (api: ApiClient, orgId: string) => fileSaver.save(api.imports.exportUrl(orgId), fileName());

/** Saves a bundle already cut to what the person chose (`ExportDialog`), as the same file. */
export function saveBundle(bundle: MigrationBundle) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(bundle)], { type: "application/json" }));
  fileSaver.save(url, fileName());
  // The click only starts the download: the address stays for a moment.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
