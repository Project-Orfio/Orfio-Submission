import type { DashboardSnapshot } from '@orfio/contracts';

const lecture = {
  state: 'active',
  courseCode: 'UR112-DEMO',
  title: 'Digital Logic and Design',
  startsAt: '2030-01-15T09:00:00.000Z',
  endsAt: '2030-01-15T10:00:00.000Z',
  capacity: 24,
  attendancePolicy: 'open',
} as const;

const start = Date.parse('2030-01-15T09:15:00.000Z');
const instant = (seconds: number) => new Date(start + seconds * 1000).toISOString();

const startingCredit = 8;
const initialDemoSnapshot: DashboardSnapshot = {
  asOf: instant(0),
  lecture: { ...lecture, creditedCount: startingCredit, entryPolicy: 'allowed' },
  occupancy: 12,
  recentPassages: [],
  deviceTelemetry: 'unavailable',
};

export interface LogicInputs {
  entry: boolean;
  exit: boolean;
  identity: boolean;
  policy: boolean;
  alreadyCredited: boolean;
}

export function evaluateLogic(inputs: LogicInputs) {
  const firstCredit = !inputs.alreadyCredited;
  const rulesPass = inputs.policy && firstCredit;
  return {
    ...inputs,
    firstCredit,
    rulesPass,
    passage: inputs.entry || inputs.exit,
    credit: inputs.entry && inputs.identity && rulesPass,
  };
}

const events = [
  { title: 'Ready to demonstrate', input: 'No new gate event.', process: 'The room begins with two independent totals.',
    memory: 'The synthetic lecture is active and attendance is open.', output: 'The starting readings are displayed.',
    at: 0, event: 'none', card: false, allowed: true, peopleDelta: 0, creditDelta: 0 },
  { title: 'Tap a recognized card', input: 'A synthetic student taps a registered card.',
    process: 'The card opens a six-second identity window.', memory: 'Save the pending identity for the next entry.',
    output: 'Card recognized. The engine is waiting for passage.',
    at: 1, event: 'scan', card: true, allowed: true, peopleDelta: 0, creditDelta: 0 },
  { title: 'Confirm a credited entry', input: 'The gate reports S1 followed by S2 while the scan is valid.',
    process: 'The entry is allowed, there is space, and the student has no prior credit.',
    memory: 'Consume the pending identity and record the passage and credit.', output: 'Physical occupancy and credited attendance both increase.',
    at: 3, event: 'entry', card: true, allowed: true, peopleDelta: 1, creditDelta: 1 },
  { title: 'Record an unidentified entry', input: 'The gate reports S1 followed by S2 without a new tap.',
    process: 'The previous entry consumed the pending identity.', memory: 'Record the physical passage without a student match.',
    output: 'Physical occupancy increases. Attendance credit stays the same.',
    at: 6, event: 'entry', card: false, allowed: true, peopleDelta: 1, creditDelta: 0 },
  { title: 'Record a blocked entry', input: 'The gate reports another entry after the demonstration sets entry policy to blocked.',
    process: 'The policy blocks credit, while the sensors still confirm a passage.',
    memory: 'Record the passage and the entry-policy violation.', output: 'Physical occupancy increases. Attendance credit stays the same.',
    at: 9, event: 'entry', card: false, allowed: false, peopleDelta: 1, creditDelta: 0 },
  { title: 'Confirm an exit', input: 'The gate reports S2 followed by S1.',
    process: 'Exit needs no card. The room count can decrease to zero.',
    memory: 'Record the physical exit. Previously earned credit stays on record.',
    output: 'Physical occupancy decreases. Attendance credit stays the same.',
    at: 12, event: 'exit', card: false, allowed: false, peopleDelta: -1, creditDelta: 0 },
] as const;

export function makeDemoSteps() {
  let snapshot = initialDemoSnapshot;
  let creditedCount = startingCredit;
  return events.map((event) => {
    creditedCount += event.creditDelta;
    const receivedAt = instant(event.at);
    const occupancyBefore = snapshot.occupancy;
    const direction = event.event === 'entry' || event.event === 'exit' ? event.event : null;
    snapshot = {
      ...snapshot,
      asOf: receivedAt,
      occupancy: occupancyBefore + event.peopleDelta,
      lecture: { ...lecture, creditedCount, entryPolicy: event.allowed ? 'allowed' : 'blocked' },
      recentPassages: direction
        ? [{ direction, receivedAt }, ...snapshot.recentPassages]
        : snapshot.recentPassages,
    };
    return {
      ...event,
      snapshot,
      logic: evaluateLogic({
        entry: event.event === 'entry',
        exit: event.event === 'exit',
        identity: event.card,
        policy: event.allowed && occupancyBefore < lecture.capacity,
        alreadyCredited: false,
      }),
    };
  });
}

export function numberRepresentations(value: number) {
  return [
    { label: 'Decimal', text: value.toString(10) },
    { label: 'Binary', text: value.toString(2) },
    { label: 'Octal', text: value.toString(8) },
    { label: 'Hexadecimal', text: value.toString(16).toUpperCase() },
  ];
}
