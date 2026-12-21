import type { BrainEffort } from "@contobot/adapters";
import {
  type ModelMessage,
  modelProvider,
  ProviderError,
  type SystemBlock,
  type ToolSpec,
  toolCountRefusal,
  toolLimitOf,
} from "@contobot/providers";
import type { Agent } from "../agents";
import { turnNotes } from "../context";
import { cutOldToolSteps } from "../context-budget";
import type { GatewayResult, ModelGateway } from "../gateway";
import { type PrefixHashes, prefixHashes } from "../prompt-prefix";
import { apiToolSchema, capTools } from "../tools/directory";
import {
  type CutReply,
  continuationMessages,
  continuationRoom,
  joinedContent,
  MAX_CONTINUATIONS,
  seamedDeltas,
  seamOf,
} from "./cut-reply";
import type { Brain, BrainEvent, BrainIO, BrainTurn } from "./types";

/**
 * The full conversation of the run as the model sees it (`Transcript.system`
 * and `.messages`): system blocks with cache breakpoints, and messages with
 * every block (tool calls, tool results, opaque provider blocks such as
 * thinking). `BrainTurn` carries a flattened text view of it for computer
 * brains; the model brain needs the exact blocks so resumes and prompt caches
 * stay valid, so it reads them here.
 */
export interface ModelConversation {
  system: SystemBlock[];
  messages: ModelMessage[];
  /** The trigger's message: the per-turn notes follow its text there (`turnNotes`); absent: in the system. */
  notesAt?: number;
}

export interface ModelBrainOptions {
  gateway: ModelGateway;
  /** The agent row (saves the gateway a lookup). */
  agent: Agent;
  maxOutputTokens: number;
  /** Read at the start of every turn (the engine appends to the same transcript between turns). */
  conversation(): ModelConversation;
  /** The agent's conversation, the same on each of its calls (`StreamOptions.session`). */
  session?: string;
  /** How long Claude's API keeps the prompt up to the conversation (`promptCacheTtl`); absent: 5 minutes. */
  cacheTtl?: "1h";
  /**
   * The run's tools within `max`, for this turn and its next ones, when the provider refused a request for listing
   * more (the last groups behind `find_tools`). Absent: the turn's own list, cut.
   */
  fewerTools?(max: number): BrainTurn["tools"];
}

/**
 * Today's model step behind the `Brain` interface (ADR 0032): one call to the
 * Model Gateway per turn — budget reserved before the call, usage and cost
 * recorded by the gateway with `org_id`, `agent_id` and `run_id`, deltas
 * streamed — turned into neutral events.
 *
 * One `run()` is one model call. Tool calls are yielded without `executed`:
 * the engine runs them through the Tool Gateway, appends the results to the
 * transcript and calls `run()` again (the loop, its limits and pauses live in
 * the engine). `io.executeTool` is not used by this brain.
 *
 * Failures are thrown, not yielded as `error` events, so the engine classifies
 * them exactly as before the refactor (budget, credential, permanent provider
 * errors fail the run; transient ones retry the job).
 *
 * The gateway's full result (content blocks, stop reason, usage record and
 * cost) is kept in `last` for the engine: the transcript and the `model_call`
 * step need more than the neutral events carry.
 */
export class ModelBrain implements Brain {
  readonly kind = "model" as const;
  /** The gateway result of the last completed `run()`: one result for a reply taken up again after a cut. */
  last: GatewayResult | null = null;
  /** The last `run()`'s reply was cut by the output limit: what its continuations came to. Null: it wasn't. */
  cut: CutReply | null = null;
  /** The prompt-cache prefix the last `run()` sent, segment by segment (`prompt-prefix.ts`). */
  prefix: PrefixHashes | null = null;
  /** The most tools a request may list: the model's API's cap (`toolLimitOf`), or a lower one it refused a request over. */
  private maxTools: number | null;

  constructor(private readonly options: ModelBrainOptions) {
    this.maxTools = toolLimitOf(options.agent.model);
  }

  run(turn: BrainTurn, io: BrainIO): AsyncIterable<BrainEvent> {
    return this.turn(turn, io);
  }

