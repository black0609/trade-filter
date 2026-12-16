import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createChart, CrosshairMode, LineStyle } from 'lightweight-charts';

function calcSMA(bars, period) {
  const out = [];
  let sum = 0;
  for (let i = 0; i < bars.length; i += 1) {
    sum += bars[i][4];
    if (i >= period) {
      sum -= bars[i - period][4];
    }
    if (i >= period - 1) {
      out.push({
        time: bars[i][0],
        value: Number((sum / period).toFixed(2)),
      });
    }
  }
  return out;
}

export default function CandlestickChart({ bars, theme, colorScheme }) {
  const containerRef = useRef(null);
  const chartRef = useRef(null);
  const [rangeMode, setRangeMode] = useState('3m');
  const [showBox, setShowBox] = useState(true);
  const [boxWindow, setBoxWindow] = useState(20);
  const [hoverInfo, setHoverInfo] = useState(null);

  const seriesData = useMemo(() => {
    if (!bars || bars.length === 0) return null;
    const candles = bars.map((b) => ({
      time: b[0],
      open: b[1],
      high: b[2],
      low: b[3],
      close: b[4],
    }));
    const ma5 = calcSMA(bars, 5);
    const ma10 = calcSMA(bars, 10);
    const ma20 = calcSMA(bars, 20);
    const ma60 = calcSMA(bars, 60);

    const maMap = new Map();
    const put = (arr, key) => {
      for (const p of arr) {
        const cur = maMap.get(p.time) || {};
        cur[key] = p.value;
        maMap.set(p.time, cur);
      }
    };
    put(ma5, 'ma5');
    put(ma10, 'ma10');
    put(ma20, 'ma20');
    put(ma60, 'ma60');

    return { candles, ma5, ma10, ma20, ma60, maMap };
  }, [bars]);

  const boxZone = useMemo(() => {
    if (!bars || bars.length < 6) return null;
    let winBars;
    if (bars.length >= boxWindow + 4) {
      winBars = bars.slice(-(boxWindow + 3), -3);
    } else if (bars.length >= 8) {
      winBars = bars.slice(0, -3);
    } else {
      winBars = bars;
    }
    if (!winBars || winBars.length === 0) return null;

    let upper = -Infinity;
    let lower = Infinity;
    for (const b of winBars) {
      if (b[2] > upper) upper = b[2];
      if (b[3] < lower) lower = b[3];
    }
    if (!Number.isFinite(upper) || !Number.isFinite(lower) || lower <= 0) return null;

    const lastClose = bars[bars.length - 1][4];
    const span = upper - lower;
    const rangePct = Number((((upper - lower) / lower) * 100).toFixed(1));
    const posPct = span > 0 ? Number((((lastClose - lower) / span) * 100).toFixed(1)) : 50;
    const distUpperPct = Number((((lastClose - upper) / upper) * 100).toFixed(2));
    const distLowerPct = Number((((lastClose - lower) / lower) * 100).toFixed(2));

    let statusText = '區間中段';
    let statusClass = 'mid';
    if (distUpperPct > 0.5) {
      statusText = `突破上緣 +${distUpperPct.toFixed(1)}%`;
      statusClass = 'breakout';
    } else if (posPct >= 80) {
      statusText = '逼近上緣壓力';
      statusClass = 'near-high';
    } else if (posPct < 0) {
      statusText = `跌破下緣 ${distLowerPct.toFixed(1)}%`;
      statusClass = 'below';
    } else if (posPct <= 25) {
      statusText = '回測下緣支撐';
      statusClass = 'near-low';
    }

    return {
      upper: Number(upper.toFixed(2)),
      lower: Number(lower.toFixed(2)),
      rangePct,
      startTime: winBars[0][0],
      endTime: bars[bars.length - 1][0],
      lastClose,
      posPct,
      distUpperPct,
      distLowerPct,
      statusText,
      statusClass,
    };
  }, [bars, boxWindow]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !seriesData) return undefined;

    const isDark = theme === 'dark';
    const upColor =
      colorScheme === 'tw'
        ? isDark
          ? '#e8525e'
          : '#cf3442'
        : isDark
        ? '#1db979'
        : '#118b58';
    const downColor =
      colorScheme === 'tw'
        ? isDark
          ? '#1db979'
          : '#118b58'
        : isDark
        ? '#e8525e'
        : '#cf3442';

    const chart = createChart(el, {
      width: el.clientWidth,
      height: el.clientHeight,
      layout: {
        background: { color: isDark ? '#17202c' : '#f8fafc' },
        textColor: isDark ? '#9fb0c3' : '#4a5a6e',
        fontFamily: "'JetBrains Mono', monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: isDark ? 'rgba(255,255,255,0.045)' : 'rgba(15,23,42,0.06)' },
        horzLines: { color: isDark ? 'rgba(255,255,255,0.045)' : 'rgba(15,23,42,0.06)' },
      },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: {
        borderColor: isDark ? '#232f3e' : '#dde4ee',
        scaleMargins: { top: 0.08, bottom: 0.24 },
      },
      timeScale: {
        borderColor: isDark ? '#232f3e' : '#dde4ee',
        timeVisible: false,
      },
    });
    chartRef.current = chart;

    const candleSeries = chart.addCandlestickSeries({
      upColor,
      downColor,
      borderUpColor: upColor,
      borderDownColor: downColor,
      wickUpColor: upColor,
      wickDownColor: downColor,
    });
    candleSeries.setData(seriesData.candles);

    const volSeries = chart.addHistogramSeries({
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });
    volSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.8, bottom: 0 },
    });
    volSeries.setData(
      bars.map((b) => ({
        time: b[0],
        value: b[5],
        color: b[4] >= b[1] ? `${upColor}55` : `${downColor}55`,
      }))
    );

    const ma5Series = chart.addLineSeries({ color: '#f59e0b', lineWidth: 1.5, priceLineVisible: false });
    const ma10Series = chart.addLineSeries({ color: '#06b6d4', lineWidth: 1.5, priceLineVisible: false });
    const ma20Series = chart.addLineSeries({ color: '#3b82f6', lineWidth: 2, priceLineVisible: false });
    const ma60Series = chart.addLineSeries({ color: '#f97316', lineWidth: 2, priceLineVisible: false });

    ma5Series.setData(seriesData.ma5);
    ma10Series.setData(seriesData.ma10);
    ma20Series.setData(seriesData.ma20);
    ma60Series.setData(seriesData.ma60);

    // Consolidation Zone Upper & Lower Bounds
    if (showBox && boxZone) {
      const upperColor = isDark ? '#fb7185' : '#e11d48';
      const lowerColor = isDark ? '#2dd4bf' : '#0d9488';

      if (boxZone.startTime && boxZone.endTime && boxZone.startTime !== boxZone.endTime) {
        const upperRail = chart.addLineSeries({
          color: upperColor,
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        });
        upperRail.setData([
          { time: boxZone.startTime, value: boxZone.upper },
          { time: boxZone.endTime, value: boxZone.upper },
        ]);

        const lowerRail = chart.addLineSeries({
          color: lowerColor,
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        });
        lowerRail.setData([
          { time: boxZone.startTime, value: boxZone.lower },
          { time: boxZone.endTime, value: boxZone.lower },
        ]);
      }

      candleSeries.createPriceLine({
        price: boxZone.upper,
        color: upperColor,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: '上緣',
      });

      candleSeries.createPriceLine({
        price: boxZone.lower,
        color: lowerColor,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: '下緣',
      });
    }

    const total = seriesData.candles.length;
    const minBarsNeeded = showBox && boxWindow === 60 ? 68 : 62;
    if (rangeMode === '3m' && total > minBarsNeeded) {
      chart.timeScale().setVisibleLogicalRange({ from: total - minBarsNeeded, to: total + 2 });
    } else {
      chart.timeScale().fitContent();
    }

    const lastCandle = seriesData.candles[total - 1];
    const lastMa = seriesData.maMap.get(lastCandle.time) || {};
    setHoverInfo({ ...lastCandle, ...lastMa });

    chart.subscribeCrosshairMove((param) => {
      if (!param || !param.time) {
        setHoverInfo({ ...lastCandle, ...lastMa });
        return;
      }
      const barData = param.seriesData.get(candleSeries);
      if (barData) {
        const mas = seriesData.maMap.get(param.time) || {};
        setHoverInfo({
          time: param.time,
          open: barData.open,
          high: barData.high,
          low: barData.low,
          close: barData.close,
          ...mas,
        });
      }
    });

    const observer = new ResizeObserver(() => {
      if (el && chartRef.current) {
        chartRef.current.applyOptions({
          width: el.clientWidth,
          height: el.clientHeight,
        });
      }
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      chart.remove();
      chartRef.current = null;
    };
  }, [bars, seriesData, theme, colorScheme, rangeMode, showBox, boxWindow, boxZone]);

  if (!bars || bars.length === 0) {
    return (
      <div className="chart-wrapper">
        <div className="empty-state" style={{ padding: '48px 16px' }}>
          正在載入 K 線與均線資料...
        </div>
      </div>
    );
  }

  return (
    <div className="chart-wrapper">
      <div className="chart-toolbar">
        <div className="ma-legend mono">
          {hoverInfo && (
            <span className="text-muted">
              {hoverInfo.time} 收 <strong>{hoverInfo.close}</strong>
            </span>
          )}
          <span className="ma-dot-item">
            <span className="ma-dot" style={{ background: '#f59e0b' }} />
            <span>MA5 {hoverInfo?.ma5 ?? '--'}</span>
          </span>
          <span className="ma-dot-item">
            <span className="ma-dot" style={{ background: '#06b6d4' }} />
            <span>MA10 {hoverInfo?.ma10 ?? '--'}</span>
          </span>
          <span className="ma-dot-item">
            <span className="ma-dot" style={{ background: '#3b82f6' }} />
            <span>MA20 {hoverInfo?.ma20 ?? '--'}</span>
          </span>
          <span className="ma-dot-item">
            <span className="ma-dot" style={{ background: '#f97316' }} />
            <span>MA60 {hoverInfo?.ma60 ?? '--'}</span>
          </span>
        </div>

        <div className="chart-controls-right">
          <button
            id="btn-chart-toggle-box"
            type="button"
            className={`mini-toggle-btn ${showBox ? 'active' : ''}`}
            onClick={() => setShowBox((v) => !v)}
            title="切換顯示盤整區間上下緣線"
          >
            盤整上下緣
          </button>

          {showBox && (
            <div className="segmented-mini" aria-label="盤整區間計算週期">
              <button
                id="btn-box-20d"
                type="button"
                className={boxWindow === 20 ? 'active' : ''}
                onClick={() => setBoxWindow(20)}
              >
                20日箱
              </button>
              <button
                id="btn-box-60d"
                type="button"
                className={boxWindow === 60 ? 'active' : ''}
                onClick={() => setBoxWindow(60)}
              >
                60日箱
              </button>
            </div>
          )}

          <div className="segmented-mini" aria-label="圖表檢視區間">
            <button
              id="btn-chart-3m"
              type="button"
              className={rangeMode === '3m' ? 'active' : ''}
              onClick={() => setRangeMode('3m')}
            >
              近3月
            </button>
            <button
              id="btn-chart-6m"
              type="button"
              className={rangeMode === '6m' ? 'active' : ''}
              onClick={() => setRangeMode('6m')}
            >
              近半年
            </button>
          </div>
        </div>
      </div>

      {showBox && boxZone && (
        <div className="box-zone-bar mono" id="chart-box-zone-bar">
          <span className="box-bound-item">
            <span className="ma-dot" style={{ background: theme === 'dark' ? '#2dd4bf' : '#0d9488' }} />
            <span>盤整下緣 <strong>{boxZone.lower}</strong></span>
          </span>
          <span className="box-bound-item">
            <span className="ma-dot" style={{ background: theme === 'dark' ? '#fb7185' : '#e11d48' }} />
            <span>盤整上緣 <strong>{boxZone.upper}</strong></span>
          </span>
          <span className="text-muted">區間振幅 {boxZone.rangePct}%</span>
          <span className={`box-status-pill ${boxZone.statusClass}`}>{boxZone.statusText}</span>
          <span className="text-muted">
            距下緣 {boxZone.distLowerPct >= 0 ? '+' : ''}{boxZone.distLowerPct}%
          </span>
        </div>
      )}

      <div ref={containerRef} className="chart-container" id="candlestick-chart-canvas" />
    </div>
  );
}
