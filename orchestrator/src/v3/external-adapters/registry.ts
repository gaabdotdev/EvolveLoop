/**
 * V5.1 M07 — External Adapter Registry & Lifecycle States.
 * Regra: Presença de executável NÃO é consentimento.
 * Estados: not_installed -> discovered -> configured -> consented -> ready -> degraded -> blocked -> disabled.
 */

import { execSync } from "node:child_process";
import type {
  AdapterLifecycleState,
  ExternalAdapterManifest,
} from "./types.js";
import { CANONICAL_ADAPTER_MANIFESTS } from "./manifests.js";
import type { ConsentManager } from "./consent.js";

export class ExternalAdapterRegistry {
  private consentManager: ConsentManager;
  private manifests: Map<string, ExternalAdapterManifest>;
  private binaryCache: Map<string, boolean> = new Map();

  constructor(consentManager: ConsentManager, manifests?: Record<string, ExternalAdapterManifest>) {
    this.consentManager = consentManager;
    this.manifests = new Map(Object.entries(manifests || CANONICAL_ADAPTER_MANIFESTS));
  }

  isBinaryAvailable(binName: string): boolean {
    if (this.binaryCache.has(binName)) {
      return this.binaryCache.get(binName)!;
    }
    try {
      execSync(`which ${binName}`, { stdio: "ignore" });
      this.binaryCache.set(binName, true);
      return true;
    } catch {
      this.binaryCache.set(binName, false);
      return false;
    }
  }

  setBinaryAvailable(binName: string, available: boolean): void {
    this.binaryCache.set(binName, available);
  }

  getManifest(adapterId: string): ExternalAdapterManifest | undefined {
    return this.manifests.get(adapterId);
  }

  listManifests(): ExternalAdapterManifest[] {
    return Array.from(this.manifests.values());
  }

  listAdapters(workspaceRoot: string): Array<ExternalAdapterManifest & { state: AdapterLifecycleState }> {
    return this.listManifests().map((m) => ({
      ...m,
      state: this.getAdapterState(m.id, workspaceRoot),
    }));
  }

  /**
   * Avalia o estado de lifecycle de um adapter para um dado workspace.
   * A presença do binário NUNCA avança o adapter para 'consented' ou 'ready' sem consentimento explícito.
   */
  getAdapterState(adapterId: string, workspaceRoot: string): AdapterLifecycleState {
    const manifest = this.manifests.get(adapterId);
    if (!manifest) {
      return "not_installed";
    }

    const available = this.isBinaryAvailable(manifest.discovery_binary);
    if (!available) {
      return "not_installed";
    }

    // Binário presente: estado base é 'discovered'
    const hasConsent = this.consentManager.hasConsent(adapterId, workspaceRoot);
    if (!hasConsent) {
      return "discovered";
    }

    // Consentido: estado é 'ready' para execução autorizada
    return "ready";
  }

  canInvoke(
    adapterId: string,
    workspaceRoot: string,
  ): { allowed: boolean; state: AdapterLifecycleState; reason: string } {
    const state = this.getAdapterState(adapterId, workspaceRoot);

    if (state === "not_installed") {
      return {
        allowed: false,
        state,
        reason: `Binary not found on host for adapter '${adapterId}'`,
      };
    }

    if (state === "discovered") {
      return {
        allowed: false,
        state,
        reason: `Presence is not consent. Adapter '${adapterId}' requires explicit operator consent before invocation.`,
      };
    }

    if (state === "ready") {
      return {
        allowed: true,
        state,
        reason: `Adapter '${adapterId}' is discovered and operator consented.`,
      };
    }

    return {
      allowed: false,
      state,
      reason: `Adapter '${adapterId}' is in state '${state}'`,
    };
  }
}
