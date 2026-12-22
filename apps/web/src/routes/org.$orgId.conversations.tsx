import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { ConversationsPage } from "@/pages/ConversationsPage";

/** Conversas on a phone: the conversation list, apart from Início's summary. */
export const Route = createFileRoute("/org/$orgId/conversations")({
  component: () => (
    <Main>
      <ConversationsPage />
    </Main>
  ),
});
