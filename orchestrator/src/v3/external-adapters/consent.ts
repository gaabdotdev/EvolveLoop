/**
 * V5.1 M07 — Adapter Consent Manager.
 * Gerenciamento auditável de consentimento para agentes externos por workspace.
 */

import type { AdapterConsentScope } from "./types.js";

export class ConsentManager {
  private consents: Map<string, AdapterConsentScope> = new Map();

  private key(adapterId: string, workspaceRoot: string): string {
    return `${adapterId}::${workspaceRoot}`;
  }

  grantConsent(
    adapterId: string,
    workspaceRoot: string,
    allowedCapabilities: string[] = ["code.edit", "shell.exec"],
  ): AdapterConsentScope {
    const scope: AdapterConsentScope = {
      adapter_id: adapterId,
      workspace_root: workspaceRoot,
      granted_at: new Date().toISOString(),
      allowed_capabilities: allowedCapabilities,
    };
    this.consents.set(this.key(adapterId, workspaceRoot), scope);
    return scope;
  }

  revokeConsent(adapterId: string, workspaceRoot: string): boolean {
    const k = this.key(adapterId, workspaceRoot);
    const existing = this.consents.get(k);
    if (!existing) return false;

    existing.revoked_at = new Date().toISOString();
    return true;
  }

  hasConsent(adapterId: string, workspaceRoot: string): boolean {
    const scope = this.consents.get(this.key(adapterId, workspaceRoot));
    if (!scope) return false;
    if (scope.revoked_at) return false;
    return true;
  }

  getConsent(adapterId: string, workspaceRoot: string): AdapterConsentScope | undefined {
    const scope = this.consents.get(this.key(adapterId, workspaceRoot));
    if (scope && !scope.revoked_at) {
      return scope;
    }
    return undefined;
  }

  listConsents(workspaceRoot?: string): AdapterConsentScope[] {
    const res: AdapterConsentScope[] = [];
    for (const scope of this.consents.values()) {
      if (!scope.revoked_at) {
        if (!workspaceRoot || scope.workspace_root === workspaceRoot) {
          res.push(scope);
        }
      }
    }
    return res;
  }
}
