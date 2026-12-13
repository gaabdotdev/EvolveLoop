/**
 * Live local proof. No OpenRouter call. Writes evidence JSON without secrets.
 * Usage: node scripts/v64-maturity-live.mjs
 */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OllamaModelProvider } from "../dist/v3/model-providers/ollama.js";
import { workspaceNativeTools } from "../dist/v3/closed-loop/native-tools.js";

const evidenceDir = join("..", "docs", "v6", "V6.4", "benchmarks", "evidence");
mkdirSync(evidenceDir, { recursive: true });

const provider = new OllamaModelProvider({ model: "qwen3:8b" });
const started = Date.now();
const completion = await provider.invoke({
  prompt: "Reply with the single word pong.",
  model: "qwen3:8b",
  timeout_ms: 90_000,
});
const completionEvidence = {
  kind: "v64_real_inference",
  provider_id: completion.provider_id,
  model: completion.model ?? null,
  status: completion.status,
  code: completion.code,
  text: completion.text ?? "",
  tokens_in: completion.tokens_in ?? null,
  tokens_out: completion.tokens_out ?? null,
  cost_usd: completion.cost_usd ?? null,
  cost_provenance: completion.cost_provenance,
  latency_ms: completion.latency_ms ?? Date.now() - started,
  mock: false,
};
writeFileSync(join(evidenceDir, "m01-ollama.json"), JSON.stringify(completionEvidence, null, 2));

const workspace = mkdtempSync(join(tmpdir(), "v64-live-tools-"));
const marker = "LIVE_TOOL_MARKER_6412";
writeFileSync(join(workspace, "note.txt"), `${marker}\n`);
const readTool = workspaceNativeTools().find((tool) => tool.name === "fs.read");
const messages = [
  {
    role: "user",
    content: "Use the fs.read tool with path note.txt. After the tool result, reply with the exact file text and nothing else.",
  },
];
const tools = [
  {
    type: "function",
    function: {
      name: "fs.read",
      description: "Read a UTF-8 file inside the workspace.",
      parameters: {
        type: "object",
        properties: { path: { type: "string" } },
        required: ["path"],
      },
    },
  },
];

async function chat(nextMessages) {
  const response = await fetch("http://127.0.0.1:11434/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: "qwen3:8b",
      think: false,
      stream: false,
      messages: nextMessages,
      tools,
    }),
  });
  const body = await response.json();
  return { http: response.status, body };
}

const trace = [];
let finalText = "";
let sawMarker = false;
let current = messages;
for (let turn = 1; turn <= 3; turn += 1) {
  const step = await chat(current);
  const message = step.body.message ?? {};
  const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  trace.push({
    turn,
    http: step.http,
    content: typeof message.content === "string" ? message.content.slice(0, 500) : "",
    tool_calls: calls.map((call) => ({ name: call.function?.name, arguments: call.function?.arguments })),
    prompt_eval_count: step.body.prompt_eval_count ?? null,
    eval_count: step.body.eval_count ?? null,
  });
  if (calls.length === 0) {
    finalText = typeof message.content === "string" ? message.content : "";
    sawMarker = finalText.includes(marker);
    break;
  }
  current = [...current, message];
  for (const call of calls) {
    const name = call.function?.name;
    const args = call.function?.arguments ?? {};
    let content = "rejected: tool is not fs.read";
    if (name === "fs.read" && readTool) {
      content = await readTool.execute(args, { workspace });
    }
    if (content.includes(marker)) sawMarker = true;
    current.push({ role: "tool", tool_name: name, content });
    trace[trace.length - 1].tool_result_has_marker = content.includes(marker);
  }
}

const toolEvidence = {
  kind: "v64_local_tool_cycle",
  provider_id: "ollama",
  model: "qwen3:8b",
  openrouter: false,
  mock: false,
  marker_returned_to_model: sawMarker,
  final_text_has_marker: finalText.includes(marker),
  turns: trace,
};
writeFileSync(join(evidenceDir, "m02-ollama-tools.json"), JSON.stringify(toolEvidence, null, 2));
console.log(JSON.stringify({ completion: completionEvidence.status, text: completionEvidence.text, tool_marker: sawMarker }));
