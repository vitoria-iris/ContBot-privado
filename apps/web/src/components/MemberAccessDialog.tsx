import { useMemberAccess } from "@contobot/client";
import { errorText } from "@contobot/client/lib/errors";
import { Button, Dialog, DialogBody, DialogFooter } from "@contobot/ui";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";

export interface MemberAccessAsk {
  userId: string;
  name: string;
  action: "suspend" | "signOut";
}

/** The confirmation of suspending a member or ending their sessions here: what it does, then the act. */
export function MemberAccessDialog({ ask, onClose }: { ask: MemberAccessAsk; onClose: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const access = useMemberAccess(org.id);
  const { userId, name, action } = ask;
  const suspend = action === "suspend";
  const confirm = () =>
    access.mutate(
      { userId, action },
      {
        onSuccess: () => {
          onClose();
          toast.show(t(suspend ? "members.hold.suspendedToast" : "members.hold.signedOutToast", { name }));
        },
        onError: (e) => toast.show(errorText(t, e), "error"),
      },
    );
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t(suspend ? "members.hold.suspendTitle" : "members.hold.signOutTitle", { name })}
      closeLabel={t("common.close")}
      width={480}
    >
      <DialogBody>
        <p>{t(suspend ? "members.hold.suspendText" : "members.hold.signOutText", { name })}</p>
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant="danger" loading={access.isPending} onClick={confirm}>
          {t(suspend ? "members.hold.suspend" : "members.hold.signOut")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
