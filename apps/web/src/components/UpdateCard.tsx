import { Button, Icon } from "@contobot/ui";
import { useTranslation } from "react-i18next";
import { updateCard, useUpdateCard } from "@/lib/release-notes";
import { UpdateNotes } from "./UpdateNotes";

/**
 * The server this tab talks to was updated (Cloud's deploy or a self-hosted server's updater): what the new version
 * brings and a reload, at the corner where toasts land. "Depois" puts it away; the next page change loads the new
 * version anyway (main.tsx).
 */
export function UpdateCard({ reload = () => window.location.reload() }: { reload?: () => void }) {
  const { t } = useTranslation();
  const update = useUpdateCard();
  if (!update) return null;
  return (
    <section className="ac-toast ac-update" role="status" aria-labelledby="ac-update-title">
      <Icon name="sparkle" />
      <div className="ac-update__body">
        <div className="ac-update__head">
          <b className="ac-toast__title" id="ac-update-title">
            {t("common.updateTitle")}
          </b>
          <small className="ac-update__meta">{[update.version, update.commit].filter(Boolean).join(" · ")}</small>
        </div>
        {update.notes.length > 0 && <UpdateNotes key={update.commit} notes={update.notes.map((note) => note.text)} />}
        <div className="ac-acts">
          <Button size="sm" variant="primary" onClick={reload}>
            {t("common.reload")}
          </Button>
          <Button size="sm" onClick={() => updateCard.dismiss()}>
            {t("common.updateLater")}
          </Button>
        </div>
      </div>
    </section>
  );
}
