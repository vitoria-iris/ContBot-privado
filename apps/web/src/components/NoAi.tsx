import type { Message } from "@contobot/client";
import {
  keys,
  useAiAccounts,
  useAiStatus,
  useAuthConfig,
  useHouseAi,
  useMessages,
  useSetHouseAi,
  useThreadMessages,
} from "@contobot/client";
import { withoutApiKeys } from "@contobot/client/lib/api-key-text";
import { managesAgent } from "@contobot/client/lib/audience";
import type { BillingHold } from "@contobot/client/lib/billing";
import { errorText, FIX_BRAIN_SCREEN, failedRunFix } from "@contobot/client/lib/errors";
import { agentGrammar } from "@contobot/client/lib/grammar";
import {
  aiStateOf,
  cheapestWayOut,
  houseWayOut,
  keptCardState,
  kindOf,
  mayConnectAi,
  type NoAiCard as NoAiCardMeta,
  noAiCardOf,
  noAiLineKey,
  noAiStatusKey,
  type OwnSignInElsewhere,
  ownSignInElsewhere,
  type PlanChoice,
  planLabel,
  planLineFix,
  planLineKey,
  planLinePasses,
  planOfKind,
  type RightHandPlanLine,
  type StandIn,
  signInAgainPlan,
  standInKey,
  standInVia,
  thinkOnOwnSignIn,
} from "@contobot/client/lib/no-ai";
import { can } from "@contobot/client/lib/permissions";
import { isRightHand } from "@contobot/client/lib/right-hand";
import { modeKey } from "@contobot/client/lib/workspace-mode";
import { Button, Chip, Dialog, DialogFooter, EventPill, EventPillAction, Icon, InfoHint } from "@contobot/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { lazy, type ReactNode, Suspense, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "@/api/context";
import { usePlanHold } from "@/components/ai/plan-hold";
import { useOpenBilling } from "@/components/BillingLinkButton";
import { useConnectAi } from "@/components/ConnectAi";
import { useOrg } from "@/components/org-context";
import { RequestDone, RequestNote, RequestOpen } from "@/components/RequestCard";
import { useComputerEdition } from "@/components/WorkspaceComputer";
import { useDirectory } from "@/hooks/useDirectory";
import { useToast } from "@/lib/toast";

const LazyTeamTemplatesDialog = lazy(() =>
  import("@/components/TeamPlan").then((m) => ({ default: m.TeamTemplatesDialog })),
);

import { usePaidReturn } from "@/lib/paid-return";
import { STORAGE_KEYS, sessionStore } from "@/lib/storage";
import "./no-ai.css";
import { CreditsLink } from "@/components/wallet/wallet-links";

/*
 * No AI connected (ADR 0061), wherever it shows: above the composer, the agent's card in the
 * conversation, a "Sem IA" chip by its name, and the check before a message with an API key goes out.
 */

/**
 * Above the composer: this DM's agent has no AI, or (anywhere with agents) the organization has none, its ⓘ saying
 * it can also be asked for in the chat. Everyone sees it; the dialog says what each person may connect.
 */
export function NoAiBanner({ agentIds, dmAgentId }: { agentIds: string[]; dmAgentId?: string }) {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const dir = useDirectory(org.id);
  const status = useAiStatus(org.id);
  const connect = useConnectAi();
  const held = usePlanHold() !== null;
  // On a billing hold an AI comes after the plan: the agent's card and the hold's banner say so.
  if (!status.data || !connect || held) return null;
  if (dmAgentId) {
    if (aiStateOf(status.data, dmAgentId) !== "no_ai") return null;
    const agent = dir.agentById.get(dmAgentId);
    const name = agent?.name ?? t("channel.unknownAgent");
    return (
      <div className="noai-banner ac-actline" role="status">
        <span className="noai-banner__text ac-iconline">
          <Icon name="plug" size={16} />
          <b>{t(noAiStatusKey(status.data, dmAgentId), agentGrammar(name))}</b>
        </span>
        {mayConnectAi(agent, me.user.id, org) && (
          <Button size="sm" onClick={() => connect.open({ agentId: dmAgentId, chat: true })}>
            {t("noAi.action")}
          </Button>
        )}
      </div>
    );
  }
  if (status.data.any || agentIds.length === 0) return null;
  const action = t("noAi.banner.orgAction");
  // The workspace has no AI at all: Connect for the whole team, whoever is in the channel (ADR 0160, "For the whole
  // team"). Only someone else's agent alone in it opens its own dialog, which says who connects it.
  const lone = agentIds.length === 1 ? dir.agentById.get(agentIds[0] ?? "") : undefined;
  const theirs = lone !== undefined && lone.ownerUserId !== me.user.id && !isRightHand(lone);
  return (
    <div className="noai-banner ac-actline" role="status">
      <span className="noai-banner__text ac-iconline">
        <Icon name="plug" size={16} />
        {/* Asking in the chat is understood only where Jev reads the message (`ai-intent.ts`). */}
        {status.data.routing?.by === "jev" ? (
          <span className="ac-hintline">
            <b>{t("noAi.banner.org")}</b>
            {/* Named by its topic, the button's: the line beside it is a whole sentence. */}
            <InfoHint name={t("common.about", { label: action })}>{t("noAi.banner.orgHint")}</InfoHint>
          </span>
        ) : (
          <b>{t("noAi.banner.org")}</b>
        )}
      </span>
      <Button size="sm" onClick={() => connect.open(theirs ? { agentId: lone.id } : {})}>
        {action}
      </Button>
    </div>
  );
}

