/** Small code-native pixel illustrations, matching the existing tier medals. */
function Spark({
  x,
  y,
  color = "#ffd93d",
}: {
  x: number;
  y: number;
  color?: string;
}) {
  return <path d={`M${x + 3} ${y}h3v3h3v3h-3v3h-3v-3h-3v-3h3z`} fill={color} />;
}
export function PixelCrown() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 20"
      width="22"
      height="18"
      shapeRendering="crispEdges"
    >
      <path d="M1 3h4v4h4V1h6v6h4V3h4v13H1z" fill="#1a1a1e" />
      <path d="M3 5h2v4h6V3h2v6h6V5h2v9H3z" fill="#ffd93d" />
      <path d="M3 17h18v3H3z" fill="#1a1a1e" />
      <path d="M5 17h14v1H5z" fill="#e6a628" />
    </svg>
  );
}
export function ArcadeArt({ kind }: { kind: "duel" | "league" }) {
  return (
    <div className={`arena-art arena-art-${kind}`} aria-hidden="true">
      <svg
        viewBox="0 0 224 130"
        width="224"
        height="130"
        fill="none"
        shapeRendering="crispEdges"
      >
        <path d="M16 112h192v2H16z" fill="currentColor" opacity=".15" />
        <g className="arena-art-spark">
          <Spark x={18} y={20} />
          <Spark x={192} y={32} color="#2e7bff" />
          <Spark x={177} y={94} color="#ff2e4c" />
        </g>
        {kind === "duel" ? (
          <>
            <path d="M18 52h76v57H18z" fill="#1a1a1e" opacity=".15" />
            <path d="M132 52h76v57h-76z" fill="#1a1a1e" opacity=".15" />
            <path d="M14 46h76v56H14z" fill="#1a1a1e" />
            <path d="M17 49h70v50H17z" fill="#e0eaff" />
            <path d="M17 49h70v12H17z" fill="#2e7bff" />
            <path d="M128 46h76v56h-76z" fill="#1a1a1e" />
            <path d="M131 49h70v50h-70z" fill="#ffe0de" />
            <path d="M131 49h70v12h-70z" fill="#ff2e4c" />
            <path
              d="M22 53h3v3h-3zM28 53h3v3h-3zM34 53h3v3h-3zM136 53h3v3h-3zM142 53h3v3h-3zM148 53h3v3h-3z"
              fill="#f5eedc"
            />
            <g fill="#1a1a1e">
              <path d="M29 70h5v5h5v5h-5v5h-5v-5h-5v-5h5zM48 83h18v4H48z" />
              <path d="M143 70h5v5h5v5h-5v5h-5v-5h-5v-5h5zM162 83h18v4h-18z" />
            </g>
            <path d="M24 36h16v4H24z" fill="#2e7bff" />
            <path d="M178 36h16v4h-16z" fill="#ff2e4c" />
            <g className="arena-art-bolt">
              <path d="M109 25h16l-10 30h12l-26 39 7-28H96z" fill="#1a1a1e" />
              <path d="M111 28h10l-10 30h10l-15 24 6-19h-12z" fill="#ffd93d" />
            </g>
            <path d="M35 105h40v5H35zM148 105h40v5h-40z" fill="#1a1a1e" />
          </>
        ) : (
          <>
            <path
              d="M32 84h48v29H32zM80 68h64v45H80zM144 92h48v21h-48z"
              fill="#1a1a1e"
            />
            <path d="M35 87h42v23H35z" fill="#b9cdf5" />
            <path d="M83 71h58v39H83z" fill="#ffdc59" />
            <path d="M147 95h42v15h-42z" fill="#f3b2b9" />
            <path
              d="M109 81h7v19h-5V87h-2zM51 93h10v4h-5v3h5v4H51v-7h5v-1h-5zM164 99h9v8h-9v-3h5v-1h-5z"
              fill="#1a1a1e"
            />
            <g className="arena-art-trophy">
              <path
                d="M94 17h36v9h13v21h-13v6h-12v8h10v5H96v-5h10v-8H94v-6H81V26h13z"
                fill="#1a1a1e"
              />
              <path
                d="M97 20h30v25h-5v5h-20v-5h-5zM84 29h10v5h-5v7h5v3H84zM130 29h10v15h-10v-3h5v-7h-5zM109 50h6v11h-6zM99 61h26v2H99z"
                fill="#ffd93d"
              />
              <path d="M100 23h4v15h-4z" fill="#fff7bf" />
              <path d="M118 41h6v5h-6z" fill="#df9d21" />
            </g>
          </>
        )}
      </svg>
    </div>
  );
}
export function LeagueCrest({ seed }: { seed: string }) {
  let hash = 2166136261;
  for (const c of seed) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619) >>> 0;
  const color = ["#2e7bff", "#ff2e4c", "#b046ff", "#5ec614", "#dba51e"][
    hash % 5
  ];
  return (
    <span className="arena-league-crest" aria-hidden="true">
      <svg
        width="36"
        height="40"
        viewBox="0 0 18 20"
        shapeRendering="crispEdges"
      >
        <path d="M0 0h18v13h-2v2h-2v2h-2v2H6v-2H4v-2H2v-2H0z" fill="#1a1a1e" />
        <path d="M2 2h14v10h-2v2h-2v2h-2v1H8v-1H6v-2H4v-2H2z" fill={color} />
        <path d="M4 4h2v2H4zM4 6h1v4H4z" fill="#fff" opacity=".55" />
        {hash % 2 === 0 ? (
          <path d="M8 4h3L9 8h3l-5 6 1-5H6z" fill="#fff5d6" />
        ) : (
          <path d="M8 5h2v2h2v3h-2v2H8v-2H6V7h2z" fill="#fff5d6" />
        )}
      </svg>
    </span>
  );
}
