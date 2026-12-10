import type { DoorOutcome } from '@orfio/contracts';

export interface DoorOutcomeSource {
  current(): DoorOutcome;
}

export const unavailableDoorSource: DoorOutcomeSource = {
  current: () => ({ status: 'device_offline' }),
};
