import { Cron } from 'croner';
import { createLogger } from '../../../common/utils/logger';

const logger = createLogger('orgScheduler');

export type OrgJobType = 'org-job';

export type OrgJob = {
  id: string;
  orgId: string;
  departmentId?: string;
  projectId?: string;
  schedule: string;
  timezone?: string;
  taskDirective: string;
  enabled: boolean;
  missedRunPolicy: 'run-once-on-resume' | 'skip';
  lastRunAt?: number;
  nextRunAt?: number;
};

export type OrgJobHandler = (job: OrgJob) => Promise<void>;

export class OrgScheduler {
  private jobs = new Map<string, OrgJob>();
  private timers = new Map<string, Cron>();
  private handler: OrgJobHandler | null = null;

  setHandler(handler: OrgJobHandler): void {
    this.handler = handler;
  }

  register(job: OrgJob): void {
    this.unregister(job.id);
    this.jobs.set(job.id, job);
    if (job.enabled) this.schedule(job);
  }

  unregister(id: string): void {
    const t = this.timers.get(id);
    if (t) {
      t.stop();
      this.timers.delete(id);
    }
    this.jobs.delete(id);
  }

  list(): OrgJob[] {
    return [...this.jobs.values()];
  }

  get(id: string): OrgJob | undefined {
    return this.jobs.get(id);
  }

  private schedule(job: OrgJob): void {
    try {
      const cron = new Cron(job.schedule, { timezone: job.timezone }, (instance) => {
        const current = this.jobs.get(job.id);
        if (!current || !current.enabled) return;
        return this.fire(current, Date.now(), instance);
      });
      this.timers.set(job.id, cron);
      const next = cron.nextRun();
      job.nextRunAt = next ? next.getTime() : undefined;
    } catch (err) {
      logger.error('invalid schedule', err);
    }
  }

  private async fire(job: OrgJob, now: number, timer: Cron | undefined): Promise<void> {
    job.lastRunAt = now;
    job.nextRunAt = timer?.nextRun(new Date(now))?.getTime();
    try {
      await this.handler?.(job);
    } catch (err) {
      logger.error('org job failed', err);
    }
  }

  handleMissedRuns(now: number = Date.now()): void {
    for (const job of this.jobs.values()) {
      if (!job.enabled || !job.lastRunAt) continue;
      if (job.missedRunPolicy === 'run-once-on-resume') {
        // fire once if a run was missed (nextRunAt in past)
        if (job.nextRunAt && job.nextRunAt < now) {
          void this.fire(job, now, this.timers.get(job.id));
        }
      }
    }
  }

  stopAll(): void {
    for (const t of this.timers.values()) t.stop();
    this.timers.clear();
  }
}
