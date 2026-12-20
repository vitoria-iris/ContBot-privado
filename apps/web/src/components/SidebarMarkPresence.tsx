import { DougLogoImage } from "@contobot/ui/boot";
import { useOrg } from "@/components/org-context";
import { usePersonPresence } from "@/hooks/usePresence";

/** Keep the official symbol while the user is away, with a dimmer presence indicator. */
export function SidebarMarkPresence({ size, className }: { size?: number; className?: string }) {
  const { me } = useOrg();
  const away = usePersonPresence(me.user.id)?.presence === "away";
  if (!away) return size ? <DougLogoImage size={size} className={className} /> : <DougLogoImage fill />;
  return (
    <span
      className={className}
      style={{ width: size ?? "100%", height: size ?? "100%", display: "inline-block", opacity: 0.65 }}
    >
      <DougLogoImage size={size} fill />
    </span>
  );
}
