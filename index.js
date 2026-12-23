import { createChain, limitFrom } from "./progress.js";
import { localGlimmer, restore } from "./inherit.js";

const prompts = {
  text: "Continue the original answer immediately after the last visible character. Check the last completed item and any partial word. Output only the missing remainder, preserving the requested format and stopping at the original endpoint. Do not repeat completed items or add a preamble.",
  thinking: "The output limit interrupted the turn before an answer. Use available progress and take the next concrete step or provide the answer now. Avoid restarting the analysis.",
  empty: "The last response was cut short. Resume the original task from the latest confirmed progress and give a concrete result.",
  correct: "The last attempts repeated work without progress. Change approach. Use completed results, avoid repeating actions, and provide the next result or explain the blocker.",
};

function identity(ctx) {
  const model = ctx.model;
  return JSON.stringify([ctx.sessionManager.getSessionId(), model?.provider, model?.api, model?.id, model?.baseUrl]);
}

function classify(message) {
  const text = message.content.filter(b => b.type === "text").map(b => b.text).join("").trim();
  if (text) return { kind: "text", value: text };
  const thinking = message.content.filter(b => b.type === "thinking" && !b.redacted &&
    (!b.thinkingSignature || ["reasoning_content", "reasoning", "reasoning_text"].includes(b.thinkingSignature)))
    .map(b => b.thinking).join("").trim();
  return { kind: thinking ? "thinking" : "empty", value: thinking };
}

function lastVisible(entries) {
  return entries.findLast(entry => entry.messages.length > 0);
}

export default function turnRelay(pi) {
  const limit = limitFrom(process.env.PI_TURNRELAY_LIMIT);
  if (limit === 0) return;
  let candidate;
  let pending;
  let next = createChain(limit);

  function reset() {
    candidate = pending = undefined;
    next = createChain(limit);
  }

  for (const event of ["agent_settled", "session_shutdown", "session_tree", "model_select", "input"]) {
    pi.on(event, reset);
  }

  pi.on("turn_end", (event, ctx) => {
    const message = event.message;
    pending = undefined;
    // Pi rejects incomplete tool calls and schedules its own recovery.
    if (event.outcome !== "completed" || message.role !== "assistant" ||
        message.stopReason !== "length" || event.toolResults.length ||
        message.content.some(block => block.type === "toolCall") || event.continue) {
      reset();
      return;
    }
    candidate = { id: event.messageEntryId, identity: identity(ctx) };
  });

  pi.on("agent_before_settle", (event, ctx) => {
    const turn = candidate;
    candidate = undefined;
    if (!turn || event.outcome !== "completed" || event.continue || ctx.signal?.aborted ||
        event.context.pendingMessages.length || ctx.hasPendingMessages() || turn.identity !== identity(ctx)) return;
    const entry = lastVisible(event.context.contextEntries);
    const message = entry?.messages.at(-1);
    if (!turn.id || entry?.sourceEntry?.id !== turn.id || message?.role !== "assistant" ||
        message.stopReason !== "length" || message.model !== ctx.model?.id ||
        message.provider !== ctx.model?.provider) return;

    const { kind, value } = classify(message);
    const action = next(kind, value);
    if (action === "limit" || action === "pause") {
      ctx.ui.notify(action === "limit" ? "TurnRelay: continuation limit reached."
        : "TurnRelay paused: repeated output after changing approach.", "warning");
      return;
    }
    const prompt = prompts[action];
    if (kind === "thinking" && localGlimmer(ctx.model)) {
      pending = { ...turn, thinking: value, prompt };
    }
    const notice = action === "correct" ? "changing approach" : "continuing truncated response";
    ctx.ui.notify("TurnRelay: " + notice, "info");
    return {
      entries: [...event.entries, {
        type: "custom_message", customType: "pi-turnrelay", content: prompt,
        details: { action, sourceId: turn.id }, display: false,
      }],
      continue: true,
    };
  });

  pi.on("before_provider_request", async (event, ctx) => {
    const transfer = pending;
    pending = undefined;
    if (!transfer || identity(ctx) !== transfer.identity || ctx.signal?.aborted) return;
    const result = await restore(event.payload, ctx.model, transfer, ctx.signal);
    if (!ctx.signal?.aborted && identity(ctx) === transfer.identity) return result;
  });
}
