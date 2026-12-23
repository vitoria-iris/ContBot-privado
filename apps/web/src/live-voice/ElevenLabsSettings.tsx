import type { Agent, ElevenLabsVoiceState } from "@contobot/client";
import { useApi, useElevenLabsVoices, useRemoveElevenLabs, useSaveElevenLabs, useUpdateAgent } from "@contobot/client";
import { managesAgent } from "@contobot/client/lib/audience";
import { errorText } from "@contobot/client/lib/errors";
import { Button, Chip, Dialog, DialogBody, DialogFooter, Input, Locked, Segmented } from "@contobot/ui";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { OpenPage, Step, StepTitle } from "@/components/ai/AddAccountFlow";
import { useOrg } from "@/components/org-context";
import "./live-voice.css";

/*
 * ElevenLabs as the voice of calls (docs/adr/doug-0221-elevenlabs-voice.md), in Configurações › Voz: its key and state,
 * who listens, the model, and each agent's voice out of the account's own.
 */

const ELEVENLABS_KEYS = "https://elevenlabs.io/app/settings/api-keys";
const KEY_MIN = 20;

const STATE = {
  none: "liveVoice.settings.elevenNone",
  ok: "liveVoice.settings.elevenOk",
  invalid: "liveVoice.settings.elevenInvalid",
  no_access: "liveVoice.settings.elevenNoAccess",
} as const satisfies Record<ElevenLabsVoiceState["state"], string>;

