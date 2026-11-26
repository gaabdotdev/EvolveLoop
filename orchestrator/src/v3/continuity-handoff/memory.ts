/**
 * V5.1 M08B — Continuity Memory Manager.
 * Armazena e consolida memória estruturada com proveniência explícita (fact, inference, hypothesis).
 */

import type {
  ContinuityMemory,
  DecisionRecord,
  TestExecutionRecord,
  ProvenanceKind,
} from "./types.js";

export class ContinuityMemoryManager {
  private memoryMap = new Map<string, ContinuityMemory>();

  public getOrCreate(workId: string, taskId: string, attemptId: string, goal: string): ContinuityMemory {
    const key = `${workId}:${taskId}`;
    let mem = this.memoryMap.get(key);
    if (!mem) {
      mem = {
        work_id: workId,
        task_id: taskId,
        attempt_id: attemptId,
        goal,
        acceptance_criteria: [],
        completed_milestones: [],
        pending_items: [],
        modified_artifacts: [],
        decisions: [],
        test_results: [],
        blocks_and_risks: [],
        instructions_for_successor: [],
        updated_at: new Date().toISOString(),
      };
      this.memoryMap.set(key, mem);
    } else {
      mem.attempt_id = attemptId;
    }
    return mem;
  }

  public recordDecision(
    workId: string,
    taskId: string,
    topic: string,
    decision: string,
    rationale: string,
    kind: ProvenanceKind = "fact",
    evidenceRefs: string[] = []
  ): DecisionRecord {
    const mem = this.getOrCreate(workId, taskId, "att-init", "");
    const rec: DecisionRecord = {
      id: `dec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      topic,
      decision,
      rationale,
      kind,
      evidence_refs: evidenceRefs,
      timestamp: new Date().toISOString(),
    };
    mem.decisions.push(rec);
    mem.updated_at = new Date().toISOString();
    return rec;
  }

  public recordTestExecution(
    workId: string,
    taskId: string,
    command: string,
    exitCode: number,
    summary: string
  ): TestExecutionRecord {
    const mem = this.getOrCreate(workId, taskId, "att-init", "");
    const rec: TestExecutionRecord = {
      command,
      exit_code: exitCode,
      summary,
      passed: exitCode === 0,
      timestamp: new Date().toISOString(),
    };
    mem.test_results.push(rec);
    mem.updated_at = new Date().toISOString();
    return rec;
  }

  public recordArtifactChange(
    workId: string,
    taskId: string,
    path: string,
    changeType: "created" | "modified" | "deleted",
    summary?: string
  ): void {
    const mem = this.getOrCreate(workId, taskId, "att-init", "");
    const existing = mem.modified_artifacts.find((a) => a.path === path);
    if (existing) {
      existing.change_type = changeType;
      existing.summary = summary;
    } else {
      mem.modified_artifacts.push({ path, change_type: changeType, summary });
    }
    mem.updated_at = new Date().toISOString();
  }

  public setPendingItems(workId: string, taskId: string, items: string[]): void {
    const mem = this.getOrCreate(workId, taskId, "att-init", "");
    mem.pending_items = [...items];
    mem.updated_at = new Date().toISOString();
  }

  public addSuccessorInstruction(workId: string, taskId: string, instruction: string): void {
    const mem = this.getOrCreate(workId, taskId, "att-init", "");
    mem.instructions_for_successor.push(instruction);
    mem.updated_at = new Date().toISOString();
  }

  public get(workId: string, taskId: string): ContinuityMemory | undefined {
    return this.memoryMap.get(`${workId}:${taskId}`);
  }
}
