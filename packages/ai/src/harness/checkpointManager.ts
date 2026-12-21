import type { HarnessCheckpoint, PageSchema } from '@aigen-designer/types';

import { deepClone } from '@aigen-designer/utils';

const MAX_CHECKPOINTS = 25;

/**
 * 事务检查点管理器：记录每轮修改前的 PageSchema 快照，支持一键回滚
 */
export class CheckpointManager {
  private readonly checkpoints: HarnessCheckpoint[] = [];

  clear(): void {
    this.checkpoints.length = 0;
  }

  create(
    schema: PageSchema,
    label: string,
    messageId?: string,
    summary?: string,
  ): HarnessCheckpoint {
    const checkpoint: HarnessCheckpoint = {
      createdAt: Date.now(),
      id: `ckpt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      label,
      messageId,
      snapshot: deepClone(schema),
      summary,
    };
    this.checkpoints.push(checkpoint);
    if (this.checkpoints.length > MAX_CHECKPOINTS) {
      this.checkpoints.shift();
    }
    return checkpoint;
  }

  get(id: string): HarnessCheckpoint | undefined {
    return this.checkpoints.find((c) => c.id === id);
  }

  list(): HarnessCheckpoint[] {
    return [...this.checkpoints];
  }

  restore(
    id: string,
    applySchema: (schema: PageSchema, label: string) => void,
  ): HarnessCheckpoint | null {
    const found = this.get(id);
    if (!found) return null;
    applySchema(deepClone(found.snapshot), `回滚至检查点: ${found.label}`);
    return found;
  }
}
