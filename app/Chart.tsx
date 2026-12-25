// Bar or line chart in plain SVG, drawn for the real card size (no scaling, so text stays readable).
import { memo } from "react";
import type { ChartContent } from "../shared/model";

const COLORS = ["var(--p-c1)", "var(--p-c2)", "var(--p-c3)", "var(--p-c4)", "var(--p-c5)"];
const nf = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const small = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });
const tiny = new Intl.NumberFormat(undefined, { notation: "scientific", maximumSignificantDigits: 6 });
const number = (n: number) => (n && Math.abs(n) < 0.0001 ? tiny : Math.abs(n) < 1 ? small : nf).format(n);

/** Round ticks that cover the values and always contain 0. */
export function ticksFor(values: readonly number[]): number[] {
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  const raw = (max - min || 1) / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * pow >= raw) ?? 10) * pow || 1;
  const out: number[] = [];
  for (let i = Math.floor(min / step); i <= Math.ceil(max / step); i++) out.push(Number((i * step).toPrecision(12)));
  return out;
}

export const Chart = memo(function Chart({ chart, width, height }: { chart: ChartContent; width: number; height: number }) {
  const { labels, series, type, unit } = chart;
  const ticks = ticksFor(series.flatMap((s) => s.values));
  const text = (n: number) => `${number(n)}${unit ? ` ${unit}` : ""}`;
  const legend = series.length > 1;
  const left = Math.max(...ticks.map((t) => text(t).length)) * 6.6 + 14;
  const box = { x: left, y: legend ? 34 : 18, w: Math.max(40, width - left - 14), h: Math.max(30, height - (legend ? 34 : 18) - 30) };
  const [lo, hi] = [ticks[0] ?? 0, ticks[ticks.length - 1] ?? 1];
  const y = (v: number) => box.y + box.h - ((v - lo) / (hi - lo || 1)) * box.h;
  const slot = box.w / labels.length;
  const x = (i: number) => box.x + slot * (i + 0.5);
  const every = Math.ceil((Math.max(...labels.map((l) => Math.min(l.length, 16))) * 6.8 + 8) / slot);
  const bar = Math.min(56, (slot * 0.72) / series.length);
  const showValues = type === "bar" && series.length === 1 && labels.length <= 10 &&
    series[0]?.values.every((v) => number(v).length * 6.8 + 4 <= slot);
  return (
    <svg className="p-chart" width={width} height={height} role="img" aria-label={series.map((s) => `${s.name}: ${s.values.map((v, i) => `${labels[i]} ${text(v)}`).join(", ")}`).join("; ")}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={box.x} x2={box.x + box.w} y1={y(t)} y2={y(t)} className={t === 0 ? "p-axis" : "p-grid"} />
          <text x={box.x - 8} y={y(t) + 4} textAnchor="end">{text(t)}</text>
        </g>
      ))}
      {labels.map((l, i) =>
        i % every === 0 ? (
          <text key={x(i)} x={x(i)} y={box.y + box.h + 20} textAnchor="middle">
            {l.length > 16 ? `${l.slice(0, 15)}…` : l}
          </text>
        ) : null,
      )}
      {series.map((s, si) => {
        const color = COLORS[si];
        const part = (i: number) => ({
          "data-plot": JSON.stringify([si, i, s.name.slice(0, 48), labels[i]?.slice(0, 48)]).slice(0, 256),
          "data-label": `${type === "bar" ? "Bar" : "Point"} ${labels[i]}${legend ? ` · ${s.name}` : ""}`.slice(0, 120),
        });
        if (type === "line") {
          const points = s.values.map((v, i) => [x(i), y(v)] as const);
          return (
            <g key={color}>
              <polyline points={points.map((p) => p.join(",")).join(" ")} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
              {points.map(([px, py], i) => (
                <circle {...part(i)} key={px} cx={px} cy={py} r={3} fill={color}>
                  <title>{`${labels[i]}, ${s.name}: ${text(s.values[i] ?? 0)}`}</title>
                </circle>
              ))}
            </g>
          );
        }
        return s.values.map((v, i) => {
          const bx = x(i) + (si - series.length / 2) * bar;
          return (
            <g {...part(i)} key={bx}>
              <rect x={bx + 1} y={Math.min(y(v), y(0))} width={Math.max(1, bar - 2)} height={Math.abs(y(v) - y(0))} rx={2} fill={color}>
                <title>{`${labels[i]}, ${s.name}: ${text(v)}`}</title>
              </rect>
              {showValues ? (
                <text x={bx + bar / 2} y={y(v) + (v < 0 ? 14 : -5)} textAnchor="middle" className="p-value">{number(v)}</text>
              ) : null}
            </g>
          );
        });
      })}
      {legend ? series.map((s, i) => {
        const lx = box.x + series.slice(0, i).reduce((n, o) => n + o.name.length * 6.8 + 34, 0);
        return (
          <g key={COLORS[i]}>
            <rect x={lx} y={8} width={10} height={10} rx={2} fill={COLORS[i]} />
            <text x={lx + 15} y={17}>{s.name}</text>
          </g>
        );
      }) : null}
    </svg>
  );
});