/**
 * The agent's pill in the conversation (`meta.noAi`): it won't answer, waiting for the viewer with "Connect" at the
 * step the message asked for, or for whoever may connect (a quiet mark and who that is, under it). Once its agent has
 * an AI, a decided request's pill with "Answer now" (it answers by itself when connected from here).
 */
export function NoAiCard({ message }: { message: Message }) {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const dir = useDirectory(org.id);
  const status = useAiStatus(org.id);
  const connect = useConnectAi();
  const hold = usePlanHold();
  const card = noAiCardOf(message.meta);
  const houseWay = useHouseWay(card ? dir.agentById.get(card.agentId) : undefined);
  const ownSignIn = useOwnSignInOffer(card, message.id);
  if (!card) return null;
  if (card.standIn) return <StandInLine agentId={card.agentId} standIn={card.standIn} />;
  // Any card on a billing hold is the wall: a Connect or a key from before it leads nowhere until the plan.
  if (card.held || hold) return <KeptCard message={message} card={card} hold={hold} />;
  if (card.planLine)
    return (
      <PlanLineCard
        message={message}
        agentId={card.agentId}
        line={card.planLine}
        model={card.model}
        modelAuto={card.modelAuto}
        why={card.why}
        owner={card.owner}
        plan={card.plan}
      />
    );
  const agent = dir.agentById.get(card.agentId);
  const name = agent?.name ?? t("channel.unknownAgent");
  const again = signInAgainPlan(card, agent);
  // The computer's own sign-in isn't there: Connect opens on an account of that CLI's plan.
  const plan = card.own ? planOfKind(card.own) : again;
  const answer = connect?.answered[message.id];
  const answering = answer === "answering";
  const state = aiStateOf(status.data, card.agentId);
  const ready = state !== undefined && state !== "no_ai" && answer !== "still_missing";
  // The same people as "Continuar": who asked, the agent's owner or who manages it.
  const mayAnswer = card.forUserId === me.user.id || agent?.ownerUserId === me.user.id || managesAgent(agent);
  const owner = agent?.ownerUserId ? dir.memberById.get(agent.ownerUserId)?.name.split(" ")[0] : undefined;
  const title = answering
    ? t("noAi.card.answering", { name })
    : ready
      ? t("noAi.card.connected", { name })
      : answer === "still_missing"
        ? t("noAi.card.stillMissing", { name })
        : t(noAiLineKey(card), agentGrammar(name));
  // Its agent has an AI now (or is answering): a decided request, one pill with "Answer now" in it.
  if (ready || answering || answer === "pending")
    return (
      <RequestDone
        done
        label={title}
        action={
          connect && !answering && mayAnswer ? (
            <EventPillAction disabled={answer === "pending"} onClick={() => connect.answer(message.id)}>
              {t("noAi.card.answerNow")}
            </EventPillAction>
          ) : undefined
        }
      >
        {title}
      </RequestDone>
    );
  const mine = connect !== null && mayConnectAi(agent, me.user.id, org);
  // The Doug with nothing at all to think with: the cheapest way out first (`cheapestWayOut`), never over Sign in again.
  const cheap = !plan ? cheapestWayOut(agent, me.user.id, org) : null;
  const house = !plan && mine ? houseWay : null;
  const offer = mine ? ownSignIn.offer(plan) : null;
  return (
    <RequestOpen
      mine={mine}
      icon="plug"
      label={title}
      action={
        connect && mine ? (
          <>
            {offer && (
              <EventPillAction primary disabled={ownSignIn.busy} onClick={() => void ownSignIn.move(offer)}>
                {t("noAi.useOwn", { plan: planLabel(t, planOfKind(offer.kind)), computer: offer.name })}
              </EventPillAction>
            )}
            {cheap && (
              <EventPillAction
                primary={!offer}
                disabled={ownSignIn.busy}
                onClick={() => connect.open({ agentId: card.agentId, plan: cheap, from: message.id })}
              >
                {t("noAi.cheapest.action")}
              </EventPillAction>
            )}
            {house?.pill}
            <EventPillAction
              primary={!cheap && !offer}
              disabled={ownSignIn.busy}
              onClick={() =>
                connect.open({
                  intent: card.intent,
                  provider: card.provider,
                  agentId: card.agentId,
                  from: message.id,
                  ...(plan ? { plan } : {}),
                })
              }
            >
              {t(again ? "agentPage.work.brain.signInAgain" : "noAi.action")}
            </EventPillAction>
          </>
        ) : undefined
      }
      below={
        connect && !mine ? (
          <span>{owner ? t("noAi.locked", { name, owner }) : t("noAi.lockedAdmins")}</span>
        ) : connect && house?.line ? (
          house.line
        ) : connect && cheap ? (
          <span>{t("noAi.cheapest.hint")}</span>
        ) : undefined
      }
    >
      {title}
    </RequestOpen>
  );
}