/** The connection (and, while ElevenLabs is picked, the model), as rows of the live voice card. */
export function ElevenLabsRows({
  eleven,
  picked,
  editable,
}: {
  eleven: ElevenLabsVoiceState;
  picked: boolean;
  editable: boolean;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const save = useSaveElevenLabs(org.id);
  const remove = useRemoveElevenLabs(org.id);
  const [steps, setSteps] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const [earError, setEarError] = useState<string | null>(null);
  const id = useId();
  const key = draft.trim();
  const connected = eleven.state !== "none";
  const close = () => {
    setSteps(false);
    setDraft("");
    setError(null);
  };
  const submit = () => save.mutate({ apiKey: key }, { onSuccess: close, onError: (e) => setError(errorText(t, e)) });

  return (
    <>
      <div className="ac-list__row jev__key">
        <span className="list-col">
          <span className="ai-accounts__name">{t("liveVoice.settings.elevenKey")}</span>
          {eleven.hint && <span className="small muted">{t("settings.keyEndsIn", { hint: eleven.hint })}</span>}
        </span>
        <span className="ac-acts">
          <Chip icon={eleven.state === "ok" ? "check" : undefined} tone={eleven.state === "ok" ? "done" : undefined}>
            {t(STATE[eleven.state])}
          </Chip>
          {editable && !steps && (
            <Button size="sm" variant="ghost" onClick={() => setSteps(true)}>
              {t(connected ? "settings.rotate" : "liveVoice.settings.elevenConnect")}
            </Button>
          )}
          {editable && connected && (
            <Button size="sm" variant="ghost" className="ac-btn--danger" onClick={() => setRemoving(true)}>
              {t("settings.remove")}
            </Button>
          )}
        </span>
      </div>
      {steps && (
        <div className="ac-list__row jev__body">
          <div className="agp-addacct jev-steps">
            <Step
              n={1}
              side={
                <OpenPage href={ELEVENLABS_KEYS} primary={key === ""}>
                  {t("liveVoice.settings.elevenOpenSite")}
                </OpenPage>
              }
            >
              <StepTitle title={t("liveVoice.settings.stepKey")} hint={t("liveVoice.settings.elevenStepKeyHint")} />
            </Step>
            <Step n={2}>
              <StepTitle title={t("liveVoice.settings.paste")} htmlFor={`${id}-key`} />
              <span className="agp-addacct__paste">
                <Locked when={save.isPending}>
                  <Input
                    id={`${id}-key`}
                    type="password"
                    value={draft}
                    autoComplete="off"
                    spellCheck={false}
                    autoFocus
                    invalid={Boolean(error)}
                    aria-describedby={`${id}-below`}
                    onChange={(e) => {
                      setDraft(e.target.value);
                      setError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key !== "Enter") return;
                      e.preventDefault();
                      if (key.length >= KEY_MIN && !save.isPending) submit();
                    }}
                  />
                </Locked>
                <Button variant="primary" disabled={key.length < KEY_MIN} loading={save.isPending} onClick={submit}>
                  {t("settings.saveKey")}
                </Button>
                <Button variant="ghost" onClick={close}>
                  {t("common.cancel")}
                </Button>
              </span>
              <p
                id={`${id}-below`}
                className={error ? "jev-steps__below ac-field__error" : "jev-steps__below ac-field__example"}
              >
                {error ?? t("liveVoice.settings.elevenSealed")}
              </p>
            </Step>
          </div>
        </div>
      )}
      {picked && (
        <div className="ac-list__row jev__body">
          <span className="list-col">
            <span className="ai-accounts__name">{t("liveVoice.settings.elevenEar")}</span>
            <Locked when={save.isPending}>
              <Segmented<"gpt-live" | "elevenlabs">
                size="sm"
                label={t("liveVoice.settings.elevenEar")}
                value={eleven.ear ?? "gpt-live"}
                disabled={!editable}
                onValueChange={(ear) => {
                  setEarError(null);
                  save.mutate({ ear }, { onError: (e) => setEarError(errorText(t, e)) });
                }}
                options={[
                  { value: "gpt-live", label: t("liveVoice.settings.elevenEarGpt") },
                  { value: "elevenlabs", label: t("liveVoice.settings.elevenEarSolo") },
                ]}
              />
            </Locked>
            <span className={earError ? "small ac-field__error" : "small muted"}>
              {earError ??
                t(
                  eleven.ear === "elevenlabs"
                    ? "liveVoice.settings.elevenEarSoloHint"
                    : "liveVoice.settings.elevenEarGptHint",
                )}
            </span>
          </span>
        </div>
      )}
      {picked && (
        <div className="ac-list__row jev__body">
          <span className="list-col">
            <span className="ai-accounts__name">{t("liveVoice.settings.elevenModel")}</span>
            <Locked when={save.isPending}>
              <Segmented<ElevenLabsVoiceState["model"]>
                size="sm"
                label={t("liveVoice.settings.elevenModel")}
                value={eleven.model}
                disabled={!editable}
                onValueChange={(model) => {
                  setModelError(null);
                  save.mutate({ model }, { onError: (e) => setModelError(errorText(t, e)) });
                }}
                options={[
                  { value: "eleven_flash_v2_5", label: t("liveVoice.settings.elevenFast") },
                  { value: "eleven_multilingual_v2", label: t("liveVoice.settings.elevenQuality") },
                ]}
              />
            </Locked>
            <span className={modelError ? "small ac-field__error" : "small muted"}>
              {modelError ?? t("liveVoice.settings.elevenModelHint")}
            </span>
          </span>
        </div>
      )}
      <Dialog
        open={removing}
        onOpenChange={setRemoving}
        title={t("liveVoice.settings.elevenRemoveTitle")}
        description={t("liveVoice.settings.elevenRemoveText")}
        closeLabel={t("common.close")}
        width={440}
      >
        <DialogFooter>
          <Button onClick={() => setRemoving(false)}>{t("common.cancel")}</Button>
          <Button
            variant="danger"
            loading={remove.isPending}
            onClick={() => remove.mutate(undefined, { onSuccess: () => setRemoving(false) })}
          >
            {t("settings.remove")}
          </Button>
        </DialogFooter>
      </Dialog>
    </>
  );
}

