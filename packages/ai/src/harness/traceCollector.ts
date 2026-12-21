import type {
  AiAuditEntry,
  HarnessRunTrace,
  TokenUsage,
} from '@aigen-designer/types';

const MAX_TRACES = 50;
const MAX_AUDITS = 200;

/**
 * 可观测性收集器：记录 Run Trace、Token 汇总与工具审计日志（全脱敏）
 */
export class TraceCollector {
  private readonly audits: AiAuditEntry[] = [];
  private readonly onAuditEvent?: (entry: AiAuditEntry) => void;
  private readonly traces: HarnessRunTrace[] = [];

  constructor(onAuditEvent?: (entry: AiAuditEntry) => void) {
    this.onAuditEvent = onAuditEvent;
  }

  addUsage(trace: HarnessRunTrace, usage?: TokenUsage): void {
    if (!usage) return;
    trace.usage.promptTokens += usage.promptTokens;
    trace.usage.completionTokens += usage.completionTokens;
    trace.usage.totalTokens += usage.totalTokens;
    trace.usage.cachedTokens =
      (trace.usage.cachedTokens ?? 0) + (usage.cachedTokens ?? 0);
    trace.usage.reasoningTokens =
      (trace.usage.reasoningTokens ?? 0) + (usage.reasoningTokens ?? 0);
    this.recordTrace(trace);
  }

  clear(): void {
    this.audits.length = 0;
    this.traces.length = 0;
  }

  exportJson(): string {
    return JSON.stringify(
      {
        audits: this.audits,
        exportedAt: new Date().toISOString(),
        traces: this.traces,
      },
      null,
      2,
    );
  }

  listAudits(): AiAuditEntry[] {
    return [...this.audits];
  }

  listTraces(): HarnessRunTrace[] {
    return this.traces.map((t) => ({ ...t, usage: { ...t.usage } }));
  }

  recordAudit(entry: AiAuditEntry): void {
    this.audits.unshift(entry);
    if (this.audits.length > MAX_AUDITS) {
      this.audits.length = MAX_AUDITS;
    }
    this.onAuditEvent?.(entry);
  }

  recordTrace(trace: HarnessRunTrace): void {
    const idx = this.traces.findIndex((t) => t.id === trace.id);
    if (idx === -1) {
      this.traces.unshift({ ...trace, usage: { ...trace.usage } });
      if (this.traces.length > MAX_TRACES) {
        this.traces.length = MAX_TRACES;
      }
    } else {
      this.traces[idx] = { ...trace, usage: { ...trace.usage } };
    }
  }
}
