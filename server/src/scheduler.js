// Delayed jobs for SLA alerts and the 60 s waiter-acknowledge timeout.
// With REDIS_URL: BullMQ delayed jobs (survive restarts, work across instances).
// Without: in-process timers, re-armed from the database on start-up (see services/timers.js).
import { config } from './config.js';

const handlers = new Map();
let queue = null;

export function onJob(name, handler) {
  handlers.set(name, handler);
}

async function run(name, data) {
  const h = handlers.get(name);
  if (!h) return;
  try {
    await h(data);
  } catch (e) {
    console.error(`[jobs] ${name} failed:`, e.message);
  }
}

export async function initScheduler() {
  if (!config.redisUrl) return;
  const { Queue, Worker } = await import('bullmq');
  const { default: Redis } = await import('ioredis');
  const connection = new Redis(config.redisUrl, { maxRetriesPerRequest: null });
  queue = new Queue('rms-timers', { connection });
  new Worker('rms-timers', (job) => run(job.name, job.data), { connection });
  console.log('[jobs] BullMQ on');
}

export async function schedule(name, data, delayMs) {
  const delay = Math.max(0, Math.round(delayMs));
  if (queue) {
    await queue.add(name, data, { delay, removeOnComplete: true, removeOnFail: 100 });
  } else {
    setTimeout(() => run(name, data), delay).unref?.();
  }
}
