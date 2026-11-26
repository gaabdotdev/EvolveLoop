/**
 * V5.1 M07 — External Adapters Types.
 * Estados padronizados, manifests e escopo de consentimento.
 */

export type AdapterLifecycleState =
  | "not_installed"
  | "discovered"
  | "configured"
  | "consented"
  | "ready"
  | "degraded"
  | "blocked"
  | "disabled";

export interface ExternalAdapterManifest {
  id: string;
  name: string;
  version_tested: string;
  discovery_binary: string;
  auth_mode: "env_key" | "cli_login" | "oauth" | "none";
  capabilities: string[];
  supported_lifecycle: Array<"spawn" | "cancel" | "status" | "pause" | "resume">;
  limitations: string[];
  requires_consent: true;
}

export interface AdapterConsentScope {
  adapter_id: string;
  workspace_root: string;
  work_id?: string;
  granted_at: string;
  revoked_at?: string;
  allowed_capabilities: string[];
}

export interface AsyncAdapterExecution {
  attempt_id: string;
  work_id: string;
  task_id: string;
  adapter_id: string;
  state: "pending" | "running" | "succeeded" | "failed" | "cancelled";
  output?: string;
  error?: string;
  started_at: string;
  completed_at?: string;
}
