// A stand-in for the Claude Messages API (streaming), for smoke tests against a DRAFT server only: point its
// ANTHROPIC_BASE_URL here. Every reply is one fixed ad script. Usage: node tools/fakeclaude.mjs (FAKECLAUDE_PORT 8096)
import http from "node:http";
const PORT = Number(process.env.FAKECLAUDE_PORT || 8096);
const SCRIPT = JSON.stringify({ hook: "He counted your soap", setting: "a cosy London study",
  shots: [{ action: "leans into the lens and raises one eyebrow", line: "Your soap leaves a film on your skin. I noticed." },
          { action: "holds up the soap bar to the light", line: "Fake Brand soap rinses clean in seconds, elementary." },
          { action: "points at the viewer", line: "Order Fake Brand soap today and see for yourself." }],
  holdout: [{ action: "holds up the soap", line: "This soap rinses clean in seconds, really." }], cta: "Order now" });
let n = 0;
http.createServer((req, res) => {
  let body = ""; req.on("data", d => body += d); req.on("end", () => {
    if (req.url.startsWith("/v1/messages")) {
      const j = JSON.parse(body || "{}"); n++;
      console.log("REQ", JSON.stringify({ n, model: j.model, effort: j.output_config?.effort, fallbacks: j.fallbacks, beta: req.headers["anthropic-beta"], stream: j.stream, max_tokens: j.max_tokens, key: req.headers["x-api-key"] ? "set" : "none" }));
      res.writeHead(200, { "content-type": "text/event-stream" });
      const ev = (t, d) => res.write(`event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`);
      ev("message_start", { message: { id: "msg_fake" + n, type: "message", role: "assistant", model: j.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 } } });
      ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
      for (let i = 0; i < SCRIPT.length; i += 40) ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: SCRIPT.slice(i, i + 40) } });
      ev("content_block_stop", { index: 0 });
      ev("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 50 } });
      ev("message_stop", {});
      return res.end();
    }
    if (req.url === "/stats") { res.writeHead(200); return res.end(JSON.stringify({ n })); }
    res.writeHead(404); res.end();
  });
}).listen(PORT, "127.0.0.1", () => console.log("fakeclaude on", PORT));
