import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import turnRelay from "../index.js";
import { createChain, limitFrom } from "../progress.js";

function setup(provider = "inferzero", api = "openai-completions") {
  const handlers = {};
  const notices = [];
  const model = { provider, api, id: "muse-glimmer-test", baseUrl: "http://127.0.0.1:8090/v1",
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
const thought = [{ type: "thinking", thinking: "intermediate", thinkingSignature: "reasoning_content" }];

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

test("restore one local plain block only when context and endpoint permit", async t => {
  let tokens = 300;
  let requests = 0;
  const server = http.createServer((req, res) => {
    requests++;
    assert.equal(req.url, "/v1/chat/completions/input_tokens");
    req.resume();
    res.end(JSON.stringify({ input_tokens: tokens }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const { ctx, end, settle, handlers } = setup();
  ctx.model.baseUrl = "http://127.0.0.1:" + server.address().port + "/v1";
  async function tryTransfer(content, change = () => {}) {
    handlers.agent_settled();
    const prompt = settle(end(content)).entries[0].content;
    const payload = { model: ctx.model.id, messages: [{ role: "user", content: prompt }] };
    change();
    const result = await handlers.before_provider_request({ payload }, ctx);
    assert.equal(await handlers.before_provider_request({ payload }, ctx), undefined);
    assert.equal(payload.messages.length, 1);
    return result;
  }
  assert.equal((await tryTransfer(thought)).messages[0].reasoning_content, "intermediate");
  tokens = 4000;
  assert.equal(await tryTransfer(thought), undefined);
  assert.equal(await tryTransfer([{ ...thought[0], thinkingSignature: "signed" }]), undefined);
  assert.equal(await tryTransfer(thought, () => handlers.session_tree()), undefined);
  assert.equal(await tryTransfer(thought, () => { ctx.model.baseUrl = "https://example.org/v1"; }), undefined);
  assert.equal(await tryTransfer(thought), undefined);
  assert.equal(requests, 2);
});
