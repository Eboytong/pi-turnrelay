// Only restore a missing plaintext reasoning block on a known local chat template.
export function localGlimmer(model) {
  if (model?.provider !== "inferzero" || model.api !== "openai-completions" ||
      !/^muse-glimmer(?:-|$)/i.test(model.id)) return false;
  try {
    const url = new URL(model.baseUrl);
    return ["http:", "https:"].includes(url.protocol) &&
      ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname) &&
      /^\/v1\/?$/.test(url.pathname) && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}

export async function restore(payload, model, pending, signal) {
  if (!localGlimmer(model) || payload?.model !== model.id || !Array.isArray(payload.messages)) return;
  const last = payload.messages.at(-1);
  const previous = payload.messages.at(-2);
  if (last?.role !== "user" || previous?.role === "assistant") return;
  const content = Array.isArray(last.content) ? last.content.at(-1)?.text : last.content;
  if (content?.trim() !== pending.prompt) return;
  const messages = payload.messages.slice(0, -1);
  messages.push({ role: "assistant", content: "", reasoning_content: pending.thinking }, last);
  const updated = { ...payload, messages };
  // Fail closed on unsupported counting, redirects, timeout or insufficient headroom.
  try {
    const timeout = AbortSignal.timeout(3000);
    const response = await fetch(model.baseUrl.replace(/\/$/, "") + "/chat/completions/input_tokens", {
      method: "POST", redirect: "error", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updated), signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) return;
    const { input_tokens: tokens } = await response.json();
    const reserve = payload.max_tokens ?? payload.max_completion_tokens ?? model.maxTokens;
    if (Number.isSafeInteger(tokens) && tokens > 0 && tokens + reserve <= model.contextWindow) return updated;
  } catch {
    // The ordinary continuation prompt still works.
  }
}
