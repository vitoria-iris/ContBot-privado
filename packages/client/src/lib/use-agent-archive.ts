import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useApi } from "../api/context";
import { ApiError } from "../api/http";
import { keys } from "../api/keys";
import {
  type AgentArchivePlan,
  type ArchiveChoice,
  type ArchiveChoices,
  type ArchiveGroup,
  archivePlanOf,
  missingArchiveDecisions,
  refusedArchiveGroups,
} from "./agent-archive";

/** A decision applies only to the work the person saw, including across a background refresh. */
export function useAgentArchive(orgId: string, agentId: string | null, onArchived: () => void) {
  const api = useApi();
  const qc = useQueryClient();
  const [review, setReview] = useState<{ revision: string; choices: ArchiveChoices }>();
  const [tried, setTried] = useState(false);
  const deps = useQuery({
    queryKey: ["agent-archive-dependencies", orgId, agentId],
    queryFn: () => api.agents.archiveDependencies(orgId, agentId ?? ""),
    enabled: agentId !== null,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const data = deps.isError ? undefined : deps.data;
  const choices: ArchiveChoices = review && review.revision === data?.revision ? review.choices : {};
  const archive = useMutation({
    mutationFn: (plan: AgentArchivePlan) => api.agents.archiveWith(orgId, agentId ?? "", plan),
    onSuccess: () => {
      for (const key of [keys.agents, keys.team, keys.channels, keys.routines, keys.issues, keys.approvals]) {
        void qc.invalidateQueries({ queryKey: key(orgId) });
      }
      reset();
      onArchived();
    },
    onError: (e) => {
      if (
        e instanceof ApiError &&
        (e.code === "agent.dependencies_changed" || e.code === "agent.dependencies_required")
      ) {
        setReview(undefined);
        void deps.refetch();
      }
    },
  });
  const reset = () => {
    setReview(undefined);
    setTried(false);
    archive.reset();
  };
  const choose = (group: ArchiveGroup, choice: ArchiveChoice) => {
    if (!data) return;
    archive.reset();
    setReview({ revision: data.revision, choices: { ...choices, [group]: choice } });
  };
  const refused =
    archive.error instanceof ApiError && archive.error.code === "agent.dependencies_required"
      ? refusedArchiveGroups(archive.error.params)
      : [];
  const missing = tried && data ? missingArchiveDecisions(data, choices) : [];
  const blocked = [...new Set([...missing, ...refused])];
  const error = refused.length ? null : archive.error;
  const disabled = !data || deps.isFetching || archive.isPending;
  const submit = () => {
    if (disabled || !data) return;
    setTried(true);
    const plan = archivePlanOf(data, choices);
    if (plan) archive.mutate(plan);
  };
  return { deps, data, choices, choose, blocked, error, submit, disabled, pending: archive.isPending, reset };
}
