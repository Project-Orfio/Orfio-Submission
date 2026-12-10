import { doorStatusSchema } from '@orfio/contracts';
import type { DoorOutcome } from '@orfio/contracts';
import type { DoorOutcomeSource } from './door-source';

export const demoDoorSource: DoorOutcomeSource & {
  statuses: typeof doorStatusSchema.options;
  select: (value: string) => DoorOutcome;
} = {
  current: () => ({ status: 'ready' }),
  statuses: doorStatusSchema.options,
  select(value) {
    const status = doorStatusSchema.safeParse(value);
    return { status: status.success ? status.data : 'system_error' };
  },
};
