import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FILTERS,
  evaluateMasterStrategies,
  evaluateStrategies,
  passesFundamentals,
  runScreener,
} from '../screenerEngine';

const makeStock = (overrides = {}) => ({
  code: '2330',
  name: '台積電',
  market: 'TW',
  exchange: 'TWSE',
  sector: '半導體業',
  themes: ['CoWoS / 先進封裝'],
  close: 100,
  change_pct: 2.5,
  return_5d: 4.0,
  return_20d: 8.0,
  ma5: 98,
  ma10: 97,
  ma20: 96,
  ma60: 90,
  ma5_slope: 0.6,
  ma20_slope: 0.3,
  ma60_slope: 0.2,
  min_ma_spread_5d: 2.1,
  bias20: 4.17,
  vol_ratio: 1.6,
  max_vol_ratio_2d: 1.7,
  touched_support_5d: true,
  had_vol_contraction_5d: true,
  bullish_turn_today: true,
  box_range_prev20: 11.5,
  box_high_prev20: 99,
  box_low_prev20: 88.8,
  cleared_box_top: true,
  above_ma20: true,
  above_ma60: true,
  volatility_20d: 26,
  max_drawdown_60d: -10,
  rs_rating: 85,
  rev_yoy: 28,
  rev_mom: 5,
  eps: 12.5,
  eps_to_price_pct: 12.5,
  roe: 24,
  op_margin: 42,
  pe: 21,
  trailing_pe: 21,
  pb: 3.5,
  peg: 0.75,
  div_yield: 2.5,
  debt_ratio: 35,
  pe_percentile: 35,
  pe_level: '合理偏低',
  fund_score: 86,
  best_theme_score: 72,
  has_uptrend_group: true,
  ...overrides,
});

