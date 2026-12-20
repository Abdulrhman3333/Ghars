import { savePersonalMarks } from '@/lib/actions/marks';
import { acknowledgeChanges, flushSessionMarkChanges, getSessionMarkChanges } from './local-marks';

const pendingSync = new Map<string, Promise<boolean>>();

export function syncPersonalMarks(key: string, owner: string): Promise<boolean> {
  const previous = pendingSync.get(key) ?? Promise.resolve(false);
  const sync = previous.catch(() => false).then(async () => {
    await flushSessionMarkChanges(key);
    const changes = await getSessionMarkChanges(key);
    if (!changes.length) return false;

    const result = await savePersonalMarks(changes, owner);
    if (result.error) throw new Error(result.error);
    await acknowledgeChanges(key, changes.map(change => change.id));
    return true;
  }).finally(() => {
    if (pendingSync.get(key) === sync) pendingSync.delete(key);
  });
  pendingSync.set(key, sync);
  return sync;
}
