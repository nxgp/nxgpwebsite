// Serves the sample data through the same interface a real store will use.
import type { OpsSource, QueueRecord } from '../types'
import { sampleMe, sampleStaff, vettingRecords } from './data'
import { vettingQueue } from './vetting'

const queues = new Map<string, ReadonlyArray<QueueRecord>>([[vettingQueue.id, vettingRecords]])

export const sampleSource: OpsSource = {
  me: async () => sampleMe,
  staff: async () => sampleStaff,
  records: async (queueId) => queues.get(queueId) ?? [],
  record: async (queueId, recordId) => queues.get(queueId)?.find((r) => r.id === recordId),
}
