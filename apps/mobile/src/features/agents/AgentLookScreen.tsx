import { type Agent, keys, useApi, useUpdateAgent } from "@contobot/client";
import { editsAgent, managesAgent } from "@contobot/client/lib/audience";
import { AGENT_HANDLE, cleanHandle, handleProblemText, takenHandles } from "@contobot/client/lib/new-agent";
import { can } from "@contobot/client/lib/permissions";
import { isRightHand } from "@contobot/client/lib/right-hand";
import {
  MASCOT_DEFAULT_COLORS,
  MASCOT_NAMES,
  MASCOT_PALETTE,
  MASCOT_SHAPES,
  type MascotShape,
  mascotOf,
} from "@contobot/tokens/look";
import { isHexColor, rgbOf } from "@contobot/ui/agent/engine";
import { useQueryClient } from "@tanstack/react-query";
import * as ImagePicker from "expo-image-picker";
import { usePreventRemove } from "expo-router";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ActionSheetIOS, Alert, Platform, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { Mascote } from "@/agent/Mascote";
import { useOrg } from "@/providers/org";
import {
  AgentAvatar,
  Button,
  EmptyState,
  fieldText,
  GROUPED_ROW,
  GroupedField,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  Icon,
  PressScale,
  Text,
  useTheme,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { filePart } from "../review/media";
import { SettingsPage } from "../settings/parts";
import { useColors, useDirectory, useErrorToast, useMeId, useOrgId } from "../shared/hooks";
import { agentLook } from "../shared/logic";
import { goBack, successHaptic, tapHaptic } from "../shared/parts";
import { type FullLook, fullLook } from "./edit";

/** Maximum agent photo size accepted by the server (5 MB). */
const AGENT_PHOTO_MAX_BYTES = 5 * 1024 * 1024;

/** Opens the native editor for an agent's look, photo, and identity. */
export const openAgentLook = (agentId: string) =>
  router.push({ pathname: "/agent-look/[id]", params: { id: agentId } });

/**
 * Native editor for an agent's look, photo, and identity: live avatar preview, real photo upload/remove,
 * the mascot's form and color, and editable name, @handle, and role.
 */
export function AgentLookScreen({ agentId }: { agentId: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const meId = useMeId();
  const dir = useDirectory();
  const agent = dir.agentById.get(agentId);
  const rightHand = isRightHand(agent);
  const mine = Boolean(meId && agent?.ownerUserId === meId);
  const manages = managesAgent(agent);
  const edits = rightHand ? can(org, "manage_agents") : mine || manages || editsAgent(agent);

  if (!agent || !edits) {
    return (
      <SettingsPage title={t("agentPage.settings.identity")}>
        <EmptyState icon="agent" title={t("mobile.agentEdit.missing")} />
      </SettingsPage>
    );
  }

  const canEditLook = rightHand ? can(org, "manage_agents") : mine || manages;
  return <AgentLookForm key={agent.id} agent={agent} rightHand={rightHand} canEditLook={canEditLook} />;
}

function AgentLookForm({ agent, rightHand, canEditLook }: { agent: Agent; rightHand: boolean; canEditLook: boolean }) {
  const { t } = useTranslation();
  const c = useColors();
  const orgId = useOrgId();
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const failed = useErrorToast();
  const dir = useDirectory();
  const update = useUpdateAgent(orgId, agent.id);

  const initialLook = useMemo(() => fullLook(agent.appearance), [agent.appearance]);

  const [name, setName] = useState(agent.name);
  const [handle, setHandle] = useState(agent.handle);
  const [role, setRole] = useState(agent.role ?? "");
  const [look, setLook] = useState<FullLook>(initialLook);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoPreview, setPhotoPreview] = useState<string | null | undefined>(undefined);
  const done = useRef(false);

  const taken = useMemo(
    () => takenHandles(dir.agents, [...dir.memberById.values()], agent.id),
    [agent.id, dir.agents, dir.memberById],
  );
  const handleError = handle !== agent.handle ? handleProblemText(t, handle, taken) : null;
  const handleOk = handle === agent.handle || (AGENT_HANDLE.test(handle) && !handleError);

  const nameChanged = canEditLook && name.trim() !== agent.name.trim();
  const handleChanged = canEditLook && handle !== agent.handle;
  const roleChanged = !rightHand && role.trim() !== (agent.role ?? "").trim();
  const lookChanged =
    canEditLook && (look.mascot !== initialLook.mascot || look.mascotColor !== initialLook.mascotColor);

  const changed = nameChanged || handleChanged || roleChanged || lookChanged;
  const valid = (!canEditLook || (name.trim().length > 0 && handleOk)) && !update.isPending;

  usePreventRemove(changed, ({ repeat }) => {
    if (done.current) return repeat();
    Alert.alert(t("edit.unsaved"), undefined, [
      { text: t("edit.keepEditing"), style: "cancel" },
      { text: t("edit.discard"), style: "destructive", onPress: repeat },
    ]);
  });

  const pickLook = (patch: Partial<FullLook>) => {
    tapHaptic();
    setLook((prev) => ({ ...prev, ...patch }));
  };

  const currentPhoto = photoPreview !== undefined ? photoPreview : (agent.photo ?? null);

  const uploadPhoto = async (from: "library" | "camera") => {
    const options: ImagePicker.ImagePickerOptions = {
      mediaTypes: ["images"],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.8,
    };
    if (from === "camera") {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        toast({ title: t("mobile.me.account.noCamera"), icon: "camera" });
        return;
      }
    }
    const res =
      from === "camera"
        ? await ImagePicker.launchCameraAsync(options)
        : await ImagePicker.launchImageLibraryAsync(options);
    const asset = res.canceled ? null : res.assets[0];
    if (!asset?.uri) return;
    if (typeof asset.fileSize === "number" && asset.fileSize > AGENT_PHOTO_MAX_BYTES) {
      toast({ title: t("mobile.me.account.photoTooBig"), icon: "x" });
      return;
    }
    const mime =
      asset.mimeType && /^image\/(jpeg|png|webp)$/i.test(asset.mimeType) ? asset.mimeType.toLowerCase() : "image/jpeg";
    const ext = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
    const form = new FormData();
    form.append("file", filePart(asset.uri, asset.fileName ?? `agent.${ext}`, mime));
    setUploadingPhoto(true);
    try {
      const saved = await api.agents.setAgentPhoto(orgId, agent.id, form);
      setPhotoPreview(saved.photo);
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.agents(orgId) }),
        qc.invalidateQueries({ queryKey: keys.agentDetail(orgId, agent.id) }),
      ]);
      successHaptic();
      toast({ title: t("photo.agent.saved"), icon: "check" });
    } catch (error) {
      failed(error);
    } finally {
      setUploadingPhoto(false);
    }
  };

  const removePhoto = async () => {
    setUploadingPhoto(true);
    try {
      await api.agents.removeAgentPhoto(orgId, agent.id);
      setPhotoPreview(null);
      await Promise.all([
        qc.invalidateQueries({ queryKey: keys.agents(orgId) }),
        qc.invalidateQueries({ queryKey: keys.agentDetail(orgId, agent.id) }),
      ]);
      successHaptic();
      toast({ title: t("photo.agent.removed"), icon: "check" });
    } catch (error) {
      failed(error);
    } finally {
      setUploadingPhoto(false);
    }
  };

  const openPhotoSheet = () => {
    const hasPhoto = Boolean(currentPhoto);
    const labels = [
      t("mobile.me.account.fromLibrary"),
      t("mobile.me.account.fromCamera"),
      ...(hasPhoto ? [t("photo.agent.useBot")] : []),
    ];
    const run = (index: number) => {
      if (index === 0) void uploadPhoto("library");
      else if (index === 1) void uploadPhoto("camera");
      else if (index === 2 && hasPhoto) void removePhoto();
    };
    if (Platform.OS === "ios") {
      ActionSheetIOS.showActionSheetWithOptions(
        {
          options: [...labels, t("mobile.common.cancel")],
          cancelButtonIndex: labels.length,
          ...(hasPhoto ? { destructiveButtonIndex: 2 } : {}),
        },
        run,
      );
    } else {
      Alert.alert(t("photo.agent.title"), undefined, [
        ...labels.map((text, index) => ({
          text,
          ...(hasPhoto && index === 2 ? { style: "destructive" as const } : {}),
          onPress: () => run(index),
        })),
        { text: t("mobile.common.cancel"), style: "cancel" as const },
      ]);
    }
  };

  const save = () => {
    if (!changed) return goBack();
    const patch: Parameters<typeof update.mutate>[0] = {};
    if (nameChanged) patch.name = name.trim();
    if (handleChanged) patch.handle = handle;
    if (roleChanged) patch.role = role.trim();
    if (lookChanged) patch.appearance = look;
    update.mutate(patch, {
      onSuccess: () => {
        done.current = true;
        successHaptic();
        toast({ title: t("common.saved"), icon: "check" });
        goBack();
      },
      onError: failed,
    });
  };

  const seed = agent.handle || agent.name;
  const mascot = mascotOf(look, seed, rightHand);

  return (
    <SettingsPage
      title={t("agentPage.settings.identity")}
      subtitle={name.trim() || agent.name}
      busy={update.isPending}
      action={{ label: t("common.save"), onPress: save, disabled: !changed || !valid }}
    >
      <View style={styles.previewBox}>
        {currentPhoto ? (
          <AgentAvatar
            agent={{ ...agentLook(agent), photo: currentPhoto }}
            size={96}
            name={name.trim() || agent.name}
          />
        ) : (
          <Mascote forma={mascot.shape} cor={mascot.color} size={96} />
        )}
        {canEditLook ? (
          <View style={styles.photoActions}>
            <Button
              variant="secondary"
              size="sm"
              icon="camera"
              label={currentPhoto ? t("photo.change") : t("photo.agent.send")}
              loading={uploadingPhoto}
              disabled={uploadingPhoto || update.isPending}
              onPress={openPhotoSheet}
            />
            {currentPhoto ? (
              <Button
                variant="ghost"
                size="sm"
                label={t("photo.agent.useBot")}
                disabled={uploadingPhoto || update.isPending}
                onPress={() => void removePhoto()}
              />
            ) : null}
          </View>
        ) : null}
      </View>

      <GroupedHeader>{t("newAgent.steps.identity.name")}</GroupedHeader>
      <GroupedList>
        <GroupedField label={t("newAgent.name")}>
          {canEditLook ? (
            <TextInput
              value={name}
              onChangeText={setName}
              maxLength={80}
              autoCapitalize="words"
              returnKeyType="done"
              placeholder={t("newAgent.namePlaceholder")}
              placeholderTextColor={c.faint}
              accessibilityLabel={t("newAgent.name")}
              editable={!update.isPending}
              style={[fieldText("callout"), styles.fieldInput, { color: c.ink }]}
            />
          ) : (
            <Text variant="callout" style={styles.readOnly}>
              {agent.name}
            </Text>
          )}
        </GroupedField>

        <GroupedField label={t("newAgent.handle")}>
          {canEditLook ? (
            <View style={styles.handleRow}>
              <Text variant="callout" tone="muted">
                @
              </Text>
              <TextInput
                value={handle}
                onChangeText={(value) => setHandle(cleanHandle(value))}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                placeholder={t("newAgent.handlePlaceholder")}
                placeholderTextColor={c.faint}
                accessibilityLabel={t("newAgent.handle")}
                editable={!update.isPending}
                style={[fieldText("callout"), styles.fieldInput, { color: c.ink }]}
              />
            </View>
          ) : (
            <Text variant="callout" style={styles.readOnly}>
              {`@${agent.handle}`}
            </Text>
          )}
        </GroupedField>

        {!rightHand ? (
          <GroupedField label={t("mobile.agentInfo.role")}>
            <TextInput
              value={role}
              onChangeText={setRole}
              maxLength={200}
              returnKeyType="done"
              placeholder={t("mobile.agentInfo.rolePlaceholder")}
              placeholderTextColor={c.faint}
              accessibilityLabel={t("mobile.agentInfo.role")}
              editable={!update.isPending}
              style={[fieldText("callout"), styles.fieldInput, { color: c.ink }]}
            />
          </GroupedField>
        ) : null}
      </GroupedList>
      {canEditLook && !name.trim() ? (
        <GroupedFooter>{t("newAgent.errors.nameRequired")}</GroupedFooter>
      ) : canEditLook && handleError ? (
        <GroupedFooter>{handleError}</GroupedFooter>
      ) : canEditLook && handleOk ? (
        <GroupedFooter>{t("newAgent.handleHelp", { handle })}</GroupedFooter>
      ) : null}

      {canEditLook ? (
        <LookPickers look={look} seed={seed} rightHand={rightHand} disabled={update.isPending} onPick={pickLook} />
      ) : null}
    </SettingsPage>
  );
}

