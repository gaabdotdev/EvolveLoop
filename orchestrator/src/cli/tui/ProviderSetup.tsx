/**
 * EvolveLoop V6.1 — Universal Orchestration Backend TUI Setup.
 *
 * Interactive Ink flow for initial setup and `/config provider`:
 *   [1] Cursor
 *   [2] Antigravity
 *   [3] OpenRouter
 *
 * Persists non-secret configuration in ~/.evolveloop/config.json (0600)
 * and API keys exclusively in ~/.config/evolveloop/secrets.env (0600).
 * Secret values are masked during entry and never logged.
 */

import React, { useState } from "react";
import { Box, Text, useInput } from "ink";
import { MultilineInput } from "./MultilineInput.js";
import type { ProviderReadinessSnapshot } from "../../v3/evolve-shell/provider-readiness.js";
import {
  createDefaultBackendRegistry,
  type BackendModelInfo,
  type OrchestratorBackendId,
} from "../../v3/backends/index.js";
import {
  writeSecretVarSecure,
  type LoadUserConfigOptions,
} from "../../v3/evolve-shell/user-config.js";
import { configureBackendNonInteractive } from "../backend-wizard.js";

export interface ProviderSetupProps {
  snapshot?: ProviderReadinessSnapshot;
  configOptions?: LoadUserConfigOptions;
  onReady: (summary: string) => void;
  onAbort?: () => void;
}

type SetupStep = "select_backend" | "openrouter_key" | "select_model" | "busy";

const BACKEND_MENU: ReadonlyArray<{
  key: string;
  id: OrchestratorBackendId;
  label: string;
  hint: string;
}> = [
  { key: "1", id: "cursor", label: "[1] Cursor", hint: "External CLI harness (cursor-agent / cursor agent)" },
  { key: "2", id: "antigravity", label: "[2] Antigravity", hint: "External CLI harness (agy)" },
  { key: "3", id: "openrouter", label: "[3] OpenRouter", hint: "Remote API runtime (Core-controlled loop & tools)" },
];