/**
 * The house AI on the Doug's card (docs/adr/doug-0047-house-ai.md, `houseWayOut`): "Turn on the reserve AI" beside the
 * other ways out, or where it is on and can't answer, why, with the way to credits. Null where it doesn't apply.
 */
function useHouseWay(agent: Parameters<typeof houseWayOut>[0], line?: RightHandPlanLine) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const house = useHouseAi(org.id, isRightHand(agent));
  const set = useSetHouseAi(org.id);
  const way = houseWayOut(agent, house.data, line);
  if (!way) return null;
  if (way === "turn_on")
    return {
      pill: (
        <EventPillAction disabled={set.isPending} onClick={() => set.mutate({ on: true })}>
          {t("noAi.house.turnOn")}
        </EventPillAction>
      ),
      line: <span>{t("noAi.house.hint")}</span>,
    };
  return {
    pill: null,
    line: (
      <span>
        {t(way === "empty" ? "noAi.house.empty" : "noAi.house.limit")} <CreditsLink>{t("noAi.house.buy")}</CreditsLink>
      </span>
    ),
  };
}

/**
 * "Use Claude on MacBook": on a self-hosted server, the agent's owner with a computer of theirs whose Claude Code or
 * Codex is signed in moves the agent there in one click (`ownSignInElsewhere`), then it answers the message.
 */
function useOwnSignInOffer(card: NoAiCardMeta | null, messageId: string) {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const connect = useConnectAi();
  const dir = useDirectory(org.id);
  const edition = useComputerEdition(org.id);
  const agent = card ? dir.agentById.get(card.agentId) : undefined;
  const asks = edition === "selfhost" && agent?.ownerUserId === me.user.id;
  const computers = useAiAccounts(org.id, asks).data?.computers;
  const [busy, setBusy] = useState(false);
  const offer = (plan: PlanChoice | null) =>
    ownSignInElsewhere({ agent, meId: me.user.id, computers, edition, kind: card?.own ?? (plan && kindOf(plan)) });
  const move = async (to: OwnSignInElsewhere) => {
    if (!card) return;
    setBusy(true);
    try {
      await thinkOnOwnSignIn(api, org.id, card.agentId, to);
      for (const key of [
        keys.aiStatus(org.id),
        keys.agentBrain(org.id, card.agentId),
        keys.computer(org.id, card.agentId),
        keys.agents(org.id),
      ])
        void qc.invalidateQueries({ queryKey: key });
      await connect?.answer(messageId);
    } catch (e) {
      toast.show(errorText(t, e), "error");
    } finally {
      setBusy(false);
    }
  };
  return { offer, move, busy };
}

