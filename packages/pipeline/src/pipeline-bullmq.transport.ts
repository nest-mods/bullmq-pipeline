import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import type { QueueOptions } from 'bullmq';
import {
  PipelineJob,
  PipelineJobAddition,
  PipelineJobData,
} from './pipeline-job.types';
import { PipelineNamespace } from './pipeline-namespace';
import { PIPELINE_OPTIONS, type PipelineOptions } from './pipeline-options';
import { PipelineWorkerOptions } from './pipeline.types';

export interface PipelineWorkerRegistration {
  pipelineName: string;
  stepName: string;
  workerOptions?: PipelineWorkerOptions;
  handleJob(job: PipelineJob): Promise<unknown>;
  handleFailed(job: PipelineJob, error: Error): Promise<void>;
}

@Injectable()
export class PipelineBullMqTransport implements OnModuleDestroy {
  private readonly logger = new Logger(PipelineBullMqTransport.name);
  private readonly queues = new Map<string, Queue<PipelineJobData>>();
  private readonly workers: Worker<PipelineJobData>[] = [];
  private readonly queueOptions: QueueOptions;

  constructor(
    @Inject(PIPELINE_OPTIONS) options: PipelineOptions,
    private readonly namespace: PipelineNamespace,
  ) {
    this.queueOptions = options.bullmq;
  }

  async add(input: PipelineJobAddition): Promise<void> {
    const queue = this.getQueue(input.pipelineName, input.stepName);
    await queue.add(input.stepName, input.data, {
      ...input.options,
      jobId: input.jobId,
      removeOnComplete: { count: 5_000 },
      removeOnFail: { count: 5_000 },
    });
  }

  getQueue(pipelineName: string, stepName: string): Queue<PipelineJobData> {
    const queueName = this.getQueueName(pipelineName, stepName);
    const queue = this.queues.get(queueName);
    if (!queue) {
      throw new Error(`Pipeline queue "${queueName}" is not initialized`);
    }
    return queue;
  }

  getQueueName(pipelineName: string, stepName: string): string {
    return this.namespace.queueName(pipelineName, stepName);
  }

  registerWorker(input: PipelineWorkerRegistration): void {
    const queueName = this.getQueueName(input.pipelineName, input.stepName);
    if (this.queues.has(queueName)) return;

    const queue = new Queue<PipelineJobData>(queueName, this.queueOptions);
    this.queues.set(queueName, queue);

    const worker = new Worker<PipelineJobData>(
      queueName,
      async (job) => await input.handleJob(job),
      {
        connection: this.queueOptions.connection,
        prefix: this.queueOptions.prefix,
        ...input.workerOptions,
      },
    );
    worker.on('stalled', (jobId) => {
      this.logger.warn(`Pipeline job stalled queue=${queueName} job=${jobId}`);
    });
    worker.on('failed', (job, error) => {
      this.handleFailedEvent(input, queueName, job, error);
    });
    worker.on('error', (error) => {
      this.logger.error(
        `Pipeline worker error queue=${queueName} error=${error.message}`,
        error.stack,
      );
    });
    this.workers.push(worker);
  }

  private handleFailedEvent(
    registration: PipelineWorkerRegistration,
    queueName: string,
    job: PipelineJob | undefined,
    error: Error,
  ): void {
    if (!job) {
      this.logger.error(
        `Pipeline failure event missing job queue=${queueName} error=${error.message}`,
      );
      return;
    }
    void registration.handleFailed(job, error).catch((handlerError) => {
      this.logger.error(
        `Pipeline failure handler error queue=${queueName} job=${job.id} error=${handlerError.message}`,
        handlerError.stack,
      );
    });
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all(this.workers.map(async (worker) => await worker.close()));
    await Promise.all(
      [...this.queues.values()].map(async (queue) => await queue.close()),
    );
    this.workers.length = 0;
    this.queues.clear();
  }
}
