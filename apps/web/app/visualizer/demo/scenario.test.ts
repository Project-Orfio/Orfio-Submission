import { dashboardSnapshotSchema } from '@orfio/contracts';
import { expect, test } from 'vitest';
import { evaluateLogic, makeDemoSteps, numberRepresentations } from './scenario';

test('the UR112 walkthrough keeps counts, passage history, and the truth-table row in sync', () => {
  const steps = makeDemoSteps();
  expect(makeDemoSteps()).toEqual(steps);

  const readings = steps.map((step) => {
    const { occupancy, lecture, recentPassages, asOf } = dashboardSnapshotSchema.parse(step.snapshot);
    expect(lecture.state).toBe('active');
    expect(step.creditDelta).toBe(Number(step.logic.credit));
    expect(step.logic.passage).toBe(step.event === 'entry' || step.event === 'exit');
    return [occupancy, lecture.state === 'active' ? lecture.creditedCount : null,
      recentPassages.filter((passage) => passage.receivedAt === asOf).map((passage) => passage.direction)];
  });
  expect(readings).toEqual([
    [12, 8, []],
    [12, 8, []],
    [13, 9, ['entry']],
    [14, 9, ['entry']],
    [15, 9, ['entry']],
    [14, 9, ['exit']],
  ]);
  expect(steps.at(-1)?.snapshot.recentPassages.map(({ direction }) => direction)).toEqual(['exit', 'entry', 'entry', 'entry']);
});

test('each representation describes the same physical count in its stated base', () => {
  expect(numberRepresentations(14)).toEqual([
    { label: 'Decimal', text: '14' },
    { label: 'Binary', text: '1110' },
    { label: 'Octal', text: '16' },
    { label: 'Hexadecimal', text: 'E' },
  ]);
});

test('credit requires an entry, eligible identity, passing policy checks, and no prior credit', () => {
  const eligibleEntry = { entry: true, exit: false, identity: true, policy: true, alreadyCredited: false };
  expect(evaluateLogic(eligibleEntry)).toMatchObject({ passage: true, rulesPass: true, credit: true });
  expect(evaluateLogic({ ...eligibleEntry, identity: false })).toMatchObject({ passage: true, credit: false });
  expect(evaluateLogic({ ...eligibleEntry, policy: false })).toMatchObject({ passage: true, rulesPass: false, credit: false });
  expect(evaluateLogic({ ...eligibleEntry, alreadyCredited: true })).toMatchObject({ passage: true, firstCredit: false, credit: false });
  expect(evaluateLogic({ ...eligibleEntry, entry: false, exit: true })).toMatchObject({ passage: true, credit: false });
  expect(evaluateLogic({ ...eligibleEntry, entry: false })).toMatchObject({ passage: false, credit: false });
});