/**
 * The wall (ADR 0079 §6): an agent kept the person's message for after the plan. It follows the message from there
 * (`keptCardState`): a note with the way to the plans, then one with Connect for the whole team, and once an AI is
 * there, from wherever it was connected, opening the conversation starts the answer with no click.
 */
function KeptCard({ message, card, hold }: { message: Message; card: NoAiCardMeta; hold: BillingHold | null }) {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const dir = useDirectory(org.id);
  const status = useAiStatus(org.id);
  const connect = useConnectAi();
  // A card in a thread is answered there.
  const channel = useMessages(org.id, message.channelId, !message.threadId).data;
  const thread = useThreadMessages(org.id, message.threadId ? message.channelId : undefined, message.threadId ?? "");
  const messages = message.threadId ? thread.data : channel;
  const billingUrl = useAuthConfig().data?.billingUrl;
  const paid = usePaidReturn(org.id, hold !== null);
  const billing = useOpenBilling(org.id, "hold");
  const edition = useComputerEdition(org.id);
  const [templates, setTemplates] = useState(false);
  const agent = dir.agentById.get(card.agentId);
  const name = agent?.name ?? t("channel.unknownAgent");
  const ai = aiStateOf(status.data, card.agentId);
  const state = keptCardState({ hold, paid, ready: ai !== undefined && ai !== "no_ai" });
  const answer = connect?.answered[message.id];
  const mayAnswer = card.forUserId === me.user.id || agent?.ownerUserId === me.user.id || managesAgent(agent);
  const replied = messages?.some(
    (m) => m.author.id === card.agentId && m.createdAt > message.createdAt && !noAiCardOf(m.meta),
  );
  const asked = `${STORAGE_KEYS.noAiOpened}.answer.${message.id}`;
  const starts =
    state === "answer" && mayAnswer && replied === false && !answer && connect !== null && !sessionStore.get(asked);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `connect` changes with each answer; once per card here
  useEffect(() => {
    if (!starts) return;
    sessionStore.set(asked, "1");
    void connect?.answer(message.id);
  }, [starts, message.id]);
  // Not known yet: no moment of "Plano ativo" on a card an AI has long answered.
  if (state === "connect" && !status.data) return null;
  if (state === "answer") {
    const answering = !replied && (starts || answer === "answering" || answer === "pending");
    const title = t(answering ? "noAi.card.answering" : "noAi.card.connected", { name });
    return (
      <RequestDone
        done
        label={title}
        action={
          // The start refused, or it isn't this person's to start: never a promise with nothing behind it.
          !answering && !replied && mayAnswer && connect ? (
            <EventPillAction onClick={() => connect.answer(message.id)}>{t("noAi.card.answerNow")}</EventPillAction>
          ) : undefined
        }
      >
        {title}
      </RequestDone>
    );
  }
  if (state === "connect") {
    const mine = connect !== null && mayConnectAi(agent, me.user.id, org);
    return (
      <RequestNote
        agent={agent}
        title={t("noAi.kept.activeTitle")}
        actions={
          connect && mine ? (
            <Button size="sm" variant="primary" onClick={() => connect.open({ from: message.id })}>
              {t("noAi.action")}
            </Button>
          ) : undefined
        }
      >
        {connect && !mine ? t("noAi.lockedAdmins") : t("noAi.kept.activeLine", { name })}
      </RequestNote>
    );
  }
  // `hold` is there: without one the card is past the wall (`keptCardState`).
  const code = hold ?? "payment";
  const canPay = can(org, "manage_billing") && Boolean(billingUrl);
  // With no team yet, the way to one needs no model.
  const noTeam = state === "held" && isRightHand(agent) && can(org, "create_agents") && dir.agents.every(isRightHand);
  const pays = state === "held" && canPay;
  return (
    <>
      <RequestNote
        agent={agent}
        title={t("noAi.kept.title")}
        // What the plan brings names the computer, which only a server that gives workspaces one has.
        hint={t(code === "payment" && edition === "cloud" ? "noAi.kept.plan" : "standing.billing.sub")}
        actions={
          pays || noTeam ? (
            <>
              {pays && (
                <Button size="sm" variant="primary" loading={billing.isPending} onClick={() => billing.mutate()}>
                  {t(`standing.billing.cta.${code}`)}
                </Button>
              )}
              {noTeam && (
                <Button
                  size="sm"
                  variant={pays ? "ghost" : "primary"}
                  disabled={billing.isPending}
                  onClick={() => setTemplates(true)}
                >
                  {t(modeKey(org, "teamPlan.start.templates"))}
                </Button>
              )}
            </>
          ) : undefined
        }
      >
        {state === "held" && !can(org, "manage_billing") ? t("noAi.kept.askAdmin") : t(`noAi.kept.wait.${code}`)}
      </RequestNote>
      {noTeam && templates && (
        <Suspense fallback={null}>
          <LazyTeamTemplatesDialog open={templates} onClose={() => setTemplates(false)} />
        </Suspense>
      )}
    </>
  );
}