/** Contrasting foreground icon color for a swatch hex tone. */
function swatchInk(hex: string): string {
  const [r, g, b] = rgbOf(hex);
  const linear = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const lum = 0.2126 * linear(r ?? 0) + 0.7152 * linear(g ?? 0) + 0.0722 * linear(b ?? 0);
  return lum > 0.35 ? "#111111" : "#ffffff";
}

/** The form row holds at most this many forms. */
const MAX_FORMS = 10;

/**
 * The look as the web's "Mudar visual" has it (ContBot: the agent is its felt mascot): every form once, the rainbow
 * included for any agent, each in its own color and the picked one in the agent's; then the color, from the design
 * system's nine and a custom hex. Shared by `AgentLookScreen` and `AgentNewScreen`.
 */
export function LookPickers({
  look,
  seed,
  rightHand = false,
  disabled = false,
  onPick,
}: {
  look: FullLook;
  /** Who it is, for the default form until one is saved (its handle, else its name). */
  seed: string;
  rightHand?: boolean;
  disabled?: boolean;
  onPick: (patch: Partial<FullLook>) => void;
}) {
  const { t } = useTranslation();
  const { colors: c } = useTheme();
  const { shape, color } = mascotOf(look, seed, rightHand);
  const isCustom = !(MASCOT_PALETTE as readonly string[]).includes(color);
  const [customOpen, setCustomOpen] = useState(isCustom);
  const [hexDraft, setHexDraft] = useState<string>(color);

  const pick = (next: { mascot?: MascotShape; mascotColor?: string }) =>
    onPick({
      mascot: next.mascot ?? shape,
      mascotColor: (next.mascotColor ?? color).toLowerCase() as `#${string}`,
    });
  // A new form takes its own color, unless a color other than the old form's was picked.
  const pickForm = (form: MascotShape) =>
    pick({ mascot: form, mascotColor: color === MASCOT_DEFAULT_COLORS[shape] ? MASCOT_DEFAULT_COLORS[form] : color });

  const handleHexChange = (raw: string) => {
    const cleaned = `#${raw
      .replace(/^#/, "")
      .replace(/[^0-9a-fA-F]/g, "")
      .slice(0, 6)}`;
    setHexDraft(cleaned);
    if (isHexColor(cleaned)) pick({ mascotColor: cleaned });
  };

  return (
    <>
      <GroupedHeader>{t("look.shape")}</GroupedHeader>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.choiceRow}
        accessibilityRole="radiogroup"
        accessibilityLabel={t("look.shape")}
      >
        {MASCOT_SHAPES.slice(0, MAX_FORMS).map((form) => {
          const selected = form === shape;
          return (
            <PressScale
              key={form}
              to={0.95}
              disabled={disabled}
              accessibilityRole="radio"
              accessibilityLabel={MASCOT_NAMES[form]}
              accessibilityState={{ checked: selected }}
              onPress={() => pickForm(form)}
              style={[styles.choiceTile, { backgroundColor: c.raised, borderColor: selected ? c.ink : c.line }]}
              contentStyle={styles.choiceTileInner}
            >
              <Mascote forma={form} cor={selected ? color : MASCOT_DEFAULT_COLORS[form]} size={44} />
              <Text variant="footnote" tone={selected ? "ink" : "muted"} numberOfLines={1}>
                {MASCOT_NAMES[form]}
              </Text>
            </PressScale>
          );
        })}
      </ScrollView>

      <GroupedHeader>{t("look.color")}</GroupedHeader>
      <View
        style={[styles.card, { backgroundColor: c.raised, borderColor: c.line }]}
        accessibilityRole="radiogroup"
        accessibilityLabel={t("look.color")}
      >
        <View style={styles.swatchGrid}>
          {MASCOT_PALETTE.map((swatch) => {
            const selected = color === swatch;
            return (
              <PressScale
                key={swatch}
                to={0.92}
                disabled={disabled}
                accessibilityRole="radio"
                accessibilityLabel={swatch}
                accessibilityState={{ checked: selected }}
                onPress={() => {
                  setCustomOpen(false);
                  pick({ mascotColor: swatch });
                }}
                style={[styles.swatchRing, { borderColor: selected ? c.ink : "transparent" }]}
                contentStyle={styles.centered}
              >
                <View style={[styles.swatchDot, { backgroundColor: swatch }]}>
                  {selected ? <Icon name="check" size={16} color={swatchInk(swatch)} /> : null}
                </View>
              </PressScale>
            );
          })}
          <PressScale
            to={0.92}
            disabled={disabled}
            accessibilityRole="radio"
            accessibilityLabel={t("look.customColor")}
            accessibilityState={{ checked: isCustom }}
            onPress={() => {
              tapHaptic();
              setCustomOpen((open) => !open);
              setHexDraft(color);
            }}
            style={[styles.swatchRing, { borderColor: isCustom || customOpen ? c.ink : "transparent" }]}
            contentStyle={styles.centered}
          >
            <View style={[styles.swatchDot, { backgroundColor: isCustom ? color : c.sunken }]}>
              <Icon name="pen" size={15} color={isCustom ? swatchInk(color) : c.ink2} />
            </View>
          </PressScale>
        </View>
        {customOpen || isCustom ? (
          <View style={[styles.hexRow, { borderTopColor: c.line }]}>
            <Text variant="footnote" tone="muted">
              {t("look.hex")}
            </Text>
            <TextInput
              value={hexDraft}
              onChangeText={handleHexChange}
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={7}
              returnKeyType="done"
              placeholder={t("look.hex")}
              placeholderTextColor={c.faint}
              accessibilityLabel={t("look.hex")}
              editable={!disabled}
              style={[fieldText("callout"), styles.hexInput, { color: c.ink }]}
            />
          </View>
        ) : null}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  previewBox: { alignItems: "center", paddingTop: 12, paddingBottom: 8, gap: 12 },
  photoActions: { flexDirection: "row", alignItems: "center", justifyContent: "center", flexWrap: "wrap", gap: 8 },
  handleRow: { flexDirection: "row", alignItems: "center", gap: 4, flex: 1, minWidth: 0 },
  fieldInput: { flex: 1, minWidth: 0, paddingVertical: GROUPED_ROW.tallPadY, paddingHorizontal: 0 },
  readOnly: { paddingVertical: GROUPED_ROW.tallPadY },
  card: { borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, padding: 14 },
  swatchGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  centered: { alignItems: "center", justifyContent: "center" },
  swatchRing: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 2,
  },
  swatchDot: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  hexRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  hexInput: { flex: 1, minWidth: 0, textAlign: "right", paddingVertical: 4 },
  choiceRow: { gap: 8, paddingVertical: 2 },
  choiceTile: {
    width: 82,
    borderRadius: 16,
    borderWidth: 1.5,
  },
  choiceTileInner: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10,
    paddingHorizontal: 6,
    gap: 6,
  },
});
