import { type AiRoute, useAiPrivacy, useSetAiPrivacy } from "@contobot/client";
import { can } from "@contobot/client/lib/permissions";
import { Card, CardHeader, InfoHint, OptionList, SettingNote, Switch } from "@contobot/ui";
import { useTranslation } from "react-i18next";
import { LoadingCards } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";

const ROUTES: readonly AiRoute[] = ["anywhere", "europe", "usa"];

/**
 * Configurações › Privacidade (docs/adr/doug-0198-ai-route-privacy.md): where the workspace's AI calls through
 * OpenRouter are served, and whether the decision model reads the workspace. Read by who configures the workspace,
 * changed by owners and administrators. With Europe the switch is off and can't be turned on.
 */
export function AiPrivacySection() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const query = useAiPrivacy(org.id, can(org, "configure"));
  const set = useSetAiPrivacy(org.id);
  const toast = useToast();
  const view = query.data;
  if (query.isLoading) return <LoadingCards count={2} />;
  if (!view) return null;
  const failed = () => toast.show(t("aiPrivacy.failed"), "error");
  const locked = !view.canEdit || set.isPending;
  const europe = view.route === "europe";
  return (
    <div className="ac-groups">
      <Card aria-labelledby="sec-ai-route">
        <CardHeader
          id="sec-ai-route"
          icon="shield"
          title={t("aiPrivacy.routeTitle")}
          subtitle={t("aiPrivacy.routeHelp")}
        />
        <OptionList<AiRoute>
          aria-labelledby="sec-ai-route"
          value={view.route}
          onValueChange={(route) => set.mutate({ route }, { onError: failed })}
          disabled={locked}
          options={ROUTES.map((route) => ({
            value: route,
            title: t(`aiPrivacy.${route}`),
            description: t(`aiPrivacy.${route}Help`),
          }))}
        />
      </Card>
      <Card aria-labelledby="sec-ai-decision">
        <div className="settings-rows">
          <div className="settings-row ac-actrow">
            <div className="settings-row__text ac-actrow__text">
              <span className="ac-hintline">
                <label id="sec-ai-decision" className="settings-row__label" htmlFor="set-ai-decision">
                  {t("aiPrivacy.decision")}
                </label>
                <InfoHint name={t("common.about", { label: t("aiPrivacy.decision") })}>
                  {t("aiPrivacy.decisionHelp")}
                </InfoHint>
              </span>
              {europe && <span className="settings-row__status">{t("aiPrivacy.decisionEurope")}</span>}
            </div>
            <div className="settings-row__control">
              <Switch
                id="set-ai-decision"
                checked={view.decisionModelReads}
                onCheckedChange={(decisionModelReads) => set.mutate({ decisionModelReads }, { onError: failed })}
                disabled={locked || europe}
              />
            </div>
          </div>
        </div>
        {!view.canEdit && (
          <SettingNote icon="lock" quiet>
            {t("aiPrivacy.adminsOnly")}
          </SettingNote>
        )}
      </Card>
    </div>
  );
}