/**
 * The right hand answered with another AI than its plan (ADR 0137 §7, amended 2026-11-15): a quiet pill under its
 * reply saying with what and why, and "Change", which opens its page where each person sets their own AI and admins
 * the workspace's.
 */
function StandInLine({ agentId, standIn }: { agentId: string; standIn: StandIn }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  return (
    <EventPill
      className="noai-standin"
      mark={<Icon name="info" size={14} />}
      actions={
        <EventPillAction
          onClick={() =>
            void navigate({
              to: "/org/$orgId/agents/$agentId",
              params: { orgId: org.id, agentId },
              search: { tab: "settings" },
            })
          }
        >
          {t("chat.standIn.change")}
        </EventPillAction>
      }
    >
      {t(standInKey(standIn.why), { via: standInVia(t, standIn), plan: standIn.plan })}
    </EventPill>
  );
}

/**
 * The team's right hand on a plan that can't think now (ADR 0137 §7): one waiting pill saying why, with the way to an
 * API key (on a billing hold the wall stands in its place, `KeptCard`). Once it can think again, a decided pill with
 * "Answer now".
 */
function PlanLineCard({
  message,
  agentId,
  line,
  model,
  modelAuto,
  why,
  owner,
  plan,
}: {
  message: Message;
  agentId: string;
  line: RightHandPlanLine;
  model?: string;
  modelAuto?: true;
  why?: string;
  owner?: string;
  plan?: string;
}) {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const dir = useDirectory(org.id);
  const status = useAiStatus(org.id);
  const connect = useConnectAi();
  const agent = dir.agentById.get(agentId);
  const name = agent?.name ?? t("channel.unknownAgent");
  const ready = aiStateOf(status.data, agentId) === "ready" && planLinePasses(line);
  const fix = planLineFix(line, agent, me.user.id, org);
  const houseWay = useHouseWay(agent, line);
  // It can think again: a decided request, one pill with "Answer now" in it.
  if (ready)
    return (
      <RequestDone
        done
        label={t("noAi.card.connected", { name })}
        action={
          connect ? (
            <EventPillAction onClick={() => connect.answer(message.id)}>{t("noAi.card.answerNow")}</EventPillAction>
          ) : undefined
        }
      >
        {t("noAi.card.connected", { name })}
      </RequestDone>
    );
  const sentence = t(planLineKey(line, why, modelAuto), { name, model, why, owner, plan });
  const mine = connect !== null && (fix === "connectMine" || fix === "useKey");
  // Nothing else could think for the Doug (ADR doug-0003, addendum 2026-11-20): the cheapest way out comes first.
  const cheap = mine ? cheapestWayOut(agent, me.user.id, org, line) : null;
  const house = mine ? houseWay : null;
  const cheapest = connect && cheap && (
    <EventPillAction primary onClick={() => connect.open({ agentId, plan: cheap, from: message.id })}>
      {t("noAi.cheapest.action")}
    </EventPillAction>
  );
  return (
    <RequestOpen
      mine={mine}
      icon="plug"
      label={sentence}
      action={
        // The workspace's plan serves only its owner: the person's own plan answers them (ADR 0137 §11).
        connect && fix === "connectMine" ? (
          <>
            {cheapest}
            {house?.pill}
            <EventPillAction
              primary={!cheap}
              onClick={() => connect.open({ agentId, from: message.id, scope: "mine" })}
            >
              {t("rightHand.settings.connectMine")}
            </EventPillAction>
          </>
        ) : connect && fix === "useKey" ? (
          <>
            {cheapest}
            {house?.pill}
            <EventPillAction
              primary={!cheap}
              onClick={() => connect.open({ agentId, intent: "api_key", from: message.id })}
            >
              {t("noAi.rightHand.useKey")}
            </EventPillAction>
          </>
        ) : undefined
      }
      below={
        connect && fix !== "connectMine" && fix !== "useKey" ? (
          <span>{t("noAi.lockedAdmins")}</span>
        ) : house?.line ? (
          house.line
        ) : cheap ? (
          <span>{t("noAi.cheapest.hint")}</span>
        ) : undefined
      }
    >
      {sentence}
    </RequestOpen>
  );
}