export function ProviderSetup({
  snapshot,
  configOptions,
  onReady,
  onAbort,
}: ProviderSetupProps): React.ReactElement {
  const [step, setStep] = useState<SetupStep>("select_backend");
  const [idx, setIdx] = useState(0);
  const [selectedBackend, setSelectedBackend] = useState<OrchestratorBackendId>("cursor");
  const [models, setModels] = useState<BackendModelInfo[]>([]);
  const [modelIdx, setModelIdx] = useState(0);
  const [keyBuf, setKeyBuf] = useState("");
  const [modelBuf, setModelBuf] = useState("");
  const [status, setStatus] = useState(
    snapshot?.summary && snapshot.summary !== "UNAVAILABLE"
      ? `Detectado: ${snapshot.summary}`
      : "Escolha o backend de orquestração para salvar em ~/.evolveloop/config.json",
  );

  const finalizeSelection = async (
    backendId: OrchestratorBackendId,
    model?: string,
    apiKey?: string,
  ) => {
    setStep("busy");
    setStatus(`Validando e salvando configuração (${backendId})…`);
    try {
      const res = await configureBackendNonInteractive({
        backend_id: backendId,
        model,
        api_key: apiKey,
        mode: backendId === "antigravity" ? "auto" : undefined,
        configOptions,
      });
      if (res.ok) {
        setStatus(res.message);
        onReady(res.message);
      } else {
        setStatus(
          `${res.message}${res.remediation ? ` — ${res.remediation}` : ""}`,
        );
        setStep("select_backend");
      }
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
      setStep("select_backend");
    }
  };

  const inspectAndProceed = async (
    backendId: OrchestratorBackendId,
    apiKey?: string,
  ) => {
    setSelectedBackend(backendId);
    setStep("busy");
    setStatus(`Verificando disponibilidade de ${backendId}…`);

    try {
      if (backendId === "openrouter" && apiKey?.trim()) {
        writeSecretVarSecure("OPENROUTER_API_KEY", apiKey.trim(), configOptions?.secretsPath);
      }
      const registry = createDefaultBackendRegistry({
        env: configOptions?.env,
        secretsPath: configOptions?.secretsPath,
        home: configOptions?.home,
      });
      const backend = registry.get(backendId);
      if (!backend) {
        setStatus(`Backend '${backendId}' não registrado.`);
        setStep("select_backend");
        return;
      }

      const health = await backend.healthCheck();
      if (!health.ok) {
        setStatus(
          `${backend.display_name} indisponível (${health.code}): ${health.message}${health.remediation ? ` — ${health.remediation}` : ""}`,
        );
        setStep("select_backend");
        return;
      }

      const caps = backend.getCapabilities();
      if (caps.model_selection.support === "unsupported") {
        await finalizeSelection(backendId, undefined, apiKey);
        return;
      }

      const disc = await backend.discoverModels();
      if (disc.models.length > 0) {
        setModels(disc.models.slice(0, 10));
        setModelIdx(0);
        setStatus(
          `${backend.display_name} pronto (${disc.models.length} modelos). Selecione um modelo:`,
        );
        setStep("select_model");
      } else if (backend.execution_kind === "api_runtime") {
        setModels([]);
        setModelBuf("openai/gpt-4o-mini");
        setStatus(
          `${backend.display_name} pronto. Informe o ID do modelo:`,
        );
        setStep("select_model");
      } else {
        await finalizeSelection(backendId, undefined, apiKey);
      }
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
      setStep("select_backend");
    }
  };

  useInput(
    (input: string, key) => {
      if (step === "select_backend") {
        if (key.upArrow) {
          setIdx((i) => (i <= 0 ? BACKEND_MENU.length - 1 : i - 1));
          return;
        }
        if (key.downArrow) {
          setIdx((i) => (i + 1) % BACKEND_MENU.length);
          return;
        }
        if (key.escape) {
          onAbort?.();
          return;
        }
        if (input === "1" || input === "2" || input === "3") {
          const picked = BACKEND_MENU[Number(input) - 1]!;
          setIdx(Number(input) - 1);
          if (picked.id === "openrouter") {
            setSelectedBackend("openrouter");
            setKeyBuf("");
            setStatus("Informe a API Key do OpenRouter (será salva em secrets.env com chmod 0600):");
            setStep("openrouter_key");
          } else {
            void inspectAndProceed(picked.id);
          }
          return;
        }
        if (key.return) {
          const picked = BACKEND_MENU[idx]!;
          if (picked.id === "openrouter") {
            setSelectedBackend("openrouter");
            setKeyBuf("");
            setStatus("Informe a API Key do OpenRouter (será salva em secrets.env com chmod 0600):");
            setStep("openrouter_key");
          } else {
            void inspectAndProceed(picked.id);
          }
        }
        return;
      }

      if (step === "select_model" && models.length > 0) {
        if (key.upArrow) {
          setModelIdx((i) => (i <= 0 ? models.length - 1 : i - 1));
          return;
        }
        if (key.downArrow) {
          setModelIdx((i) => (i + 1) % models.length);
          return;
        }
        if (key.escape) {
          setStep("select_backend");
          return;
        }
        if (key.return) {
          const chosen = models[modelIdx];
          void finalizeSelection(selectedBackend, chosen?.id);
        }
      }
    },
    { isActive: step === "select_backend" || (step === "select_model" && models.length > 0) },
  );

  return (
    <Box flexDirection="column" borderStyle="round" paddingX={2} paddingY={1} marginBottom={1}>
      <Text bold>EVOLVELOOP — Universal Orchestration Engine</Text>
      <Text dimColor>Select your orchestration backend:</Text>
      <Text>{status}</Text>

      {step === "select_backend" ? (
        <Box flexDirection="column" marginTop={1}>
          {BACKEND_MENU.map((m, i) => (
            <Text key={m.id} color={i === idx ? "cyan" : undefined}>
              {i === idx ? "❯ " : "  "}
              {m.label} — {m.hint}
            </Text>
          ))}
          <Box marginTop={1}>
            <Text dimColor>Use ↑/↓ + Enter ou teclas 1/2/3 · Esc cancela</Text>
          </Box>
        </Box>
      ) : null}

      {step === "openrouter_key" ? (
        <Box marginTop={1}>
          <MultilineInput
            prompt="OpenRouter API Key> "
            value={keyBuf}
            onChange={setKeyBuf}
            mask
            placeholder="cole sua API key (mascarada; Enter usa chave já existente)"
            onSubmit={(v) => {
              void inspectAndProceed("openrouter", v.trim() || undefined);
            }}
          />
        </Box>
      ) : null}

      {step === "select_model" && models.length > 0 ? (
        <Box flexDirection="column" marginTop={1}>
          {models.map((m, i) => (
            <Text key={m.id} color={i === modelIdx ? "cyan" : undefined}>
              {i === modelIdx ? "❯ " : "  "}
              {m.id}
              {m.display_name ? ` — ${m.display_name}` : ""}
              {m.is_default ? " (default)" : ""}
            </Text>
          ))}
          <Box marginTop={1}>
            <Text dimColor>↑/↓ + Enter seleciona · Esc volta</Text>
          </Box>
        </Box>
      ) : null}

      {step === "select_model" && models.length === 0 ? (
        <Box marginTop={1}>
          <MultilineInput
            prompt="Model ID> "
            value={modelBuf}
            onChange={setModelBuf}
            placeholder="ex: openai/gpt-4o-mini"
            onSubmit={(v) => {
              void finalizeSelection(selectedBackend, v.trim() || undefined);
            }}
          />
        </Box>
      ) : null}

      {step === "busy" ? <Text dimColor>…</Text> : null}
    </Box>
  );
}
