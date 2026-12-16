import React, { useEffect, useMemo, useRef, useState } from 'react';
import TopNavBar from './components/TopNavBar';
import ThemeMomentumBar from './components/ThemeMomentumBar';
import FilterControlDeck from './components/FilterControlDeck';
import StockTable from './components/StockTable';
import StockDetailPanel from './components/StockDetailPanel';
import {
  DEFAULT_FILTERS,
  evaluateMasterStrategies,
  evaluateStrategies,
  runScreener,
} from './utils/screenerEngine';

const STORAGE_WATCHLIST_KEY = 'launchpad3d_watchlist_v1';
const STORAGE_THEME_KEY = 'launchpad3d_theme_v1';

export default function App() {
  const [market, setMarket] = useState('TW');
  const [theme, setTheme] = useState(() => localStorage.getItem(STORAGE_THEME_KEY) || 'dark');
  const [colorScheme, setColorScheme] = useState('tw');
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [selectedCode, setSelectedCode] = useState(null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

  const [marketStore, setMarketStore] = useState({ TW: null, US: null });
  const [chartStore, setChartStore] = useState({ TW: {}, US: {} });
  const loadedRef = useRef({ TW: false, US: false, chartsTW: false, chartsUS: false });
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState(null);

  const [watchlist, setWatchlist] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_WATCHLIST_KEY) || '{}');
      return {
        TW: Array.isArray(saved.TW) ? saved.TW : [],
        US: Array.isArray(saved.US) ? saved.US : [],
      };
    } catch {
      return { TW: [], US: [] };
    }
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(STORAGE_THEME_KEY, theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.setAttribute('data-color-scheme', colorScheme);
  }, [colorScheme]);

  useEffect(() => {
    localStorage.setItem(STORAGE_WATCHLIST_KEY, JSON.stringify(watchlist));
  }, [watchlist]);

  // Load summary & chart data on market switch using ref guard to prevent duplicate fetches
  useEffect(() => {
    let cancelled = false;
    const key = market.toLowerCase();
    const chartKey = `charts${market}`;

    async function loadMarket() {
      const baseUrl = import.meta.env.BASE_URL || './';
      setErrorMsg(null);
      if (!loadedRef.current[market]) {
        loadedRef.current[market] = true;
        setLoading(true);
        try {
          const res = await fetch(`${baseUrl}data/${key}_stocks.json`);
          if (!res.ok) throw new Error(`無法載入 ${market} 市場資料 (HTTP ${res.status})`);
          const data = await res.json();
          if (!cancelled) {
            setMarketStore((prev) => ({ ...prev, [market]: data }));
          }
        } catch (err) {
          loadedRef.current[market] = false;
          if (!cancelled) setErrorMsg(err.message);
        } finally {
          if (!cancelled) setLoading(false);
        }
      }

      if (!loadedRef.current[chartKey]) {
        loadedRef.current[chartKey] = true;
        try {
          const res = await fetch(`${baseUrl}data/${key}_charts.json`);
          if (res.ok) {
            const charts = await res.json();
            if (!cancelled) {
              setChartStore((prev) => ({ ...prev, [market]: charts }));
            }
          } else {
            loadedRef.current[chartKey] = false;
          }
        } catch {
          loadedRef.current[chartKey] = false;
        }
      }
    }

    loadMarket();
    return () => {
      cancelled = true;
    };
  }, [market]);

  const currentMarketData = marketStore[market];
  const currentWatchlistSet = useMemo(
    () => new Set(watchlist[market] || []),
    [watchlist, market]
  );

  const screened = useMemo(() => {
    const stocks = currentMarketData?.stocks || [];
    return runScreener(stocks, filters, currentWatchlistSet);
  }, [currentMarketData, filters, currentWatchlistSet]);

  // Auto-select top candidate only when filtered results change and no valid selection exists
  useEffect(() => {
    if (screened.results.length === 0) {
      setSelectedCode(null);
      return;
    }
    setSelectedCode((prev) => {
      const allStocks = currentMarketData?.stocks || [];
      if (prev && allStocks.some((s) => s.code === prev)) {
        return prev;
      }
      return screened.results[0].code;
    });
  }, [screened.results, currentMarketData]);

  const selectedStock = useMemo(() => {
    if (!selectedCode) return null;
    const fromResults = screened.results.find((s) => s.code === selectedCode);
    if (fromResults) return fromResults;
    const all = currentMarketData?.stocks || [];
    const rawStock = all.find((s) => s.code === selectedCode);
    if (!rawStock) return null;

    // Enrich stock looked up outside filtered results (e.g. via peer leader chip click)
    const evalRes = evaluateStrategies(rawStock, filters);
    const masterRes = evaluateMasterStrategies(rawStock);
    const launchpadScore = Math.round(
      0.45 * evalRes.techScore +
        0.30 * (rawStock.fund_score ?? 50) +
        0.25 * (rawStock.best_theme_score ?? 50)
    );
    return {
      ...rawStock,
      matched_strategies: evalRes.matched,
      strategy_details: evalRes.details,
      tech_score: evalRes.techScore,
      matched_masters: masterRes.matched,
      master_details: masterRes.details,
      launchpad_score: launchpadScore,
    };
  }, [screened.results, selectedCode, currentMarketData, filters]);

  const handleMarketChange = (nextMarket) => {
    setMarket(nextMarket);
    setColorScheme(nextMarket === 'TW' ? 'tw' : 'us');
    setSelectedCode(null);
    setFilters((prev) => ({
      ...prev,
      selectedGroup: null,
      searchQuery: '',
      onlyWatchlist: false,
    }));
    setMobileDetailOpen(false);
  };

  const updateFilters = (patch) => {
    setFilters((prev) => ({ ...prev, ...patch }));
  };

  const handleSortChange = (field) => {
    setFilters((prev) => ({
      ...prev,
      sortBy: field,
      sortDir: prev.sortBy === field && prev.sortDir === 'desc' ? 'asc' : 'desc',
    }));
  };

  const handleToggleWatchlist = (code) => {
    setWatchlist((prev) => {
      const list = prev[market] || [];
      const next = list.includes(code)
        ? list.filter((c) => c !== code)
        : [...list, code];
      return { ...prev, [market]: next };
    });
  };

  const handleSelectStock = (code) => {
    setSelectedCode(code);
    setMobileDetailOpen(true);
  };

  const handleExportCsv = () => {
    const rows = screened.results;
    if (!rows.length) return;
    const headers = [
      'Code',
      'Name',
      'Exchange',
      'Sector',
      'Themes',
      'Close',
      'ChangePct',
      'VolRatio',
      'Bias20Pct',
      'MinMaSpread5d',
      'BoxLowPrev20',
      'BoxHighPrev20',
      'BoxRangePrev20',
      'BoxPositionPct',
      'RSRating',
      'PE',
      'TrailingPE',
      'PEPercentile',
      'PELevel',
      'PEBasis',
      'EPS',
      'EpsToPricePct',
      'PB',
      'PEG',
      'Volatility20d',
      'MaxDrawdown60d',
      'FundScore',
      'ThemeScore',
      'LaunchpadScore',
      'MatchedStrategies',
      'MatchedMasters',
    ];
    const csvLines = [
      headers.join(','),
      ...rows.map((r) =>
        [
          r.code,
          `"${(r.name || '').replace(/"/g, '""')}"`,
          r.exchange,
          `"${(r.sector || '').replace(/"/g, '""')}"`,
          `"${(r.themes || []).join(' | ')}"`,
          r.close,
          r.change_pct,
          r.vol_ratio,
          r.bias20,
          r.min_ma_spread_5d,
          r.box_low_prev20,
          r.box_high_prev20,
          r.box_range_prev20,
          r.box_position_pct,
          r.rs_rating,
          r.pe,
          r.trailing_pe,
          r.pe_percentile,
          `"${r.pe_level || ''}"`,
          `"${r.pe_basis || ''}"`,
          r.eps,
          r.eps_to_price_pct,
          r.pb,
          r.peg,
          r.volatility_20d,
          r.max_drawdown_60d,
          r.fund_score,
          r.best_theme_score,
          r.launchpad_score,
          `"${(r.matched_strategies || []).join('+')}"`,
          `"${(r.matched_masters || []).join('+')}"`,
        ].join(',')
      ),
    ];
    const blob = new Blob(['\uFEFF' + csvLines.join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `launchpad_${market.toLowerCase()}_${currentMarketData?.latest_trade_date || 'screen'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="app-shell">
      <TopNavBar
        market={market}
        onMarketChange={handleMarketChange}
        marketData={currentMarketData}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        colorScheme={colorScheme}
        onToggleColorScheme={() => setColorScheme((c) => (c === 'tw' ? 'us' : 'tw'))}
        onlyWatchlist={filters.onlyWatchlist}
        onToggleWatchlistOnly={() =>
          updateFilters({ onlyWatchlist: !filters.onlyWatchlist })
        }
        watchlistCount={currentWatchlistSet.size}
        onExportCsv={handleExportCsv}
      />

      <main className="main-container">
        {errorMsg && (
          <div className="theme-strip-card text-up" role="alert">
            載入市場資料失敗：{errorMsg}
          </div>
        )}

        <ThemeMomentumBar
          themes={currentMarketData?.themes || []}
          sectors={currentMarketData?.sectors || []}
          groupType={filters.selectedGroupType}
          onGroupTypeChange={(t) =>
            updateFilters({ selectedGroupType: t, selectedGroup: null })
          }
          selectedGroup={filters.selectedGroup}
          onSelectGroup={(name) => updateFilters({ selectedGroup: name })}
        />

        <FilterControlDeck
          filters={filters}
          onChange={updateFilters}
          onReset={() => setFilters(DEFAULT_FILTERS)}
          strategyCounts={screened.strategyCounts}
          masterCounts={screened.masterCounts}
          matchedCount={screened.results.length}
          totalCount={screened.totalCount}
        />

        {loading && !currentMarketData ? (
          <div className="table-card">
            <div className="empty-state">正在載入真實市場量化數據...</div>
          </div>
        ) : (
          <div className="workspace-split">
            <StockTable
              stocks={screened.results}
              selectedCode={selectedCode}
              onSelectStock={handleSelectStock}
              sortBy={filters.sortBy}
              sortDir={filters.sortDir}
              onSortChange={handleSortChange}
              watchlistSet={currentWatchlistSet}
              onToggleWatchlist={handleToggleWatchlist}
              market={market}
            />

            <StockDetailPanel
              stock={selectedStock}
              bars={selectedStock ? chartStore[market]?.[selectedStock.code] : null}
              market={market}
              theme={theme}
              colorScheme={colorScheme}
              themesBoard={currentMarketData?.themes || []}
              activeMasterStrategy={filters.masterStrategy}
              isWatchlisted={selectedStock ? currentWatchlistSet.has(selectedStock.code) : false}
              onToggleWatchlist={handleToggleWatchlist}
              onSelectStock={handleSelectStock}
              onCloseMobile={() => setMobileDetailOpen(false)}
              mobileOpen={mobileDetailOpen}
            />
          </div>
        )}
      </main>
    </div>
  );
}