describe('screenerEngine', () => {
  it('matches all 4 early-breakout strategies when criteria are satisfied', () => {
    const stock = makeStock();
    const { matched, techScore } = evaluateStrategies(stock, DEFAULT_FILTERS);
    expect(matched).toEqual(['ma_squeeze', 'pullback_turn', 'box_breakout', 'rs_leader']);
    expect(techScore).toBeGreaterThanOrEqual(80);
  });

  it('filters out overextended stocks via maxBias20 anti-chase guardrail', () => {
    const overheated = makeStock({ bias20: 21.5 });
    const { matched } = evaluateStrategies(overheated, { ...DEFAULT_FILTERS, maxBias20: 8.5 });
    expect(matched).toEqual([]);
  });

  it('dynamically adjusts ma_squeeze match when squeezeMax slider changes', () => {
    const looserSqueeze = makeStock({ min_ma_spread_5d: 4.5, touched_support_5d: false, cleared_box_top: false, rs_rating: 50 });
    const strict = evaluateStrategies(looserSqueeze, { ...DEFAULT_FILTERS, squeezeMax: 3.5 });
    const relaxed = evaluateStrategies(looserSqueeze, { ...DEFAULT_FILTERS, squeezeMax: 5.0 });
    expect(strict.matched).not.toContain('ma_squeeze');
    expect(relaxed.matched).toContain('ma_squeeze');
  });

  it('supports OR vs AND strategy combinator logic in runScreener', () => {
    const onlySqueeze = makeStock({
      code: '1111',
      touched_support_5d: false,
      cleared_box_top: false,
      rs_rating: 50,
    });
    const bothSqueezeAndRs = makeStock({
      code: '2222',
      touched_support_5d: false,
      cleared_box_top: false,
      rs_rating: 90,
    });

    const orRes = runScreener([onlySqueeze, bothSqueezeAndRs], {
      ...DEFAULT_FILTERS,
      strategies: ['ma_squeeze', 'rs_leader'],
      strategyLogic: 'OR',
    });
    expect(orRes.results.map((s) => s.code)).toEqual(['2222', '1111']);

    const andRes = runScreener([onlySqueeze, bothSqueezeAndRs], {
      ...DEFAULT_FILTERS,
      strategies: ['ma_squeeze', 'rs_leader'],
      strategyLogic: 'AND',
    });
    expect(andRes.results.map((s) => s.code)).toEqual(['2222']);
  });

  it('evaluates fundamental modes, PE band, and EPS/price checkboxes accurately', () => {
    const healthy = makeStock({
      fund_score: 68,
      rev_yoy: 18,
      eps: 2.1,
      roe: 14,
      pe_percentile: 38,
      eps_to_price_pct: 5.2,
    });
    const expensiveLowYield = makeStock({
      pe_percentile: 82,
      eps_to_price_pct: 2.1,
    });

    expect(passesFundamentals(healthy, { ...DEFAULT_FILTERS, reqLowPeBand: true, reqHighEarningsYield: true })).toBe(true);
    expect(passesFundamentals(expensiveLowYield, { ...DEFAULT_FILTERS, reqLowPeBand: true })).toBe(false);
    expect(passesFundamentals(expensiveLowYield, { ...DEFAULT_FILTERS, reqHighEarningsYield: true })).toBe(false);
  });

  it('places null values last when sorting ascending by pe_percentile', () => {
    const s1 = makeStock({ code: '1111', pe_percentile: null });
    const s2 = makeStock({ code: '2222', pe_percentile: 40 });
    const s3 = makeStock({ code: '3333', pe_percentile: 15 });

    const res = runScreener([s1, s2, s3], {
      ...DEFAULT_FILTERS,
      sortBy: 'pe_percentile',
      sortDir: 'asc',
    });
    expect(res.results.map((s) => s.code)).toEqual(['3333', '2222', '1111']);
  });

  it('evaluates all 5 master investor strategies and masterWithTech toggle', () => {
    const buffettStock = makeStock({ code: 'BUF1', roe: 24, op_margin: 30, pe: 22, pe_percentile: 40 });
    const lynchStock = makeStock({ code: 'LYN1', rev_yoy: 25, pe: 20, peg: 0.8 });
    const dalioStock = makeStock({ code: 'DAL1', volatility_20d: 22, max_drawdown_60d: -8, div_yield: 3.5 });
    const grahamStock = makeStock({
      code: 'GRA1',
      rev_yoy: 6,
      themes: ['績優金融'],
      pe: 12,
      pb: 1.4,
      eps_to_price_pct: 8.3,
      div_yield: 4.5,
    });
    const arkPureStock = makeStock({
      code: 'ARK1',
      rev_yoy: 45,
      pe: 68,
      pb: 9.0,
      peg: 2.4,
      roe: 8,
      fund_score: 52,
      themes: ['AI Chips & Compute'],
      touched_support_5d: false,
      cleared_box_top: false,
      min_ma_spread_5d: 8.0,
      rs_rating: 62,
    });

    expect(evaluateMasterStrategies(buffettStock).matched).toContain('buffett');
    expect(evaluateMasterStrategies(lynchStock).matched).toContain('lynch');
    expect(evaluateMasterStrategies(dalioStock).matched).toContain('dalio');
    expect(evaluateMasterStrategies(grahamStock).matched).toContain('graham');
    expect(evaluateMasterStrategies(arkPureStock).matched).toContain('ark');
    expect(evaluateMasterStrategies(arkPureStock).matched).not.toContain('graham');

    // Pure ARK mode allows ARK1 even without technical breakout or fund_score >= 60
    const pureArkRes = runScreener([grahamStock, arkPureStock], {
      ...DEFAULT_FILTERS,
      masterStrategy: 'ark',
      masterWithTech: false,
    });
    expect(pureArkRes.results.map((s) => s.code)).toEqual(['ARK1']);

    // Resonance mode (masterWithTech: true) filters ARK1 out because it didn't match technical breakout
    const techArkRes = runScreener([grahamStock, arkPureStock], {
      ...DEFAULT_FILTERS,
      masterStrategy: 'ark',
      masterWithTech: true,
    });
    expect(techArkRes.results).toEqual([]);
  });

  it('filters by group uptrend resonance and theme selection', () => {
    const upThemeStock = makeStock({ code: '3017', themes: ['散熱模組 / 液冷'], has_uptrend_group: true });
    const weakThemeStock = makeStock({ code: '9999', themes: ['航運物流'], has_uptrend_group: false });

    const res = runScreener([upThemeStock, weakThemeStock], {
      ...DEFAULT_FILTERS,
      requireGroupUptrend: true,
      selectedGroup: '散熱模組 / 液冷',
      selectedGroupType: 'theme',
    });
    expect(res.results.map((s) => s.code)).toEqual(['3017']);
  });
});
