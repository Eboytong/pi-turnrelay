import test from "node:test";
import assert from "node:assert/strict";
import turnRelay from "../index.js";
import { createChain, limitFrom } from "../progress.js";

function setup(provider = "test-provider", api = "custom") {
  const handlers = {};
  const notices = [];
  const model = { provider, api, id: "test-model",
    contextWindow: 4096, maxTokens: 512 };
  const ctx = {
    model, sessionManager: { getSessionId: () => "one" },
    hasPendingMessages: () => false, ui: { notify: msg => notices.push(msg) },
  };
  const saved = process.env.PI_TURNRELAY_LIMIT;
  delete process.env.PI_TURNRELAY_LIMIT;
  turnRelay({ on: (name, handler) => { handlers[name] = handler; } });
  if (saved !== undefined) process.env.PI_TURNRELAY_LIMIT = saved;
  let sequence = 0;
  function end(content, stopReason = "length") {
    const message = { role: "assistant", model: model.id, provider, stopReason, content };
    const id = String(++sequence);
    const entry = { sourceEntry: { id }, messages: [message] };
    const event = {
      message, messageEntryId: id, outcome: "completed", toolResults: [], entries: [],
      context: { contextEntries: [entry], pendingMessages: [] },
    };
    handlers.turn_end(event, ctx);
    return event;
  }
  return { end, settle: event => handlers.agent_before_settle(event, ctx), handlers, ctx, notices };
}

const text = [{ type: "text", text: "Incomplete sentence" }];
const thought = [{ type: "thinking", thinking: "intermediate" }];

for (const api of ["openai-completions", "openai-responses", "anthropic-messages", "google-generative-ai", "custom"]) {
  test(api + " resumes normalized length exactly once", () => {
    const { end, settle } = setup("other", api);
    const e = end(text);
    e.entries.push({ type: "custom", customType: "external" });
    const result = settle(e);
    assert.equal(result.continue, true);
    assert.equal(result.entries[0], e.entries[0]);
    assert.equal(result.entries[1].display, false);
    assert.equal(result.entries[1].details.action, "text");
    assert.equal(settle(e), undefined);
  });
}

test("leave native recovery, cancellations and queued messages alone", () => {
  const { end, settle, ctx } = setup();
  for (const reason of ["stop", "error", "aborted", "toolUse"]) assert.equal(settle(end(text, reason)), undefined);
  assert.equal(settle(end([{ type: "toolCall" }])), undefined);
  assert.equal(settle({ ...end(text), continue: true }), undefined);
  assert.equal(settle({ ...end(text), outcome: "aborted" }), undefined);
  const stale = end(text);
  stale.context.contextEntries[0].messages = [];
  assert.equal(settle(stale), undefined);
  const queued = end(text);
  queued.context.pendingMessages.push({ role: "user" });
  assert.equal(settle(queued), undefined);
  const changed = end(text);
  ctx.sessionManager.getSessionId = () => "two";
  assert.equal(settle(changed), undefined);
  ctx.signal = AbortSignal.abort();
  assert.equal(settle(end(text)), undefined);
});

test("correct once, pause, then accept new user work", () => {
  const { end, settle, handlers, notices } = setup();
  assert.equal(settle(end(thought)).entries[0].details.action, "thinking");
  assert.equal(settle(end(thought)).entries[0].details.action, "correct");
  assert.equal(settle(end(thought)), undefined);
  assert.match(notices.at(-1), /paused/);
  handlers.agent_settled();
  assert.equal(settle(end(thought)).entries[0].details.action, "thinking");
});

test("progress clears correction; near-duplicates and cycles are recognized", () => {
  const next = createChain(Infinity);
  const a = "An example with a very long and repeated passage ".repeat(30);
  assert.equal(next("text", a), "text");
  assert.equal(next("text", a + "1"), "correct");
  assert.equal(next("text", "new evidence"), "text");
  assert.equal(next("text", a), "correct");
  assert.equal(next("text", "new evidence"), "pause");
});

test("unlimited by default, opt-out and finite limits", () => {
  const next = createChain(limitFrom(undefined));
  for (let i = 0; i < 100; i++) assert.equal(next("text", String(i)), "text");
  assert.equal(limitFrom("0"), 0);
  assert.equal(limitFrom("bad"), 0);
  const once = createChain(limitFrom("1"));
  assert.equal(once("empty", ""), "empty");
  assert.equal(once("text", "more"), "limit");
});
