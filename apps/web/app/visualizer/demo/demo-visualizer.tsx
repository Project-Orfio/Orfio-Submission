'use client';

import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { VisualizerView } from '../visualizer-view';
import { LogicCircuit } from './logic-circuit';
import { makeDemoSteps, numberRepresentations } from './scenario';

const steps = makeDemoSteps();
type Step = (typeof steps)[number];

const stages = [
  { key: 'input', label: 'Input' },
  { key: 'process', label: 'Process' },
  { key: 'memory', label: 'Memory' },
  { key: 'output', label: 'Output' },
] as const;

const truthRows = Array.from({ length: 8 }, (_, row) => [
  Number((row & 4) !== 0), Number((row & 2) !== 0), Number((row & 1) !== 0),
]);

function TruthTable({ logic }: { logic: Step['logic'] }) {
  const activeRow = Number(logic.entry) * 4 + Number(logic.identity) * 2 + Number(logic.rulesPass);
  return (
    <section className="viz-explanation viz-truth" aria-labelledby="viz-truth-title">
      <h2 id="viz-truth-title">Credit truth table</h2>
      <p>Rules pass when policy checks pass and prior credit is absent. The marker follows each simulated event.</p>
      <table>
        <caption className="viz-sr-only">All combinations for the simplified credit rule. One means yes, zero means no.</caption>
        <thead><tr><th scope="col">Entry</th><th scope="col">Identity</th><th scope="col">Rules pass</th><th scope="col">Credit</th></tr></thead>
        <tbody>
          {truthRows.map((row, index) => (
            <tr key={index} aria-current={index === activeRow ? 'true' : undefined}>
              <td>{row[0]}{index === activeRow && <span className="viz-truth-marker"><span aria-hidden="true">•</span><span className="viz-sr-only"> Current row</span></span>}</td>
              <td>{row[1]}</td><td>{row[2]}</td><td>{index === 7 ? 1 : 0}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Walkthrough({ step, phase, onPhase }: { step: Step; phase: number; onPhase: (phase: number) => void }) {
  const stage = stages[phase];
  if (!stage) throw new Error('The selected stage is missing');
  const occupancyChange = step.peopleDelta > 0 ? '+1 person' : step.peopleDelta < 0 ? '−1 person' : 'No change';

  return (
    <div className="viz-lesson">
      <section className="viz-explanation viz-trace" aria-labelledby="viz-lesson-title">
        <h2 id="viz-lesson-title">Follow the event</h2>
        <ol className="viz-stages" aria-label="Processing stages" role="list">
          {stages.map(({ key, label }, index) => (
            <li key={key}>
              <button type="button" aria-pressed={index === phase} onClick={() => onPhase(index)}>{label}</button>
            </li>
          ))}
        </ol>
        <div className="viz-phase">
          <p aria-live="polite"><strong>{stage.label}</strong> {step[stage.key]}</p>
          <button type="button" className="viz-button viz-stage-next" aria-disabled={phase === stages.length - 1}
            onClick={() => onPhase(Math.min(phase + 1, stages.length - 1))}>
            Next stage <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
      </section>
      <section className="viz-explanation viz-logic" aria-labelledby="viz-logic-title" data-focused={stage.key === 'process'}>
        <h2 id="viz-logic-title">Attendance logic</h2>
        <p>Simplified F-04 model for this simulated lecture. Policy checks cover entry permission, open attendance and space before entry.</p>
        <LogicCircuit logic={step.logic} />
        <p>Each confirmed entry increases occupancy, even when policy or identity prevents credit. An exit lowers the count if it’s above zero. A card tap alone changes neither count.</p>
        <dl className="viz-step-results">
          <div><dt>Physical occupancy</dt><dd>{occupancyChange}</dd></div>
          <div><dt>Attendance credit</dt><dd>{step.logic.credit ? '+1 credit' : 'No change'}</dd></div>
        </dl>
      </section>
      <TruthTable logic={step.logic} />
      <details className="viz-explanation viz-bases">
        <summary>Physical occupancy in four number systems</summary>
        <dl>
          {numberRepresentations(step.snapshot.occupancy).map(({ label, text }) => (
            <div key={label}><dt>{label}</dt><dd><code>{text}</code></dd></div>
          ))}
        </dl>
      </details>
    </div>
  );
}

export function DemoVisualizer() {
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState(0);
  const step = steps[index];
  if (!step) throw new Error('The current walkthrough step is missing');
  const lastStep = index === steps.length - 1;

  function selectStep(next: number) {
    if (next < 0 || next >= steps.length) return;
    setIndex(next);
    setPhase(0);
  }

  return (
    <VisualizerView snapshot={step.snapshot} connection="current"
      walkthrough={<Walkthrough step={step} phase={phase} onPhase={setPhase} />}
      controls={
        <section className="viz-demo" aria-label="Simulated walkthrough">
          <div>
            <p>Fixed synthetic data. No device is connected to this walkthrough.</p>
            <div role="status"><span>Step {index + 1} of {steps.length}</span><h2>{step.title}</h2></div>
          </div>
          <div className="viz-demo-actions">
            <button type="button" className="viz-button" onClick={() => selectStep(0)}>Reset</button>
            <button type="button" className="viz-button" aria-disabled={index === 0} onClick={() => selectStep(index - 1)}>Previous step</button>
            <button type="button" className="viz-button viz-primary" aria-disabled={lastStep} onClick={() => selectStep(index + 1)}>Next step</button>
          </div>
        </section>
      } />
  );
}
