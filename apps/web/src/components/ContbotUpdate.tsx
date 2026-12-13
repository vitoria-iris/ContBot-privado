import { Button } from "@dougbot/ui";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { inDesktopApp, thisMac } from "@/lib/desktop-env";

/** How often the page asks the app; the app asks GitHub at most every 30 minutes and answers from memory between. */
const ASK_EVERY_MS = 5 * 60_000;

/**
 * At the sidebar's foot, where the server's own update shows: a newer ContBot on GitHub's main that this app can
 * update to. A press starts the app's update, whose own dialog says what changes and asks first. Nothing outside the
 * desktop app, nor in an app too old to answer.
 */
export function ContbotUpdateButton({ className, iconOnly = false }: { className?: string; iconOnly?: boolean }) {
  const { t } = useTranslation();
  const answer = useQuery({
    queryKey: ["desktop", "contbotUpdate"],
    queryFn: () => thisMac.contbotUpdate(),
    enabled: inDesktopApp(),
    refetchInterval: ASK_EVERY_MS,
    retry: false,
  }).data;
  const version = answer?.update?.version;
  if (!version) return null;
  const busy = answer.busy;
  const label = busy ? t("contbotUpdate.building") : t("contbotUpdate.label");
  const title = t("contbotUpdate.title", { version });
  return (
    <Button
      variant="ghost"
      size="sm"
      icon="update"
      iconOnly={iconOnly}
      className={className}
      loading={busy}
      aria-label={title}
      title={title}
      onClick={() => void thisMac.installContbotUpdate().catch(() => {})}
    >
      {iconOnly ? undefined : label}
    </Button>
  );
}