  /** The gateway call a turn makes, as sent (a pre-warm sends the same with no output). */
  private request(turn: BrainTurn) {
    const { agent } = this.options;
    const conversation = this.options.conversation();
    const { system, notesAt } = conversation;
    const messages = cutOldToolSteps(conversation.messages, turn.tools);
    const laid = turnNotes(system, notesAt, messages);
    // Never more than the API takes: the engine lists fewer first (`groupsWithin`), this is the last guard.
    const listed = this.maxTools === null ? turn.tools : capTools(turn.tools, this.maxTools);
    const specs: ToolSpec[] = listed.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: apiToolSchema(t.inputSchema),
      ...(t.stable ? { stable: true } : {}),
    }));
    return {
      orgId: turn.orgId,
      agentId: turn.agentId,
      agent,
      runId: turn.runId,
      personId: turn.personId ?? null,
      personWaiting: turn.personWaiting ?? false,
      system: laid.system,
      messages: laid.messages ?? messages,
      ...(laid.notes ? { notes: laid.notes } : {}),
      tools: specs.length > 0 ? specs : undefined,
      // The agent's effort, or "Automático"'s; the API takes low, medium and high.
      ...(turn.effort ? { effort: apiEffort(turn.effort) } : {}),
      // An hour in a conversation, so a message after a pause reads it (`promptCacheTtl`).
      ...(this.options.cacheTtl ? { cacheTtl: this.options.cacheTtl } : {}),
      ...(this.options.session ? { session: this.options.session } : {}),
    };
  }

  /**
   * Writes the first turn's prompt to the provider's cache while the run waits for the person's next message
   * (token-trim B10): Claude's own API only, through the gateway (budget, usage and cost recorded), never failing.
   */
  async prewarm(turn: BrainTurn): Promise<void> {
    if (modelProvider(this.options.agent.model) !== "anthropic") return;
    await this.options.gateway.stream({ ...this.request(turn), maxTokens: 0, onDelta: () => {} }).catch(() => {});
  }

  private async *turn(turn: BrainTurn, io: BrainIO): AsyncGenerator<BrainEvent> {
    const { gateway, maxOutputTokens } = this.options;
    this.last = null;
    this.cut = null;
    let request = this.request(turn);
    this.prefix = prefixHashes({ ...request, model: this.options.agent.model });
    /** The words of the reply so far, across its calls. */
    let written = "";
    let last: GatewayResult | null = null;
    const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
    let longWrites = 0;
    let cost = 0;
    let thinking: GatewayResult["thinking"];
    let imagesLeftOut = false;
    let failed = false;
    let calls = 0;
    // A reply the output limit cut is asked for again, with more room, from where it stopped
    // (docs/adr/doug-0208-cut-replies.md): a reply that ends on its own makes one call, as always.
    for (let n = 0; n <= MAX_CONTINUATIONS; n++) {
      const deltas = eventQueue<BrainEvent>();
      const before = written;
      const seam = n === 0 ? null : seamedDeltas(before, (text) => deltas.push({ type: "text_delta", text }));
      const send = () =>
        gateway.stream({
          ...request,
          ...(n === 0 ? {} : { messages: continuationMessages(request.messages, before) }),
          maxTokens: continuationRoom(maxOutputTokens, n),
          onDelta: (text) => (seam ? seam.push(text) : deltas.push({ type: "text_delta", text })),
          signal: io.signal,
          ...(io.firstOutputMs ? { firstOutputMs: io.firstOutputMs } : {}),
        });
      const call = send()
        // Refused for listing too many tools, before anything streamed: once more with fewer, the rest behind
        // `find_tools`.
        .catch((error: unknown) => {
          const sent = this.maxTools === null ? turn.tools.length : Math.min(turn.tools.length, this.maxTools);
          const refusal = n === 0 && error instanceof ProviderError ? toolCountRefusal(error, sent) : null;
          if (!refusal) throw error;
          // No number in its words: half, as with an output cap (`outputCapRefusal`).
          const max = refusal.max ?? Math.floor(sent / 2);
          if (max < 1) throw error;
          this.maxTools = max;
          request = this.request({ ...turn, tools: this.options.fewerTools?.(max) ?? turn.tools });
          this.prefix = prefixHashes({ ...request, model: this.options.agent.model });
          return send();
        })
        .then(
          (result) => {
            seam?.end();
            deltas.end();
            return result;
          },
          (error: unknown) => {
            deltas.fail(error);
            throw error;
          },
        );
      // The failure reaches the consumer through the queue (after the deltas streamed before it).
      call.catch(() => {});
      let result: GatewayResult;
      try {
        yield* deltas.drain();
        result = await call;
      } catch (error) {
        // The first call's failure, or a stop, is the turn's, as before. A continuation that fails leaves the reply
        // where the last cut left it: incomplete, never lost.
        if (n === 0 || io.signal?.aborted) throw error;
        failed = true;
        break;
      }
      last = result;
      calls++;
      usage.inputTokens += result.usage.inputTokens;
      usage.outputTokens += result.usage.outputTokens;
      usage.cacheReadTokens += result.usage.cacheReadTokens;
      usage.cacheWriteTokens += result.usage.cacheWriteTokens;
      longWrites += result.usage.cacheWriteLongTokens ?? 0;
      cost += result.costNanoUsd;
      thinking ??= result.thinking;
      if (result.imagesLeftOut) imagesLeftOut = true;
      written = n === 0 ? result.text : before + result.text.slice(seamOf(before, result.text));
      if (result.stopReason !== "max_tokens" || io.signal?.aborted || n === MAX_CONTINUATIONS) break;
    }
    if (!last) throw new Error("the model brain ended a turn without a call");
    let result: GatewayResult = last;
    // Still cut after its last call (or a continuation failed after a cut): the reply is incomplete.
    const cutAgain = last.stopReason === "max_tokens";
    if (calls > 1 || cutAgain) {
      const lastCall = [...last.content].reverse().find((b) => b.type === "tool_use");
      const droppedCall = cutAgain && lastCall?.type === "tool_use" ? lastCall.name : undefined;
      this.cut = {
        continuations: calls - 1,
        incomplete: cutAgain,
        ...(droppedCall ? { droppedCall } : {}),
        ...(failed ? { failed: true as const } : {}),
      };
      result = {
        ...last,
        text: written,
        content: joinedContent(last.content, written, cutAgain),
        usage: { ...usage, ...(longWrites ? { cacheWriteLongTokens: longWrites } : {}) },
        costNanoUsd: cost,
        ...(thinking ? { thinking } : {}),
        ...(imagesLeftOut ? { imagesLeftOut: true as const } : {}),
      };
    }
    this.last = result;
    yield {
      type: "usage",
      input: result.usage.inputTokens,
      output: result.usage.outputTokens,
      source: "api",
      model: result.model,
    };
    for (const block of result.content) {
      if (block.type === "tool_use") yield { type: "tool_call", id: block.id, name: block.name, input: block.input };
    }
    yield { type: "done", text: result.text };
  }
}

/** A brain effort as the providers take it (`ModelRequest.effort`): `xhigh` and `max` are `high`. */
export const apiEffort = (effort: BrainEffort): "low" | "medium" | "high" =>
  effort === "low" || effort === "medium" ? effort : "high";

/**
 * Callback → async iterator bridge: pushed items are yielded in order; after
 * `fail` the buffered items are still yielded, then the error is thrown.
 */
function eventQueue<T>() {
  const items: T[] = [];
  let closed = false;
  let failure: { error: unknown } | null = null;
  let wake: (() => void) | null = null;
  const notify = () => {
    const w = wake;
    wake = null;
    w?.();
  };
  return {
    push(item: T) {
      if (closed) return;
      items.push(item);
      notify();
    },
    end() {
      closed = true;
      notify();
    },
    fail(error: unknown) {
      failure = { error };
      closed = true;
      notify();
    },
    async *drain(): AsyncGenerator<T> {
      for (;;) {
        while (items.length > 0) yield items.shift() as T;
        if (closed) break;
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
      const failed = failure as { error: unknown } | null;
      if (failed) throw failed.error;
    },
  };
}
