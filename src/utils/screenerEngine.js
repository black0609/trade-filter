export const DEFAULT_FILTERS = {
  strategies: ['ma_squeeze', 'pullback_turn', 'box_breakout', 'rs_leader'],
  strategyLogic: 'OR',
  squeezeMax: 3.8,
  volMin: 1.2,
  maxBias20: 8.5,
  fundMode: 'standard',
  reqRevGrowth: false,
  reqPositiveEps: false,
  reqHighRoe: false,
  requireGroupUptrend: false,
  selectedGroup: null,
  selectedGroupType: 'theme',
  searchQuery: '',
  sortBy: 'launchpad_score',
  sortDir: 'desc',
  onlyWatchlist: false,
};

export const STRATEGY_META = {
  ma_squeeze: {
    id: 'ma_squeeze',
    label: '均線交疊糾結向上',
    shortLabel: '均線糾結',
    desc: '近5日 MA5/10/20 高度收斂後帶量站上三線且均線翻揚，抓第一根發散起漲點。',
  },
  pullback_turn: {
    id: 'pullback_turn',
    label: '多頭縮量回測轉強',
    shortLabel: '縮量回測',
    desc: 'MA20 > MA60 多頭架構下縮量回測 MA10/20 支撐不破，今日收紅轉強。',
  },
  box_breakout: {
    id: 'box_breakout',
    label: '箱型盤整帶量突破',
    shortLabel: '箱型突破',
    desc: '季線上方橫盤壓縮 <=18.5% 後帶量站穩箱頂，擺脫整理區間。',
  },
  rs_leader: {
    id: 'rs_leader',
    label: 'RS 強於大盤領先',
    shortLabel: 'RS 強勢',
    desc: '20/60 日相對大盤超額報酬位居前 25% (RS >= 75) 且未過度追高。',
  },
};

export const FUND_MODES = [
  { id: 'standard', label: '標準健康 (≥60分)', desc: '綜合營收、獲利與財務體質達標' },
  { id: 'high_growth', label: '高成長動能', desc: '營收 YoY ≥ 15% 且獲利未轉虧' },
  { id: 'quality', label: '穩健績優 (≥72分)', desc: '高體質分數且 ROE ≥ 12%' },
  { id: 'safe_only', label: '寬鬆排雷 (≥42分)', desc: '剔除大幅衰退與體質弱勢股' },
  { id: 'all', label: '不限基本面', desc: '顯示所有技術與題材符合標的' },
];

