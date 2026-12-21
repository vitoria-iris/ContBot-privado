import {
  ARCHIVE_GROUPS,
  type ArchiveGroup,
  type ArchiveItem,
  archiveChannelRole,
  archiveChoiceValue,
  archiveItemLabel,
  archiveOptions,
  pendingArchiveGroups,
} from "@contobot/client/lib/agent-archive";
import { errorText } from "@contobot/client/lib/errors";
import { agentGrammar } from "@contobot/client/lib/grammar";
import { useAgentArchive } from "@contobot/client/lib/use-agent-archive";
import { useIsFocused } from "expo-router";
import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import { Button, GroupedFooter, GroupedHeader, GroupedList, GroupedRow, Text, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { SettingsPage } from "../settings/parts";
import { useDirectory, useOrgId } from "../shared/hooks";
import { type PickOption, pickOne } from "../shared/PickerSheet";

function openItem(item: ArchiveItem) {
  if (!item.id) return;
  if ("number" in item) router.push(`/issues/${item.number}`);
  else if ("lead" in item) router.push(`/chat/${item.id}`);
  else if ("scheduled" in item) router.push(`/approval/${item.id}`);
  else router.push(`/routines/${item.id}`);
}

/** All three places that offer Archive lead here. Returning from an item reads the list again. */
export function AgentArchiveScreen({ id }: { id: string }) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const dir = useDirectory();
  const toast = useToast();
  const g = agentGrammar(dir.anyAgent(id)?.name ?? "");
  const focused = useIsFocused();
  const { deps, data, choices, choose, blocked, error, submit, disabled, pending } = useAgentArchive(
    orgId,
    focused ? id : null,
    () => {
      toast({ title: t("agentPage.archive.done", g), icon: "check" });
      router.dismissTo("/");
    },
  );

  const renderGroup = (group: ArchiveGroup) => {
    if (!data) return null;
    const items: ArchiveItem[] = data[group];
    const label = t(`agentPage.archive.deps.count.${group}`, { count: items.length });
    if (!items.length) return <GroupedHeader key={group}>{label}</GroupedHeader>;
    const named = items.filter((item) => item.id !== null);
    const hidden = items.length - named.length;
    const options = archiveOptions(t, data, group, id, dir.agents, dir.memberById.values());
    const choice = choices[group];
    const value = choice && archiveChoiceValue(choice);
    const selected = options.find((o) => o.value === value);
    const title = t(`agentPage.archive.deps.who.${group}`);
    const pick = async () => {
      const key = await pickOne({
        title,
        value,
        options: options.map(
          ({ value, label, choice, group }): PickOption => ({
            key: value,
            label,
            sub: group,
            leading:
              choice.kind === "agent"
                ? { kind: "agent", agentId: choice.id }
                : choice.kind === "person"
                  ? { kind: "person", userId: choice.id }
                  : undefined,
          }),
        ),
      });
      const next = options.find((o) => o.value === key);
      if (next) choose(group, next.choice);
    };
    return (
      <Fragment key={group}>
        <GroupedHeader>{label}</GroupedHeader>
        <GroupedList>
          <GroupedRow
            label={title}
            labelLines={0}
            menu
            onPress={() => void pick()}
            danger={blocked.includes(group)}
            {...(selected ? { sub: selected.label, subLines: 0 } : {})}
          />
          {named.map((item) => (
            <GroupedRow
              key={item.id}
              label={archiveItemLabel(t, item)}
              labelLines={0}
              chevron
              {...("lead" in item ? { sub: archiveChannelRole(t, item) } : {})}
              onPress={() => openItem(item)}
            />
          ))}
        </GroupedList>
        {hidden > 0 && <GroupedFooter>{t("agentPage.archive.deps.more", { count: hidden })}</GroupedFooter>}
      </Fragment>
    );
  };

  return (
    <SettingsPage
      title={t("agentPage.archive.title", g)}
      locked={pending}
      bottom={
        deps.isError ? (
          <Button
            wide
            variant="secondary"
            label={t("agentPage.archive.deps.retry")}
            loading={deps.isFetching}
            onPress={() => void deps.refetch()}
          />
        ) : (
          <>
            {blocked.length > 0 && (
              <Text tone="danger" accessibilityLiveRegion="polite">
                {t("agentPage.archive.deps.missing", {
                  groups: blocked.map((b) => t(`agentPage.archive.deps.groups.${b}`)).join(", "),
                })}
              </Text>
            )}
            {error && (
              <Text tone="danger" accessibilityLiveRegion="polite">
                {errorText(t, error, i18n.language)}
              </Text>
            )}
            <Button
              wide
              variant="primary"
              label={t("agentPage.archive.button")}
              disabled={disabled}
              loading={pending}
              onPress={submit}
            />
          </>
        )
      }
    >
      <Text>{t("agentPage.archive.text", g)}</Text>
      {deps.isPending ? (
        <GroupedFooter>{t("agentPage.archive.deps.loading", g)}</GroupedFooter>
      ) : deps.isError ? (
        <Text tone="danger" accessibilityLiveRegion="polite">
          {t("agentPage.archive.deps.failed", g)} {errorText(t, deps.error, i18n.language)}
        </Text>
      ) : data ? (
        <>
          <GroupedFooter>
            {pendingArchiveGroups(data).length
              ? t("agentPage.archive.deps.intro", g)
              : t("agentPage.archive.deps.none", g)}
          </GroupedFooter>
          {ARCHIVE_GROUPS.map(renderGroup)}
        </>
      ) : null}
    </SettingsPage>
  );
}
