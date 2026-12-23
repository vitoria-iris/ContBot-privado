import { updateSummary } from "@contobot/client/lib/update-summary";
import { updateWords } from "@contobot/i18n/update";
import { codeAndBold, Icon } from "@contobot/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";

/** Only the preview is summarized. Even a single long or translated note can be opened in full. */
export function UpdateNotes({ notes }: { notes: readonly string[] }) {
  const { t, i18n } = useTranslation();
  const [all, setAll] = useState(false);
  const summary = updateSummary(notes, i18n.language);
  if (!summary.length) return null;
  const more = notes.some((line, i) => line !== summary[i]);
  return (
    <div className="ac-update__news">
      <ul className="ac-update__notes" data-all={all || undefined}>
        {(all ? notes : summary).map((line, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a release has a fixed order and can repeat a subject
          <li key={i}>{codeAndBold(line)}</li>
        ))}
      </ul>
      {more && (
        <button type="button" className="ac-update__more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all
            ? t("common.updateShowLess")
            : notes.length === 1
              ? updateWords(i18n.language).details
              : t("common.updateShowAll", { count: notes.length })}
          <Icon name={all ? "chevronUp" : "chevronDown"} size={16} />
        </button>
      )}
    </div>
  );
}