export function evaluateStrategies(stock, filters = DEFAULT_FILTERS) {
  const squeezeMax = filters.squeezeMax ?? DEFAULT_FILTERS.squeezeMax;
  const volMin = filters.volMin ?? DEFAULT_FILTERS.volMin;
  const maxBias20 = filters.maxBias20 ?? DEFAULT_FILTERS.maxBias20;

  const close = stock.close ?? 0;
  const ma5 = stock.ma5 ?? 0;
  const ma10 = stock.ma10 ?? 0;
  const ma20 = stock.ma20 ?? 0;
  const ma60 = stock.ma60 ?? 0;
  const bias20 = stock.bias20 ?? 99;
  const minSpread = stock.min_ma_spread_5d ?? 99;
  const volRatio = stock.vol_ratio ?? 0;
  const maxVol2d = stock.max_vol_ratio_2d ?? volRatio;
  const bestVol = Math.max(volRatio, maxVol2d);

  // 1. MA Squeeze & Launch Upward
  const squeezeChecks = [
    {
      label: `5日均線糾結度 ≤ ${squeezeMax}%`,
      ok: minSpread <= squeezeMax,
      value: `${minSpread.toFixed(2)}%`,
    },
    {
      label: '收盤站上 MA5 / MA10 / MA20',
      ok: close >= ma5 * 0.995 && close >= ma10 * 0.995 && close >= ma20 * 0.995,
      value: close >= ma20 ? '三線之上' : '未站穩',
    },
    {
      label: '短中期均線斜率翻揚',
      ok: (stock.ma5_slope ?? -9) >= -0.15 && (stock.ma20_slope ?? -9) >= -0.05,
      value: `MA5 ${stock.ma5_slope >= 0 ? '+' : ''}${(stock.ma5_slope ?? 0).toFixed(2)}%`,
    },
    {
      label: `近2日量比 ≥ ${volMin}x`,
      ok: bestVol >= volMin,
      value: `${bestVol.toFixed(2)}x`,
    },
    {
      label: `20MA 乖離安全 (-0.5% ~ ${maxBias20}%)`,
      ok: bias20 >= -0.5 && bias20 <= maxBias20,
      value: `${bias20 >= 0 ? '+' : ''}${bias20.toFixed(2)}%`,
    },
  ];
  const passSqueeze = squeezeChecks.every((c) => c.ok);

  // 2. Pullback & Turn
  const pullbackChecks = [
    {
      label: '中期趨勢向上 (MA20 > MA60 且季線穩揚)',
      ok: ma20 > ma60 && (stock.ma60_slope ?? -9) >= -0.15,
      value: ma20 > ma60 ? '多頭排列' : '未成多頭',
    },
    {
      label: '5日內低點回測 MA10 / MA20 支撐',
      ok: Boolean(stock.touched_support_5d),
      value: stock.touched_support_5d ? '有回測支撐' : '未觸及',
    },
    {
      label: '回檔過程量縮 (< 0.95x 月均量)',
      ok: Boolean(stock.had_vol_contraction_5d),
      value: stock.had_vol_contraction_5d ? '量縮惜售' : '無量縮',
    },
    {
      label: '最新日收紅 / 轉強站回短均',
      ok: Boolean(stock.bullish_turn_today),
      value: stock.bullish_turn_today ? '轉強確認' : '尚未轉強',
    },
    {
      label: `20MA 乖離安全 (-1.5% ~ ${maxBias20}%)`,
      ok: bias20 >= -1.5 && bias20 <= maxBias20,
      value: `${bias20 >= 0 ? '+' : ''}${bias20.toFixed(2)}%`,
    },
  ];
  const passPullback = pullbackChecks.every((c) => c.ok);

  // 3. Box Breakout
  const boxVolMin = Math.max(1.25, volMin);
  const boxChecks = [
    {
      label: '前20日箱型區間收斂 (≤ 18.5%)',
      ok: (stock.box_range_prev20 ?? 99) <= 18.5,
      value: `${(stock.box_range_prev20 ?? 0).toFixed(1)}%`,
    },
    {
      label: '股價位於季線 (MA60) 之上',
      ok: close > ma60,
      value: close > ma60 ? '季線上' : '季線下',
    },
    {
      label: '近3日站上或突破箱頂壓力',
      ok: Boolean(stock.cleared_box_top),
      value: `箱頂 ${stock.box_high_prev20 ?? '-'}`,
    },
    {
      label: `突破量能 ≥ ${boxVolMin.toFixed(2)}x`,
      ok: bestVol >= boxVolMin,
      value: `${bestVol.toFixed(2)}x`,
    },
    {
      label: `20MA 乖離未過熱 (0% ~ ${(maxBias20 + 2).toFixed(1)}%)`,
      ok: bias20 >= 0 && bias20 <= maxBias20 + 2.0,
      value: `${bias20 >= 0 ? '+' : ''}${bias20.toFixed(2)}%`,
    },
  ];
  const passBox = boxChecks.every((c) => c.ok);

  // 4. RS Leader
  const rsChecks = [
    {
      label: 'RS 相對大盤強弱 ≥ 75',
      ok: (stock.rs_rating ?? 0) >= 75,
      value: `RS ${stock.rs_rating ?? 0}`,
    },
    {
      label: '中長多頭架構 (收盤 > MA20 > MA60)',
      ok: close > ma20 && ma20 > ma60,
      value: close > ma20 && ma20 > ma60 ? '多頭排列' : '非多頭排列',
    },
    {
      label: `20MA 防追高安全區 (0% ~ ${maxBias20}%)`,
      ok: bias20 >= 0 && bias20 <= maxBias20,
      value: `${bias20 >= 0 ? '+' : ''}${bias20.toFixed(2)}%`,
    },
  ];
  const passRs = rsChecks.every((c) => c.ok);

  const details = {
    ma_squeeze: { passed: passSqueeze, checks: squeezeChecks },
    pullback_turn: { passed: passPullback, checks: pullbackChecks },
    box_breakout: { passed: passBox, checks: boxChecks },
    rs_leader: { passed: passRs, checks: rsChecks },
  };

  const matched = Object.keys(details).filter((id) => details[id].passed);

  // Continuous Technical Launchpad Score (0-100)
  let trendPts = 0;
  if (close > ma20) trendPts += 10;
  if (ma20 > ma60) trendPts += 8;
  if ((stock.ma20_slope ?? 0) > 0) trendPts += 7;

  let stratPts = Math.min(28, matched.length * 14);
  if (bias20 >= 0 && bias20 <= 5.5) {
    stratPts += 7;
  } else if (bias20 > 5.5 && bias20 <= maxBias20) {
    stratPts += 4;
  }

  const rsPts = ((stock.rs_rating ?? 50) / 100) * 25;
  const volPts = Math.min(15, Math.max(0, (bestVol - 0.75) * 12));
  const techScore = Math.round(Math.min(100, Math.max(0, trendPts + stratPts + rsPts + volPts)));

  return { matched, details, techScore };
}

