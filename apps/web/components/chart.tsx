"use client";

import { AreaSeries, ColorType, CrosshairMode, LineStyle, createChart, type AutoscaleInfoProvider, type UTCTimestamp } from "lightweight-charts";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { usd } from "@/lib/numbers";

const previewValues = [3031,3060,3048,3106,3096,3124,3077,3064,3099,3072,3092,3145,3129,3163,3140,3166,3145,3183,3172,3150,3196,3218,3189,3205,3186,3200,3200];
const previewPoints = previewValues.map((price, index) => ({ timestamp: 1_796_036_400 + index * 120, price }));
const ranges = [{ label: "15m", secs: 900 }, { label: "1h", secs: 3600 }, { label: "1d", secs: 86400 }];

export function MarketChart({ preview, points = [], price, stop, take }: {
  preview: boolean; points?: { timestamp: number; price: number }[]; price?: number; stop?: number; take?: number;
}) {
  const shell = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState(1);
  const [hover, setHover] = useState<number>();
  const data = useMemo(() => {
    const series = preview ? previewPoints : points;
    const latest = series.at(-1)?.timestamp;
    if (latest === undefined) return [];
    return Array.from(new Map(series.filter((point) => latest - point.timestamp <= ranges[range].secs)
      .map((point) => [point.timestamp, { time: point.timestamp as UTCTimestamp, value: point.price }])).values());
  }, [preview, points, range]);

  useEffect(() => {
    if (!shell.current || !data.length) return;
    const chart = createChart(shell.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "#121519" }, textColor: "#89929e", fontFamily: "Geist Mono Variable", fontSize: 10, attributionLogo: false },
      grid: { vertLines: { color: "#20252b" }, horzLines: { color: "#242a30", style: LineStyle.Dotted } },
      rightPriceScale: { borderColor: "#282d34", scaleMargins: { top: .15, bottom: .14 } },
      timeScale: { borderColor: "#282d34", timeVisible: true, secondsVisible: false, rightOffset: 1 },
      crosshair: { mode: CrosshairMode.Magnet, vertLine: { color: "#69765b" }, horzLine: { color: "#69765b" } },
    });
    const line = chart.addSeries(AreaSeries, {
      lineColor: "#c8f469", lineWidth: 2, topColor: "#99c34550", bottomColor: "#99c34500",
      lastValueVisible: false, priceLineVisible: false,
      priceFormat: { type: "custom", formatter: (value: number) => "$" + value.toLocaleString("en-US", { maximumFractionDigits: 2 }) },
      autoscaleInfoProvider: (original: Parameters<AutoscaleInfoProvider>[0]) => {
        const info = original();
        if (!info?.priceRange) return info;
        return { ...info, priceRange: {
          minValue: stop ? Math.min(info.priceRange.minValue, stop) : info.priceRange.minValue,
          maxValue: take ? Math.max(info.priceRange.maxValue, take) : info.priceRange.maxValue,
        } };
      },
    });
    line.setData(data);
    if (stop) line.createPriceLine({ price: stop, color: "#ed9294", lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "STOP" });
    if (take) line.createPriceLine({ price: take, color: "#6ed1ba", lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "TAKE" });
    chart.timeScale().fitContent();
    chart.subscribeCrosshairMove((event) => {
      const item = event.seriesData.get(line);
      setHover(item && "value" in item ? item.value : undefined);
    });
    return () => chart.remove();
  }, [data, stop, take]);

  const current = price ?? data.at(-1)?.value;
  const start = data[0]?.value;
  const change = current !== undefined && start ? (current / start - 1) * 100 : undefined;
  const rising = change !== undefined && change >= 0;
  const ChangeIcon = rising ? ArrowUpRight : ArrowDownRight;

  return <section className="panel market-panel" aria-label="Pool price chart">
    <div className="market-heading">
      <div className="market-pair">
        <div className="asset-pair"><span className="weth-symbol">Ξ</span><span className="usdc-symbol">$</span></div>
        <div><h2>WETH / USDC</h2><p>{preview ? "Illustrative price series" : "ExitLane demo pool"}</p></div>
      </div>
      <div className="segmented" aria-label="Chart range">{ranges.map(({ label }, index) =>
        <button key={label} type="button" aria-pressed={range === index} onClick={() => { setHover(undefined); setRange(index); }}>{label}</button>)}</div>
    </div>
    <div className="price-heading">
      <strong>{hover !== undefined || current !== undefined ? usd(hover ?? current!) : "—"}</strong>
      {change !== undefined && <span className={rising ? "up" : "down"}><ChangeIcon size={14} />{rising ? "+" : ""}{change.toFixed(2)}%</span>}
    </div>
    <div className="chart" ref={shell} role="img" aria-label="WETH pool price in USDC">
      {!data.length && <div className="chart-empty">Waiting for pool price data</div>}
    </div>
    <div className="chart-legend"><span><i className="legend-price" />Pool price</span><span><i className="legend-stop" />Stop loss</span><span><i className="legend-take" />Take profit</span></div>
  </section>;
}
