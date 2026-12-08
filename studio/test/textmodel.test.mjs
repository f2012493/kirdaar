import test from "node:test";
import assert from "node:assert/strict";
import { writeText, textModel, _setClient } from "../textmodel.mjs";

function fakeClient(reply) {
  const calls = [];
  return {
    calls,
    beta: { messages: { stream(params, opts) {
      calls.push({ params, opts });
      const handlers = {};
      return {
        on(ev, fn) { handlers[ev] = fn; return this; },
        async finalMessage() {
          for (const t of reply.text ? [reply.text.slice(0, 5), reply.text.slice(5)] : []) handlers.text?.(t);
          return { stop_reason: reply.stop || "end_turn", content: reply.text ? [{ type: "text", text: reply.text }] : [] };
        }
      };
    } } }
  };
}

function withEnv(vars, fn) {
  const saved = {};
  for (const k of Object.keys(vars)) { saved[k] = process.env[k]; if (vars[k] == null) delete process.env[k]; else process.env[k] = vars[k]; }
  return Promise.resolve().then(fn).finally(() => { for (const k of Object.keys(saved)) { if (saved[k] == null) delete process.env[k]; else process.env[k] = saved[k]; } });
}

test("with ANTHROPIC_API_KEY, the writer is Claude Opus 5.5 with refusal fallbacks", () => withEnv({ ANTHROPIC_API_KEY: "test", CLAUDE_MODEL: null, CLAUDE_EFFORT: null }, async () => {
  const c = fakeClient({ text: '{"lines":["a"]}' }); _setClient(c);
  const deltas = [];
  const out = await writeText({ messages: [{ role: "system", content: "You write ads." }, { role: "user", content: "Brief" }], maxTokens: 1600, onDelta: d => deltas.push(d) });
  assert.equal(out, '{"lines":["a"]}');
  assert.equal(deltas.join(""), out);
  const p = c.calls[0].params;
  assert.equal(p.model, "claude-opus-5-5");
  assert.equal(p.fallbacks, "default");
  assert.deepEqual(p.betas, ["server-side-fallback-2026-07-01"]);
  assert.equal(p.output_config.effort, "medium");
  assert.ok(p.max_tokens >= 4000, "thinking shares max_tokens; a 1600 cap would cut replies off");
  assert.match(p.system, /You write ads\./); assert.match(p.system, /JSON value only/);
  assert.deepEqual(p.messages, [{ role: "user", content: "Brief" }]);
  assert.equal("temperature" in p, false, "Opus 5.5 rejects sampling parameters");
  assert.equal(textModel().provider, "anthropic");
}));

test("a refusal becomes a clear error, not an empty script", () => withEnv({ ANTHROPIC_API_KEY: "test" }, async () => {
  _setClient(fakeClient({ stop: "refusal" }));
  await assert.rejects(writeText({ prompt: "x" }), e => e.code === "refused");
}));

test("CLAUDE_MODEL and CLAUDE_EFFORT override the defaults", () => withEnv({ ANTHROPIC_API_KEY: "test", CLAUDE_MODEL: "claude-sonnet-5-5", CLAUDE_EFFORT: "low" }, async () => {
  const c = fakeClient({ text: "{}" }); _setClient(c);
  await writeText({ prompt: "x" });
  assert.equal(c.calls[0].params.model, "claude-sonnet-5-5");
  assert.equal(c.calls[0].params.output_config.effort, "low");
}));

test("without a Claude key the old OpenAI-compatible endpoint is used", () => withEnv({ ANTHROPIC_API_KEY: null, LLM_PROVIDER: null }, async () => {
  assert.equal(textModel().provider, "openai-compatible");
}));
