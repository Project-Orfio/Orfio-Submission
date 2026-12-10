import type { evaluateLogic } from './scenario';

type Logic = ReturnType<typeof evaluateLogic>;

function Signal({ label, value, y }: { label: string; value: boolean; y: number }) {
  return (
    <g className="viz-signal" data-high={value}>
      <text x="12" y={y} dominantBaseline="central">{label}</text>
      <rect x="144" y={y - 11} width="24" height="22" rx="4" />
      <text x="156" y={y} textAnchor="middle" dominantBaseline="central">{Number(value)}</text>
    </g>
  );
}

export function LogicCircuit({ logic }: { logic: Logic }) {
  return (
    <svg className="viz-circuit" viewBox="0 0 416 286" role="img" aria-labelledby="viz-circuit-title" direction="ltr">
      <title id="viz-circuit-title">
        { `Credit AND: entry ${Number(logic.entry)}, eligible identity ${Number(logic.identity)}, policy checks ${Number(logic.policy)}, no prior credit ${Number(logic.firstCredit)}. Credit output ${Number(logic.credit)}. Passage OR: entry ${Number(logic.entry)}, exit ${Number(logic.exit)}, output ${Number(logic.passage)}.` }
      </title>
      <Signal label="Confirmed entry" value={logic.entry} y={34} />
      <Signal label="Eligible identity" value={logic.identity} y={72} />
      <Signal label="Policy checks" value={logic.policy} y={110} />
      <Signal label="Already credited" value={logic.alreadyCredited} y={148} />
      <path className="viz-wire" data-high={logic.entry} d="M168 34h55v17h19" />
      <path className="viz-wire" data-high={logic.identity} d="M168 72h74" />
      <path className="viz-wire" data-high={logic.policy} d="M168 110h55V96h19" />
      <path className="viz-wire" data-high={logic.alreadyCredited} d="M168 148h13" />
      <path className="viz-gate" data-high={logic.firstCredit} d="M181 137l22 11-22 11z" />
      <circle className="viz-gate" data-high={logic.firstCredit} cx="208" cy="148" r="5" />
      <text className="viz-gate-label" x="187" y="178">NOT</text>
      <path className="viz-wire" data-high={logic.firstCredit} d="M213 148h20v-32h9" />
      <text className="viz-gate-label" x="241" y="154">{Number(logic.firstCredit)}</text>
      <path className="viz-gate" data-high={logic.credit} d="M242 38h19a46 46 0 0 1 0 92h-19z" />
      <text className="viz-gate-label" x="268" y="85" textAnchor="middle" dominantBaseline="central">AND</text>
      <path className="viz-wire" data-high={logic.credit} d="M307 84h39" />
      <g className="viz-signal viz-circuit-output" data-high={logic.credit}>
        <rect x="346" y="68" width="38" height="32" rx="6" />
        <text x="365" y="84" textAnchor="middle" dominantBaseline="central">{Number(logic.credit)}</text>
        <text x="365" y="120" textAnchor="middle">Credit</text>
      </g>
      <path className="viz-circuit-divider" d="M12 194h392" />

      <Signal label="Confirmed entry" value={logic.entry} y={217} />
      <Signal label="Confirmed exit" value={logic.exit} y={255} />
      <path className="viz-wire" data-high={logic.entry} d="M168 217h56v8h29" />
      <path className="viz-wire" data-high={logic.exit} d="M168 255h56v-8h29" />
      <path className="viz-gate" data-high={logic.passage} d="M244 212Q284 208 308 236Q284 264 244 260Q266 236 244 212Z" />
      <text className="viz-gate-label" x="277" y="236" textAnchor="middle" dominantBaseline="central">OR</text>
      <path className="viz-wire" data-high={logic.passage} d="M308 236h38" />
      <g className="viz-signal viz-circuit-output" data-high={logic.passage}>
        <rect x="346" y="220" width="38" height="32" rx="6" />
        <text x="365" y="236" textAnchor="middle" dominantBaseline="central">{Number(logic.passage)}</text>
        <text x="365" y="273" textAnchor="middle">Passage</text>
      </g>
    </svg>
  );
}
