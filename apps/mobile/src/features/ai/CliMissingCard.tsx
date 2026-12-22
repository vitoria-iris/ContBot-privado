import type { MachineAccountKind } from "@contobot/client";
import { type CliSetupTarget, useCliSetup } from "@contobot/client/lib/cli-setup";
import { installableCli } from "@contobot/client/lib/machines";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { serverUrl } from "@/lib/server";
import { Button, InfoHint, Text, useToast } from "@/ui";
import { CommandBlock } from "../settings/parts";
import { useMeId } from "../shared/hooks";
import { useAiOrg } from "./org";
import { InfoCard, OpenPage } from "./parts";

export function CliMissingCard({ kind, ...target }: Omit<CliSetupTarget, "cli"> & { kind: MachineAccountKind }) {
  const cli = installableCli(kind);
  if (!cli || target.machine.kind === "managed") return null;
  return <InstallPanel key={`${target.machine.id}:${cli}:${target.reason}`} cli={cli} {...target} />;
}

function InstallPanel(target: CliSetupTarget) {
  const { t } = useTranslation();
  const { orgId } = useAiOrg();
  const toast = useToast();
  const setup = useCliSetup(target, orgId, useMeId(), serverUrl(), t, (title) => toast({ title }));
  const actions = (
    <View style={{ gap: 8 }}>
      {setup.help ? (
        <Text variant="small" tone="muted">
          {setup.help}
        </Text>
      ) : null}
      {setup.command ? <CommandBlock command={setup.command} /> : null}
      {setup.link ? <OpenPage {...setup.link} primary /> : null}
      {setup.actions.map((action) => (
        <Button
          key={action.label}
          size="sm"
          wide
          variant={action.primary ? "primary" : "secondary"}
          label={action.label}
          disabled={setup.pending || action.disabled}
          loading={action.loading}
          onPress={action.press}
        />
      ))}
    </View>
  );
  return (
    <InfoCard icon={setup.busy ? "clock" : "laptop"} action={actions} live wide>
      {setup.whyClaude ? (
        <InfoHint
          name={t("common.about", { label: setup.program })}
          text={t("connectAi.cli.claudeApp")}
          variant="subhead"
        >
          {setup.text}
        </InfoHint>
      ) : (
        setup.text
      )}
    </InfoCard>
  );
}