export function passesFundamentals(stock, filters = DEFAULT_FILTERS) {
  const mode = filters.fundMode ?? 'standard';
  const fScore = stock.fund_score ?? 0;
  const revYoy = stock.rev_yoy;
  const eps = stock.eps;
  const roe = stock.roe;

  let modeOk = true;
  if (mode === 'standard') {
    modeOk = fScore >= 60;
  } else if (mode === 'high_growth') {
    modeOk = (revYoy ?? -999) >= 15 && (eps === null || eps === undefined || eps > 0);
  } else if (mode === 'quality') {
    modeOk = fScore >= 72 && (roe ?? 0) >= 12;
  } else if (mode === 'safe_only') {
    modeOk = fScore >= 42 && (revYoy === null || revYoy === undefined || revYoy > -20);
  }

  if (!modeOk) return false;
  if (filters.reqRevGrowth && (revYoy === null || revYoy === undefined || revYoy <= 0)) return false;
  if (filters.reqPositiveEps && (eps === null || eps === undefined || eps <= 0)) return false;
  if (filters.reqHighRoe && (roe === null || roe === undefined || roe < 10)) return false;

  return true;
}

export function runScreener(stocks, filters = DEFAULT_FILTERS, watchlistSet = new Set()) {
  const activeStrategies = filters.strategies || [];
  const logic = filters.strategyLogic || 'OR';
  const query = (filters.searchQuery || '').trim().toLowerCase();

  const strategyCounts = {
    ma_squeeze: 0,
    pullback_turn: 0,
    box_breakout: 0,
    rs_leader: 0,
  };

  const results = [];

  for (const stock of stocks) {
    if (filters.onlyWatchlist && !watchlistSet.has(stock.code)) {
      continue;
    }

    if (query) {
      const hay = `${stock.code} ${stock.name} ${stock.sector} ${(stock.themes || []).join(' ')}`.toLowerCase();
      if (!hay.includes(query)) continue;
    }

    if (filters.selectedGroup) {
      if (filters.selectedGroupType === 'sector') {
        if (stock.sector !== filters.selectedGroup) continue;
      } else {
        if (!(stock.themes || []).includes(filters.selectedGroup)) continue;
      }
    }

    if (filters.requireGroupUptrend && !stock.has_uptrend_group) {
      continue;
    }

    if (!passesFundamentals(stock, filters)) {
      continue;
    }

    const evalRes = evaluateStrategies(stock, filters);
    for (const sId of evalRes.matched) {
      strategyCounts[sId] += 1;
    }

    let strategyPass = true;
    if (activeStrategies.length > 0) {
      if (logic === 'AND') {
        strategyPass = activeStrategies.every((id) => evalRes.matched.includes(id));
      } else {
        strategyPass = activeStrategies.some((id) => evalRes.matched.includes(id));
      }
    }

    if (!strategyPass) {
      continue;
    }

    const launchpadScore = Math.round(
      0.45 * evalRes.techScore +
        0.30 * (stock.fund_score ?? 50) +
        0.25 * (stock.best_theme_score ?? 50)
    );

    results.push({
      ...stock,
      matched_strategies: evalRes.matched,
      strategy_details: evalRes.details,
      tech_score: evalRes.techScore,
      launchpad_score: launchpadScore,
    });
  }

  const sortBy = filters.sortBy || 'launchpad_score';
  const dir = filters.sortDir === 'asc' ? 1 : -1;

  results.sort((a, b) => {
    const va = a[sortBy] ?? -999999;
    const vb = b[sortBy] ?? -999999;
    if (va === vb) {
      return (b.launchpad_score - a.launchpad_score) || a.code.localeCompare(b.code);
    }
    return (va - vb) * dir;
  });

  return {
    results,
    strategyCounts,
    totalCount: stocks.length,
  };
}
