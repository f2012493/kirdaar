// The one door to the text model, for scripts, game recipes, trend reels and /api/llm.
//
// With ANTHROPIC_API_KEY set (the Railway setup), it calls Claude through the official SDK: Claude Opus 5.5
// by default, streamed, with server-side refusal fallbacks. Without it, it falls back to the old
// OpenAI-compatible endpoint in LLM_BASE_URL (Ollama on a local box), unchanged.
//
//   writeText({ prompt | messages, system, maxTokens, signal, onDelta }) -> the reply text
//   textModel() -> { provider, model, ready }
import Anthropic from "@anthropic-ai/sdk";

const env = k => process.env[k] || "";
const useClaude = () => !!(env("ANTHROPIC_API_KEY") || env("LLM_PROVIDER") === "anthropic");
const CLAUDE_MODEL = () => env("CLAUDE_MODEL") || "claude-opus-5-5";
const CLAUDE_EFFORT = () => env("CLAUDE_EFFORT") || "medium";
const compat = () => ({
  base: (env("LLM_BASE_URL") || "http://127.0.0.1:11434/v1").replace(/\/$/, ""),
  model: env("LLM_MODEL") || "qwen2.5-14b-cpu",
  key: env("LLM_API_KEY")
});

let client = null;
const claude = () => (client ||= new Anthropic({ maxRetries: 2 }));
export function _setClient(c) { client = c; } // tests

export function textModel() {
  if (useClaude()) return { provider: "anthropic", model: CLAUDE_MODEL(), ready: true };
  const c = compat();
  return { provider: "openai-compatible", model: c.model, base: c.base, ready: true };
}

// Every caller asks for JSON; Claude has no json_object mode, so the instruction goes in the system prompt
// and the callers' tolerant parsers (fenced or bare JSON) read the reply.
const JSON_RULE = "Reply with one JSON value only: no prose before or after it, no code fences.";

export async function writeText({ prompt, messages, system = "", maxTokens = 16000, signal, onDelta, json = true, temperature }) {
  const msgs = messages ? [...messages] : [{ role: "user", content: String(prompt || "") }];
  if (useClaude()) return claudeText({ msgs, system, maxTokens, signal, onDelta, json });
  return compatText({ msgs, system, maxTokens, signal, onDelta, json, temperature });
}

async function claudeText({ msgs, system, maxTokens, signal, onDelta, json }) {
  // Callers may pass a system message inside messages (OpenAI style); Claude takes it as `system`.
  const sys = [system, ...msgs.filter(m => m.role === "system").map(m => m.content), json ? JSON_RULE : ""].filter(Boolean).join("\n\n");
  const turns = msgs.filter(m => m.role !== "system").map(m => ({ role: m.role === "assistant" ? "assistant" : "user", content: String(m.content) }));
  const stream = claude().beta.messages.stream({
    model: CLAUDE_MODEL(),
    max_tokens: Math.max(4000, maxTokens),   // adaptive thinking shares this budget; a short cap cuts the reply off
    system: sys || undefined,
    messages: turns,
    output_config: { effort: CLAUDE_EFFORT() },
    // On a policy decline the API re-runs the request on Anthropic's recommended fallback model.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default"
  }, signal ? { signal } : undefined);
  if (onDelta) stream.on("text", t => { if (t) onDelta(t); });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") throw Object.assign(new Error("The writer declined this brief. Try different wording."), { code: "refused", status: 422 });
  const text = msg.content.filter(b => b.type === "text").map(b => b.text).join("");
  if (!text) throw Object.assign(new Error("text model returned no text (" + msg.stop_reason + ")"), { code: "upstream_error" });
  return text;
}

async function compatText({ msgs, system, maxTokens, signal, onDelta, json, temperature }) {
  const c = compat();
  const all = system ? [{ role: "system", content: system }, ...msgs] : msgs;
  const r = await fetch(c.base + "/chat/completions", {
    method: "POST", signal,
    headers: { "content-type": "application/json", ...(c.key ? { authorization: "Bearer " + c.key } : {}) },
    body: JSON.stringify({ model: c.model, messages: all, ...(json ? { response_format: { type: "json_object" } } : {}), max_tokens: maxTokens, temperature: temperature ?? 0.8, stream: true })
  });
  if (!r.ok) throw Object.assign(new Error("text model error " + r.status), { code: "upstream_error" });
  const dec = new TextDecoder(); let buf = "", text = "";
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      const d = line.slice(5).trim(); if (d === "[DONE]") continue;
      try { const t = JSON.parse(d).choices?.[0]?.delta?.content || ""; if (t) { text += t; onDelta?.(t); } } catch {}
    }
  }
  return text;
}
