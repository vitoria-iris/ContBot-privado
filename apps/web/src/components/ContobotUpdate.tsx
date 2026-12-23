import { useAutoUpdate } from "@contobot/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { inDesktopApp, thisMac } from "@/lib/desktop-env";
import { ServerUpdateButton, UpdateFootButton } from "./ServerUpdate";

/**
 * How often the page asks the app. The app looks at GitHub at most once a day and answers from that look between
 * (github-update.ts), so asking is cheap; while it builds, it is asked often so "Atualizando… 42%" moves and ends with the build.
 */
const ASK_EVERY_MS = 30 * 60_000;
const ASK_WHILE_BUILDING_MS = 5_000;
const KEY = ["desktop", "contobotUpdate"] as const;

/**
 * At the sidebar's foot: the desktop app's own update when GitHub's main has a newer ContoBot it can update to (a press
 * starts it, its dialog says what changes and asks first), else the server's (ServerUpdate.tsx). Never both: they say
 * the same words, and the app's update brings its server along.
 */
export function SidebarUpdateButton({ className, iconOnly = false }: { className?: string; iconOnly?: boolean }) {
  const { t } = useTranslation();
  const queries = useQueryClient();
  // The server's daily update, handed to the app so it updates itself at the same hour (doug-0174).
  const schedule = useAutoUpdate().data;
  const daily = schedule ? { on: schedule.on, at: schedule.at } : undefined;
  const answer = useQuery({
    queryKey: [...KEY, daily?.on, daily?.at],
    queryFn: () => thisMac.contobotUpdate(daily),
    enabled: inDesktopApp(),
    refetchInterval: (q) => (q.state.data?.busy ? ASK_WHILE_BUILDING_MS : ASK_EVERY_MS),
    retry: false,
  }).data;
  const version = answer?.update?.version;
  if (!version) return <ServerUpdateButton className={className} iconOnly={iconOnly} />;
  return (
    <UpdateFootButton
      iconOnly={iconOnly}
      busy={answer.busy}
      percent={typeof answer.progress === "number" ? answer.progress : null}
      hint={t("contobotUpdate.title", { version })}
      className={className}
      onClick={() => {
        void thisMac
          .installContobotUpdate()
          .catch(() => {})
          .finally(() => void queries.invalidateQueries({ queryKey: KEY }));
      }}
    />
  );
}