/**
 * Beside a failed run's reason: the one thing that fixes it, for who can do it, a key (the Connect dialog), another
 * model or another account ("Quem pensa" on that screen).
 */
export function FailedRunFix({
  code,
  params,
  agentId,
  line,
}: {
  code: string | undefined;
  params?: Record<string, unknown>;
  agentId: string;
  /** Under a message, beside its reason: a word of that line (`line` sets it off), not a button. */
  line?: (control: ReactNode) => ReactNode;
}) {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const dir = useDirectory(org.id);
  const connect = useConnectAi();
  const held = usePlanHold() !== null;
  const agent = dir.agentById.get(agentId);
  const fix = failedRunFix(
    code,
    {
      keys: can(org, "manage_credentials") && !held,
      admin: managesAgent(agent),
      owner: agent?.ownerUserId === me.user.id,
    },
    params,
  );
  const set = line ?? ((control: ReactNode) => control);
  if (fix === "useKey" && connect) {
    const open = () => connect.open({ agentId, intent: "api_key" });
    return set(
      line ? (
        <button type="button" className="ac-receipt__action" onClick={open}>
          {t("noAi.rightHand.useKey")}
        </button>
      ) : (
        <Button size="sm" onClick={open}>
          {t("noAi.rightHand.useKey")}
        </Button>
      ),
    );
  }
  if (fix !== "changeModel" && fix !== "changeAccount") return null;
  return set(
    <Link
      to="/org/$orgId/agents/$agentId"
      params={{ orgId: org.id, agentId }}
      search={{ tab: "settings", sec: "brain", brain: FIX_BRAIN_SCREEN[fix] }}
      className={line ? "ac-receipt__action" : "ac-btn ac-btn--sm"}
    >
      {t(`usageCard.${fix}`)}
    </Link>,
  );
}

/** "Sem IA" by an agent's name (its page, its profile card); it opens Connect. */
export function NoAiChip({ agentId }: { agentId: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const status = useAiStatus(org.id);
  const connect = useConnectAi();
  const held = usePlanHold() !== null;
  if (held || aiStateOf(status.data, agentId) !== "no_ai") return null;
  const chip = (
    <Chip icon="plug" tone="waiting">
      {t("noAi.chip")}
    </Chip>
  );
  if (!connect) return chip;
  return (
    <button type="button" className="noai-chip" onClick={() => connect.open({ agentId })}>
      {chip}
    </button>
  );
}

/**
 * "Isso parece uma chave de API": before a message with a key goes out (everyone in the chat would read
 * it). Nothing is sent until the person picks; an admin can save it as the organization's key instead.
 */
export function KeyGuardDialog({
  ask,
  onSend,
  onEdit,
  onClose,
}: {
  ask: { text: string; key: string } | null;
  onSend: () => void;
  /** The text without the key, back in the composer. */
  onEdit: (text: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const connect = useConnectAi();
  const held = usePlanHold() !== null;
  const admin = connect !== null && can(org, "manage_credentials") && !held;
  return (
    <Dialog
      open={ask !== null}
      onOpenChange={(o) => !o && onClose()}
      title={t("keyGuard.title")}
      description={admin ? t("keyGuard.text") : t("keyGuard.textMember")}
      closeLabel={t("common.close")}
      width={480}
    >
      <DialogFooter>
        <Button onClick={onSend}>{t("keyGuard.send")}</Button>
        <Button variant={admin ? "default" : "primary"} onClick={() => ask && onEdit(withoutApiKeys(ask.text))}>
          {t("keyGuard.remove")}
        </Button>
        {admin && (
          <Button
            variant="primary"
            icon="key"
            onClick={() => {
              if (!ask) return;
              onEdit(withoutApiKeys(ask.text));
              connect.open({ intent: "api_key", apiKey: ask.key });
            }}
          >
            {t("keyGuard.save")}
          </Button>
        )}
      </DialogFooter>
    </Dialog>
  );
}

export { useNoAiAutoOpen } from "./useNoAiAutoOpen";
