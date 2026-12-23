import { type ElevenLabsVoiceState, useRemoveElevenLabs, useSaveElevenLabs } from "@contobot/client";
import { errorText } from "@contobot/client/lib/errors";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { Button, GroupedFooter, GroupedHeader, GroupedList, GroupedRow, useToast } from "@/ui";
import { Note, OpenPage, PasteField, Step, StepsCard } from "../ai/parts";
import { errorHaptic, successHaptic } from "../shared/parts";
import { confirmAction, Gap } from "./parts";

const ELEVENLABS_KEYS = "https://elevenlabs.io/app/settings/api-keys";
const KEY_MIN = 20;

const STATE = {
  none: "liveVoice.settings.elevenNone",
  ok: "liveVoice.settings.elevenOk",
  invalid: "liveVoice.settings.elevenInvalid",
  no_access: "liveVoice.settings.elevenNoAccess",
} as const satisfies Record<ElevenLabsVoiceState["state"], string>;

const MODELS = [
  { value: "eleven_flash_v2_5", label: "liveVoice.settings.elevenFast" },
  { value: "eleven_multilingual_v2", label: "liveVoice.settings.elevenQuality" },
] as const;

/** ElevenLabs' key, state and model in Configurações › Voz (docs/adr/doug-0221-elevenlabs-voice.md). */
export function ElevenLabsSection({
  eleven,
  picked,
  editable,
}: {
  eleven: ElevenLabsVoiceState;
  picked: boolean;
  editable: boolean;
}) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const { orgId } = useOrg();
  const save = useSaveElevenLabs(orgId);
  const remove = useRemoveElevenLabs(orgId);
  const [steps, setSteps] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const connected = eleven.state !== "none";
  const clean = draft.trim();

  const failed = (err: unknown) => {
    errorHaptic();
    toast({ title: errorText(t, err, i18n.language), icon: "x" });
  };
  const close = () => {
    setSteps(false);
    setDraft("");
    setError(null);
  };
  const submit = () => {
    if (clean.length < KEY_MIN || save.isPending) return;
    setError(null);
    save.mutate(
      { apiKey: clean },
      {
        onSuccess: () => {
          successHaptic();
          close();
        },
        onError: (err) => {
          errorHaptic();
          setError(errorText(t, err, i18n.language));
        },
      },
    );
  };
  const type = (value: string) => {
    setDraft(value);
    setError(null);
  };
  const confirmRemove = () =>
    confirmAction({
      title: t("liveVoice.settings.elevenRemoveTitle"),
      text: t("liveVoice.settings.elevenRemoveText"),
      action: t("settings.remove"),
      cancel: t("common.cancel"),
      onConfirm: () => remove.mutate(undefined, { onSuccess: () => successHaptic(), onError: failed }),
    });

  return (
    <>
      <GroupedHeader>{t("liveVoice.settings.elevenKey")}</GroupedHeader>
      <GroupedList>
        <GroupedRow
          icon="key"
          label={t(STATE[eleven.state])}
          {...(eleven.hint ? { value: t("settings.keyEndsIn", { hint: eleven.hint }) } : {})}
        />
        {editable && !steps ? (
          <GroupedRow
            icon={connected ? "pen" : "plus"}
            label={t(connected ? "settings.rotate" : "liveVoice.settings.elevenConnect")}
            onPress={() => setSteps(true)}
          />
        ) : null}
        {editable && connected ? (
          <GroupedRow
            icon="trash"
            label={t("settings.remove")}
            danger
            disabled={remove.isPending}
            onPress={confirmRemove}
          />
        ) : null}
      </GroupedList>

      {steps && editable ? (
        <>
          <Gap />
          <StepsCard>
            <Step
              n={1}
              title={t("liveVoice.settings.stepKey")}
              hint={t("liveVoice.settings.elevenStepKeyHint")}
              side={
                <OpenPage
                  href={ELEVENLABS_KEYS}
                  label={t("liveVoice.settings.elevenOpenSite")}
                  primary={clean === ""}
                />
              }
            />
            <Step
              n={2}
              title={t("liveVoice.settings.paste")}
              divider
              side={
                <>
                  <Button
                    size="sm"
                    variant="primary"
                    label={t("settings.saveKey")}
                    loading={save.isPending}
                    disabled={clean.length < KEY_MIN || save.isPending}
                    onPress={submit}
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    label={t("common.cancel")}
                    disabled={save.isPending}
                    onPress={close}
                  />
                </>
              }
            >
              <PasteField
                value={draft}
                onChangeText={type}
                onPasted={type}
                label={t("liveVoice.settings.paste")}
                secret
                disabled={save.isPending}
                onSubmit={submit}
              />
            </Step>
          </StepsCard>
          <View style={styles.note}>
            <Note icon={error ? "x" : "lock"}>{error ?? t("liveVoice.settings.elevenSealed")}</Note>
          </View>
        </>
      ) : null}

      {picked ? (
        <>
          <GroupedHeader>{t("liveVoice.settings.elevenModel")}</GroupedHeader>
          <GroupedList>
            {MODELS.map((model) => (
              <GroupedRow
                key={model.value}
                label={t(model.label)}
                checked={eleven.model === model.value}
                disabled={!editable || save.isPending}
                onPress={() => {
                  if (eleven.model === model.value) return;
                  save.mutate({ model: model.value }, { onSuccess: () => successHaptic(), onError: failed });
                }}
              />
            ))}
          </GroupedList>
          <GroupedFooter>{t("liveVoice.settings.elevenModelHint")}</GroupedFooter>
        </>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  note: { paddingHorizontal: 4, paddingTop: 10 },
});
