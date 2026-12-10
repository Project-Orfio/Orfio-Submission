import type { DashboardSnapshot } from '@orfio/contracts';

type Direction = DashboardSnapshot['recentPassages'][number]['direction'];

const seatingSections = [
  { label: 'Left seating section', x: 64, width: 115 },
  { label: 'Central seating section', x: 215, width: 290 },
  { label: 'Right seating section', x: 541, width: 115 },
];

export function HallSchematic({ direction, stale, simulated }: { direction?: Direction; stale: boolean; simulated: boolean }) {
  return (
    <figure className="viz-hall" aria-labelledby="viz-hall-title">
      <div className="viz-hall-heading">
        <h2 id="viz-hall-title">Lecture hall</h2>
        <span>Top-down schematic</span>
      </div>
      <svg className="viz-map" viewBox="0 0 720 426" role="img" aria-labelledby="viz-map-title viz-map-description">
        <title id="viz-map-title">Top-down lecture hall with three tiered seating sections</title>
        <desc id="viz-map-description">The entrance opens inward at the top-left corner on the lower floor. The front stage has a projection area and a lecturer desk slightly left of center. The central seating section is wider than the two sections along the walls.</desc>
        <rect className="viz-map-floor" x="36" y="38" width="648" height="363" rx="4" />
        <path className="viz-map-wall" d="M64 38H40Q36 38 36 42V397Q36 401 40 401H680Q684 401 684 397V42Q684 38 680 38H127" />
        <path className="viz-map-threshold" d="M64 38h63" />
        <path className="viz-map-door" d="M64 38v63a63 63 0 0 0 63-63" />
        <path className="viz-map-door-leaf" d="M64 38v63" />
        <text x="96" y="25" textAnchor="middle">Entrance</text>

        <rect className="viz-map-stage" x="163" y="53" width="499" height="100" rx="5" />
        <path className="viz-map-stage-edge" d="M163 145h499m-499 8h499" />
        <text className="viz-map-secondary" x="640" y="80" textAnchor="end">Front stage</text>
        <rect className="viz-map-board" x="261" y="64" width="198" height="27" rx="3" />
        <text x="360" y="83" textAnchor="middle">Projection area</text>
        <rect className="viz-map-desk" x="267" y="107" width="102" height="26" rx="4" />
        <path className="viz-map-leader" d="M369 120h18" />
        <text x="396" y="126">Lecturer desk</text>

        <path className="viz-map-aisle" d="M197 197v172m326-172v172" />
        <text className="viz-map-secondary" x="360" y="181" textAnchor="middle">Front aisle</text>
        {seatingSections.map(({ label, x, width }) => (
          <g key={label}>
            <title>{label}</title>
            {[0, 1, 2, 3, 4].map((tier) => {
              const y = 202 + tier * 34;
              return (
                <g key={tier}>
                  <rect className="viz-map-bench" x={x} y={y} width={width} height="22" rx="3" />
                  <path className="viz-map-bench-line" d={`M${x + 8} ${y + 7}h${width - 16}`} />
                </g>
              );
            })}
          </g>
        ))}
        <text className="viz-map-secondary" x="360" y="383" textAnchor="middle">Tiered seating</text>

        {direction && (
          <g className="viz-map-passage" data-stale={stale} aria-hidden="true">
            <path className="viz-map-arrow" d={direction === 'entry'
              ? 'M99 56v24m-7-7 7 7 7-7'
              : 'M99 80V56m-7 7 7-7 7 7'} />
          </g>
        )}
      </svg>
      <figcaption>
        <span>Approximate layout · three seating sections</span>
        {direction && <span className="viz-map-note">{simulated ? 'Latest simulated passage' : stale ? 'Last known passage' : 'Latest recorded passage'} · {direction === 'entry' ? 'Entry' : 'Exit'}</span>}
      </figcaption>
    </figure>
  );
}
