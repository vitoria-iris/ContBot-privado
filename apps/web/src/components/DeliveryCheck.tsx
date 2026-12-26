import {
  type Delivery,
  type DeliveryPicture,
  type DeliveryTone,
  deliveryTone,
  deliveryWord,
} from "@contobot/client/lib/delivery";
import { Icon, type IconName } from "@contobot/ui";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useMaybeArtifactViewer } from "@/components/artifacts/ArtifactViewer";
import { useOrg } from "@/components/org-context";
import "./delivery-check.css";

const MARKS: Record<DeliveryTone, IconName> = {
  verified: "check",
  unchecked: "info",
  error: "alert",
  stale: "clock",
  stopped: "stop",
};

/**
 * How a delivery was checked (docs/adr/doug-0231-verified-delivery.md), above its proof: verified or not, the step that
 * ran and what it said, what is left when it stopped halfway, a link and before/after. Only a verified one is green.
 */
export function DeliveryCheck({ delivery: d }: { delivery: Delivery }) {
  const { t } = useTranslation();
  const tone = deliveryTone(d);
  // A stopped one still says when the step it cites failed or is out of date.
  const also = d.state === "stopped" && (d.check === "error" || d.check === "stale") ? d.check : null;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a labelled group inside a message, not a fieldset
    <div className={`delivery delivery--${tone}`} role="group" aria-label={t("deliveryCheck.group")}>
      <p className="delivery__head">
        <Icon name={MARKS[tone]} size={14} />
        <span>
          {t(deliveryWord(tone))}
          {also ? <span className={`delivery__also delivery__also--${also}`}> · {t(deliveryWord(also))}</span> : null}
        </span>
      </p>
      {d.ran ? (
        <p className="delivery__line">
          {d.ran.result
            ? t("deliveryCheck.ran", { step: d.ran.label, result: d.ran.result })
            : t("deliveryCheck.ranOnly", { step: d.ran.label })}
        </p>
      ) : null}
      {d.notChecked ? <p className="delivery__line">{d.notChecked}</p> : null}
      {d.needs ? <p className="delivery__needs">{t("deliveryCheck.needs", { what: d.needs })}</p> : null}
      {d.link || d.after ? (
        <p className="delivery__acts">
          {d.before ? <Picture file={d.before} label={t("deliveryCheck.before")} /> : null}
          {d.after ? <Picture file={d.after} label={d.before ? t("deliveryCheck.after") : d.after.label} /> : null}
          {d.link ? (
            <a className="delivery__act" href={d.link} target="_blank" rel="noopener noreferrer">
              <Icon name="link" size={14} />
              {t("deliveryCheck.open")}
            </a>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

function Picture({ file, label }: { file: DeliveryPicture; label: string }) {
  const { org } = useOrg();
  const viewer = useMaybeArtifactViewer();
  const inner = (
    <>
      <Icon name="image" size={14} />
      <span className="delivery__t">{label}</span>
    </>
  );
  return viewer ? (
    <button type="button" className="delivery__act" onClick={() => viewer.open(file.ref)}>
      {inner}
    </button>
  ) : (
    <Link to="/org/$orgId/drive" params={{ orgId: org.id }} search={{ artifact: file.ref }} className="delivery__act">
      {inner}
    </Link>
  );
}
