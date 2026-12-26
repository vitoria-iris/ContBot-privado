import type { Me } from "@contobot/client";
import { otherWorkspaces } from "@contobot/client/lib/deletion";
import { Button, LogoMark } from "@contobot/ui";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AuthShell } from "@/components/AuthLayout";
import { useSignOut } from "@/hooks/useSignOut";
import "@/components/auth.css";

/**
 * A workspace's address someone isn't in, in the sign-in's look (ADR 0184): the mark, the way in (an invitation from
 * someone there: asking to join takes a link, ADR 0068) and the way back to their other workspaces, or to the start
 * when they have none. `removedFrom`: the workspace they were just taken out of.
 */
export function NotMember({
  me,
  orgId,
  removedFrom,
  strip,
}: {
  me: Me;
  orgId: string;
  removedFrom: string | null;
  strip?: ReactNode;
}) {
  const { t } = useTranslation();
  const { signOut, pending } = useSignOut();
  const others = otherWorkspaces(me.organizations, orgId);
  // Theirs, and held: suspended, or this session ended there (docs/adr/doug-0226-suspend-a-member.md).
  const held = me.heldWorkspaces?.find((w) => w.id === orgId);
  if (held) {
    const ended = held.reason === "signed_out";
    return (
      <AuthShell languages={false}>
        {strip}
        <div className="auth__notice">
          <LogoMark size={48} />
          <h1>{t(ended ? "members.hold.endedTitle" : "members.hold.pausedTitle", { org: held.name })}</h1>
          <p>{t(ended ? "members.hold.endedText" : "members.hold.pausedText")}</p>
          {ended && (
            <Button asChild variant="primary" size="lg">
              <Link to="/login" search={{ add: true, redirect: `/org/${orgId}` }}>
                {t("members.hold.signIn")}
              </Link>
            </Button>
          )}
          {others.length > 0 && (
            <Button asChild variant={ended ? "ghost" : "primary"} size="lg">
              <Link to="/">{t("empty.noOrgBack")}</Link>
            </Button>
          )}
          <Button variant="ghost" size="lg" loading={pending} onClick={() => void signOut()}>
            {t("auth.signOut")}
          </Button>
        </div>
      </AuthShell>
    );
  }
  return (
    <AuthShell languages={false}>
      {strip}
      <div className="auth__notice">
        <LogoMark size={48} />
        <h1>{removedFrom ? t("members.remove.goneTitle", { org: removedFrom }) : t("empty.noOrgTitle")}</h1>
        <p>{removedFrom ? t("members.remove.goneText") : t("empty.noOrgText")}</p>
        <Button asChild variant="primary" size="lg">
          <Link to="/">{others.length ? t("empty.noOrgBack") : t("empty.goHome")}</Link>
        </Button>
      </div>
    </AuthShell>
  );
}
