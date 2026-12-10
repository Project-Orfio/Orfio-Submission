import type { LecturerHallResult } from '@orfio/contracts';
import { lecturerHallCalibrationSchema } from '@orfio/contracts';

const origin = 'http://127.0.0.1:3080';

export async function setDemoLight(state: 'on' | 'off', request: AbortSignal): Promise<LecturerHallResult> {
  let dispatched = false;
  const signal = AbortSignal.any([request, AbortSignal.timeout(3400)]);
  try {
    const sample = await fetch(origin + '/sample', { signal, redirect: 'error' });
    if (!sample.ok) return { status: 'unavailable' };
    const parsed = lecturerHallCalibrationSchema.safeParse(await sample.json());
    if (!parsed.success || parsed.data.on === parsed.data.off) return { status: 'unavailable' };
    if (parsed.data.active) return { status: 'busy' };
    if (request.aborted) return { status: 'unknown', reason: 'closed' };

    dispatched = true;
    const result = await fetch(origin + '/light?state=' + state, {
      method: 'POST', headers: { Origin: origin, 'X-Orfio-Bench': '1' }, signal, redirect: 'error',
    });
    await result.body?.cancel();
    if (result.status === 409) return { status: 'busy' };
    if (result.ok) return { status: 'commanded_unverified' };
  } catch {
    // A failed response after dispatch cannot establish whether the servo moved.
  }
  return dispatched ? { status: 'unknown', reason: 'transport_error' } : { status: 'unavailable' };
}
