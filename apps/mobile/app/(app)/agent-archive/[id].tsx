import { useLocalSearchParams } from "expo-router";
import { AgentArchiveScreen } from "@/features/agents/AgentArchiveScreen";

export default function AgentArchiveRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <AgentArchiveScreen key={id} id={id ?? ""} />;
}
