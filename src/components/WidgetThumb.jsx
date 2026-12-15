// Miniature drawings of the widget types, shown in "Lägg till widget" so it is easy to see what can be made.
// Colours follow the theme: --data for the widget colour, --off / --surface-2 for the inactive parts.

const DRAW = {
  value: (
    <text x="32" y="27" textAnchor="middle" className="th-text">
      21,5°
    </text>
  ),
  chart: <path d="M6 30 L16 22 L24 26 L34 12 L44 18 L58 8" className="th-line" />,
  gauge: (
    <>
      <path d="M14 32 A18 18 0 0 1 50 32" className="th-track" />
      <path d="M14 32 A18 18 0 0 1 41 16.4" className="th-line" />
    </>
  ),
  switch: (
    <>
      <rect x="18" y="12" width="28" height="16" rx="8" className="th-fill" />
      <circle cx="38" cy="20" r="5.5" className="th-knob" />
    </>
  ),
  status: (
    <>
      <circle cx="20" cy="20" r="6" className="th-fill" />
      <rect x="31" y="16" width="22" height="8" rx="2" className="th-off" />
    </>
  ),
  number: (
    <>
      <rect x="8" y="18.5" width="48" height="3" rx="1.5" className="th-off" />
      <rect x="8" y="18.5" width="30" height="3" rx="1.5" className="th-fill" />
      <circle cx="38" cy="20" r="5" className="th-fill" />
    </>
  ),
  button: (
    <>
      <circle cx="32" cy="20" r="13" className="th-fill" />
      <path d="M27 21a5 5 0 0 1 10 0c0 3 1.5 4 1.5 4h-13s1.5-1 1.5-4M31 27.5a1.2 1.2 0 0 0 2 0" className="th-knob-line" />
    </>
  ),
  consumption: (
    <>
      {[
        [8, 14],
        [16, 20],
        [24, 10],
        [32, 17],
        [40, 22],
        [48, 13],
      ].map(([x, h]) => (
        <rect key={x} x={x} y={33 - h} width="6" height={h} rx="1" className="th-fill" />
      ))}
      <rect x="56" y="27" width="6" height="6" rx="1" className="th-off" />
    </>
  ),
  sum: (
    <>
      {[6, 26, 46].map((x) => (
        <g key={x}>
          <rect x={x} y="10" width="12" height="9" rx="2" className="th-fill" />
          <rect x={x} y="24" width="12" height="3" rx="1.5" className="th-off" />
        </g>
      ))}
    </>
  ),
  media: (
    <>
      <rect x="8" y="7" width="12" height="12" rx="2" className="th-off" />
      <rect x="24" y="8" width="30" height="4" rx="2" className="th-fill" />
      <rect x="24" y="15" width="20" height="3" rx="1.5" className="th-off" />
      <path d="M10 25v9l7-4.5z" className="th-fill" />
      <rect x="24" y="28.5" width="32" height="3" rx="1.5" className="th-off" />
      <rect x="24" y="28.5" width="18" height="3" rx="1.5" className="th-fill" />
    </>
  ),
  thermostat: (
    <>
      <circle cx="20" cy="17" r="10" className="th-track" />
      <path d="M12.9 24.1A10 10 0 1 1 27.1 24.1" className="th-line" />
      <rect x="36" y="9" width="20" height="5" rx="2.5" className="th-fill" />
      <rect x="36" y="18" width="14" height="3" rx="1.5" className="th-off" />
      <rect x="8" y="30" width="14" height="5" rx="2.5" className="th-fill" />
      <rect x="25" y="30" width="14" height="5" rx="2.5" className="th-off" />
      <rect x="42" y="30" width="14" height="5" rx="2.5" className="th-off" />
    </>
  ),
  heatmap: (
    <>
      {[0, 1, 2, 3].map((r) =>
        [0, 1, 2, 3, 4, 5].map((c) => {
          const v = [0.15, 0.3, 0.9, 1, 0.45, 0.15, 0.2, 0.6, 1, 0.8, 0.3, 0.1, 0.1, 0.35, 0.55, 0.4, 0.15, 0.05, 0.05, 0.15, 0.25, 0.2, 0.1, 0.05][r * 6 + c];
          return <rect key={`${r}-${c}`} x={8 + c * 8.2} y={4 + r * 8.2} width="7.4" height="7.4" rx="1" className="th-fill" opacity={v} />;
        }),
      )}
    </>
  ),
  schedule: (
    <>
      {[10, 20, 30].map((y, i) => (
        <g key={y}>
          <rect x="6" y={y - 2.5} width="12" height="5" rx="2.5" className={i === 1 ? 'th-fill' : 'th-off'} />
          <rect x="22" y={y - 1.5} width="18" height="3" rx="1.5" className="th-off" />
          <rect x="46" y={y - 2.5} width="12" height="5" rx="2.5" className="th-fill" />
        </g>
      ))}
    </>
  ),
  mode: (
    <>
      <rect x="6" y="13" width="16" height="14" rx="3" className="th-fill" />
      <rect x="24" y="13" width="16" height="14" rx="3" className="th-off" />
      <rect x="42" y="13" width="16" height="14" rx="3" className="th-off" />
    </>
  ),
  spotprice: (
    <>
      {[3, 2.5, 2, 2.5, 5, 8, 7, 5, 4.5, 5, 7, 9, 10, 8, 6, 4].map((v, i) => (
        <rect key={i} x={6 + i * 3.3} y={34 - v * 2.6} width="2.6" height={v * 2.6} rx="0.6" className={i < 7 ? 'th-off' : 'th-fill'} />
      ))}
    </>
  ),
  card: (
    <>
      {[10, 20, 30].map((y) => (
        <g key={y}>
          <rect x="8" y={y - 2} width="22" height="4" rx="2" className="th-off" />
          <rect x="40" y={y - 2} width="16" height="4" rx="2" className="th-fill" />
        </g>
      ))}
    </>
  ),
};

export function WidgetThumb({ type }) {
  return (
    <svg className="widget-thumb" viewBox="0 0 64 40" aria-hidden="true">
      {DRAW[type]}
    </svg>
  );
}