/** One agent's ElevenLabs voice: one of the account's, or picked for it. */
export function ElevenLabsVoiceChoice({ agent, size }: { agent: Agent; size?: "sm" }) {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const api = useApi();
  const update = useUpdateAgent(org.id, agent.id);
  const [open, setOpen] = useState(false);
  const voices = useElevenLabsVoices(org.id, true);
  const current = (update.isPending ? update.variables?.elevenlabsVoice : agent.elevenlabsVoice) ?? "";
  const [picked, setPicked] = useState(current);
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [sampleError, setSampleError] = useState<unknown>(null);
  const mayEdit = managesAgent(agent) || agent.ownerUserId === me.user.id;
  const auto = t("liveVoice.settings.elevenAuto");
  const label = current ? (voices.data?.voices.find((v) => v.id === current)?.name ?? auto) : auto;

  const stop = () => {
    if (audio.current) {
      audio.current.pause();
      URL.revokeObjectURL(audio.current.src);
      audio.current = null;
    }
    setPlaying(null);
  };
  useEffect(
    () => () => {
      audio.current?.pause();
    },
    [],
  );
  const hear = async (voice: string) => {
    const again = playing === voice;
    stop();
    if (again) return;
    setSampleError(null);
    setPlaying(voice);
    try {
      const sample = new Audio(URL.createObjectURL(await api.liveVoice.elevenLabsSample(org.id, voice)));
      audio.current = sample;
      sample.onended = stop;
      await sample.play();
    } catch (error) {
      stop();
      setSampleError(error);
    }
  };
  const close = () => {
    stop();
    setOpen(false);
  };

  return (
    <>
      <Button
        size={size}
        icon="sound"
        loading={update.isPending}
        aria-label={`${t("liveVoice.settings.voiceOf", { name: agent.name })}: ${label}`}
        onClick={() => {
          setPicked(current);
          setSampleError(null);
          setOpen(true);
        }}
      >
        {label}
      </Button>
      {open && (
        <Dialog
          open
          onOpenChange={(next) => !next && close()}
          title={t("liveVoice.settings.voiceOf", { name: agent.name })}
          description={t("liveVoice.settings.elevenPickerLead")}
          closeLabel={t("common.close")}
          width={560}
        >
          <DialogBody>
            {voices.isPending && <p className="small muted">{t("common.loading")}</p>}
            {voices.isError && (
              <p className="ac-field__error" role="alert">
                {errorText(t, voices.error)}
              </p>
            )}
            {voices.data && (
              <div className="lv-voices">
                {[{ id: "", name: auto, labels: [] as string[] }, ...voices.data.voices].map((v) => (
                  <div key={v.id} className="lv-voice" data-picked={picked === v.id || undefined}>
                    <button
                      type="button"
                      aria-pressed={picked === v.id}
                      className="lv-voice__pick"
                      disabled={!mayEdit}
                      onClick={() => setPicked(v.id)}
                    >
                      <span className="lv-voice__name">
                        {v.name}
                        {v.id === current && <span className="lv-voice__tag">{t("liveVoice.settings.current")}</span>}
                      </span>
                      <span className="lv-voice__desc">
                        {v.id ? v.labels.join(" · ") : t("liveVoice.settings.elevenAutoHint")}
                      </span>
                    </button>
                    {v.id && (
                      <Button
                        size="sm"
                        variant={playing === v.id ? "default" : "ghost"}
                        iconOnly
                        icon={playing === v.id ? "stop" : "play"}
                        aria-label={
                          playing === v.id
                            ? t("liveVoice.listen.stop")
                            : t("liveVoice.settings.previewOf", { voice: v.name })
                        }
                        onClick={() => void hear(v.id)}
                      />
                    )}
                  </div>
                ))}
              </div>
            )}
            {Boolean(sampleError) && (
              <p className="ac-field__error" role="alert">
                {errorText(t, sampleError)}
              </p>
            )}
          </DialogBody>
          <DialogFooter>
            <Button onClick={close}>{t("common.cancel")}</Button>
            {mayEdit && (
              <Button
                variant="primary"
                disabled={picked === current || voices.isError}
                onClick={() => {
                  close();
                  update.mutate({ elevenlabsVoice: picked || null });
                }}
              >
                {t("common.save")}
              </Button>
            )}
          </DialogFooter>
        </Dialog>
      )}
    </>
  );
}
