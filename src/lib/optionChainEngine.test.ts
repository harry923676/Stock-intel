import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  bsGreeks,
  bsOptionPrice,
  buildFoSymbolCatalog,
  buildOptionChainSnapshot,
  classifyOiBuildup,
  computeDte,
  computeMaxPain,
  formatExpiryDdMmmYyyy,
  parseNseFoUdiffCsv,
  solveImpliedVolatility,
} from './optionChainEngine.ts';

const SAMPLE_FO_CSV = [
  'TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,XpryDt,FininstrmActlXpryDt,StrkPric,OptnTp,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,LastPric,PrvsClsgPric,UndrlygPric,SttlmPric,OpnIntrst,ChngInOpnIntrst,TtlTradgVol,TtlTrfVal,TtlNbOfTxsExctd,SsnId,NewBrdLotQty',
  '2026-12-24,2026-12-24,FO,NSE,STF,1001,,HAL,,2026-12-29,2026-12-29,0.00,,HAL26DECFUT,5680,5710,5660,5692,5692,5650,5677.60,5692,500000,12000,1500,850000000,400,F1,150',
  '2026-12-24,2026-12-24,FO,NSE,STO,1002,,HAL,,2026-12-29,2026-12-29,5500.00,CE,HAL26DEC5500CE,210,235,198,218,218,195,5677.60,218,120000,18000,600,120000000,250,F1,150',
  '2026-12-24,2026-12-24,FO,NSE,STO,1003,,HAL,,2026-12-29,2026-12-29,5500.00,PE,HAL26DEC5500PE,35,40,22,26,26,38,5677.60,26,260000,45000,900,90000000,320,F1,150',
  '2026-12-24,2026-12-24,FO,NSE,STO,1004,,HAL,,2026-12-29,2026-12-29,5600.00,CE,HAL26DEC5600CE,135,152,122,140,140,120,5677.60,140,140000,24000,850,180000000,380,F1,150',
  '2026-12-24,2026-12-24,FO,NSE,STO,1005,,HAL,,2026-12-29,2026-12-29,5600.00,PE,HAL26DEC5600PE,65,72,48,54,54,68,5677.60,54,280000,52000,1100,110000000,410,F1,150',
  '2026-12-24,2026-12-24,FO,NSE,STO,1006,,HAL,,2026-12-29,2026-12-29,5700.00,CE,HAL26DEC5700CE,78,90,64,74,74,60,5677.60,74,180000,32000,1400,210000000,620,F1,150',
  '2026-12-24,2026-12-24,FO,NSE,STO,1007,,HAL,,2026-12-29,2026-12-29,5700.00,PE,HAL26DEC5700PE,100,115,82,88,88,104,5677.60,88,195000,19000,980,150000000,410,F1,150',
  '2026-12-24,2026-12-24,FO,NSE,STO,1008,,HAL,,2026-12-29,2026-12-29,5800.00,CE,HAL26DEC5800CE,34,42,26,35,35,28,5677.60,35,210000,-22000,1650,160000000,720,F1,150',
  '2026-12-24,2026-12-24,FO,NSE,STO,1009,,HAL,,2026-12-29,2026-12-29,5800.00,PE,HAL26DEC5800PE,150,165,135,148,148,162,5677.60,148,90000,-5000,250,40000000,90,F1,150',
  '2026-12-24,2026-12-24,FO,NSE,STO,1010,,HAL,,2026-12-29,2026-12-29,6000.00,CE,HAL26DEC6000CE,8,10,5,6.5,6.5,9,5677.60,6.5,350000,60000,2100,90000000,850,F1,150',
  '2026-12-24,2026-12-24,FO,NSE,STO,1011,,HAL,,2026-12-29,2026-12-29,6000.00,PE,HAL26DEC6000PE,340,360,320,330,330,348,5677.60,330,40000,0,50,15000000,20,F1,150',
  '2026-12-24,2026-12-24,FO,NSE,IDO,2001,,NIFTY,,2026-12-29,2026-12-29,24000.00,CE,NIFTY26DEC24000CE,140,160,120,145,145,130,24010.00,145,5000000,100000,45000,5000000000,20000,F1,75',
].join('\n');

describe('optionChainEngine', () => {
  it('parses UDiFF F&O CSV rows and sorts indices ahead of equities in catalog', () => {
    const rows = parseNseFoUdiffCsv(SAMPLE_FO_CSV);
    assert.equal(rows.length, 12);
    const catalog = buildFoSymbolCatalog(rows);
    assert.equal(catalog.length, 2);
    assert.equal(catalog[0].symbol, 'NIFTY');
    assert.equal(catalog[0].instrumentType, 'INDEX');
    assert.equal(catalog[1].symbol, 'HAL');
    assert.equal(catalog[1].instrumentType, 'EQUITY');
    assert.equal(catalog[1].lotSize, 150);
  });

  it('round-trips Black-Scholes price and implied volatility solver accurately', () => {
    const S = 5678;
    const K = 5700;
    const T = 14 / 365;
    const r = 0.07;
    const sigma = 0.28;
    const callPrice = bsOptionPrice('CE', S, K, T, r, sigma);
    const solvedCallIv = solveImpliedVolatility('CE', callPrice, S, K, T, r);
    assert.ok(solvedCallIv !== null);
    assert.ok(Math.abs(solvedCallIv - sigma) < 0.003, `Expected ~${sigma}, got ${solvedCallIv}`);

    const putPrice = bsOptionPrice('PE', S, K, T, r, sigma);
    const solvedPutIv = solveImpliedVolatility('PE', putPrice, S, K, T, r);
    assert.ok(solvedPutIv !== null);
    assert.ok(Math.abs(solvedPutIv - sigma) < 0.003, `Expected ~${sigma}, got ${solvedPutIv}`);

    // Put-Call parity check
    const parityDiff = Math.abs(callPrice - putPrice - (S - K * Math.exp(-r * T)));
    assert.ok(parityDiff < 0.01);
  });

  it('computes sensible Black-Scholes Greeks signs and bounds', () => {
    const ce = bsGreeks('CE', 5678, 5700, 10 / 365, 0.07, 0.25);
    assert.ok(ce.delta > 0.3 && ce.delta < 0.7);
    assert.ok(ce.gamma > 0);
    assert.ok(ce.theta < 0);
    assert.ok(ce.vega > 0);

    const pe = bsGreeks('PE', 5678, 5700, 10 / 365, 0.07, 0.25);
    assert.ok(pe.delta < -0.3 && pe.delta > -0.7);
    assert.ok(pe.gamma > 0);
    assert.ok(pe.vega > 0);
  });

  it('classifies all four OI buildup regimes correctly', () => {
    assert.equal(classifyOiBuildup(10, 5000), 'Long buildup');
    assert.equal(classifyOiBuildup(-10, 5000), 'Short buildup');
    assert.equal(classifyOiBuildup(10, -5000), 'Short covering');
    assert.equal(classifyOiBuildup(-10, -5000), 'Long unwinding');
    assert.equal(classifyOiBuildup(10, 0), 'Neutral');
  });

  it('computes Max Pain at the strike minimizing option writer payout', () => {
    const mp = computeMaxPain([
      { strike: 100, callOi: 500, putOi: 100 },
      { strike: 110, callOi: 200, putOi: 200 },
      { strike: 120, callOi: 100, putOi: 500 },
    ]);
    assert.equal(mp, 110);
  });

  it('formats SmartAPI expiry strings and computes DTE accurately', () => {
    assert.equal(formatExpiryDdMmmYyyy('2026-12-29'), '29DEC2026');
    assert.equal(computeDte('2026-12-29', '2026-12-24'), 5);
    assert.equal(computeDte('2026-12-24', '2026-12-24'), 0);
  });

  it('builds a full Option Chain snapshot and ranks Calls across all three profiles', () => {
    const rows = parseNseFoUdiffCsv(SAMPLE_FO_CSV);
    const snap = buildOptionChainSnapshot({ allRows: rows, symbol: 'HAL' });
    assert.ok(snap !== null);
    assert.equal(snap.symbol, 'HAL');
    assert.equal(snap.source, 'eod');
    assert.equal(snap.dte, 5);
    assert.equal(snap.rows.length, 5);
    assert.equal(snap.summary.atmStrike, 5700);
    assert.equal(snap.summary.callWallStrike, 6000);
    assert.equal(snap.summary.putWallStrike, 5600);
    assert.ok(snap.summary.futuresPrice === 5692);
    assert.ok(snap.summary.futuresBasis !== null && snap.summary.futuresBasis > 0);
    assert.ok(snap.summary.straddlePrice !== null && snap.summary.straddlePrice > 100);
    assert.ok(snap.summary.expectedMovePct !== null && snap.summary.expectedMovePct > 1);
    assert.ok(snap.summary.pcrOi !== null && snap.summary.pcrOi > 0);

    // Ranked Calls exist for every risk profile with transparent 6-factor breakdown
    const rankedCalls = snap.rankedCalls;
    for (const profile of ['conservative', 'balanced', 'aggressive'] as const) {
      const picks = rankedCalls[profile];
      assert.ok(picks.length > 0, `Expected ranked calls for ${profile}`);
      assert.equal(picks[0].rank, 1);
      assert.equal(picks[0].factors.length, 6);
      assert.ok(picks[0].score >= 0 && picks[0].score <= 100);
      assert.ok(picks[0].reasons.length > 0);
      assert.ok(picks[0].risks.length > 0);
    }

    // Long buildup / short covering strikes should outrank the 6000 CE short-buildup wall
    const topBalanced = snap.rankedCalls.balanced[0];
    assert.notEqual(topBalanced.strike, 6000);
  });

  it('merges live SmartAPI overlay Greeks and marks source as live', () => {
    const rows = parseNseFoUdiffCsv(SAMPLE_FO_CSV);
    const snap = buildOptionChainSnapshot({
      allRows: rows,
      symbol: 'HAL',
      liveSpotPrice: 5710,
      liveOverlay: [
        {
          strike: 5700,
          optionType: 'CE',
          ltp: 86.5,
          oi: 192000,
          oiChange: 44000,
          volume: 2100,
          ivPct: 24.5,
          delta: 0.54,
          gamma: 0.0021,
          theta: -8.4,
          vega: 2.6,
          bidPrice: 86.2,
          askPrice: 86.8,
        },
      ],
    });
    assert.ok(snap !== null);
    assert.equal(snap.source, 'live');
    assert.equal(snap.spotPrice, 5710);
    const atm = snap.rows.find((r) => r.strike === 5700);
    assert.ok(atm?.call);
    assert.equal(atm.call.greeksSource, 'live');
    assert.equal(atm.call.ltp, 86.5);
    assert.equal(atm.call.delta, 0.54);
    assert.equal(atm.call.ivPct, 24.5);
    assert.ok(atm.call.spreadPct !== undefined && atm.call.spreadPct < 1);
  });

  it('uses futures forward price when futures trade at a discount and handles negative OI changes honestly', () => {
    const discountCsv = [
      'TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,XpryDt,FininstrmActlXpryDt,StrkPric,OptnTp,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,LastPric,PrvsClsgPric,UndrlygPric,SttlmPric,OpnIntrst,ChngInOpnIntrst,TtlTradgVol,TtlTrfVal,TtlNbOfTxsExctd,SsnId,NewBrdLotQty',
      '2026-12-24,2026-12-24,FO,NSE,STF,1,,HAL,,2026-12-29,2026-12-29,0.00,,HALFUT,5660,5670,5650,5657.50,5657.50,5670,5677.60,5657.50,100000,-10000,500,1000000,100,F1,150',
      '2026-12-24,2026-12-24,FO,NSE,STO,2,,HAL,,2026-12-29,2026-12-29,5600.00,CE,HAL5600CE,75,80,68,70.30,70.30,90,5677.60,70.30,200000,-40000,800,1000000,100,F1,150',
      '2026-12-24,2026-12-24,FO,NSE,STO,3,,HAL,,2026-12-29,2026-12-29,5600.00,PE,HAL5600PE,6,8,5,6.65,6.65,10,5677.60,6.65,120000,-15000,400,500000,80,F1,150',
    ].join('\n');
    const rows = parseNseFoUdiffCsv(discountCsv);
    const snap = buildOptionChainSnapshot({ allRows: rows, symbol: 'HAL' });
    assert.ok(snap !== null);
    const ce5600 = snap.rows[0]?.call;
    assert.ok(ce5600?.ivPct !== null && ce5600?.ivPct !== undefined && ce5600.ivPct > 1);
    assert.ok(ce5600?.delta !== null && ce5600?.delta !== undefined && ce5600.delta > 0.5);
    assert.equal(snap.summary.netOiBias, 'Bearish');
  });

  it('uses NSE SttlmPric mark-to-market when option volume is 0 instead of stale ClsPric', () => {
    const staleZeroVolCsv = [
      'TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,XpryDt,FininstrmActlXpryDt,StrkPric,OptnTp,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,LastPric,PrvsClsgPric,UndrlygPric,SttlmPric,OpnIntrst,ChngInOpnIntrst,TtlTradgVol,TtlTrfVal,TtlNbOfTxsExctd,SsnId,NewBrdLotQty',
      // Volume = 0, stale ClsPric = 1157.40 vs accurate SttlmPric = 372.80
      '2026-12-24,2026-12-24,FO,NSE,STO,1,,HAL,,2026-12-29,2026-12-29,6050.00,PE,HAL6050PE,0,0,0,1157.40,1157.40,1157.40,5677.60,372.80,1500,0,0,0,0,F1,150',
      // Active Volume = 1200 -> should use ClsPric = 112.50
      '2026-12-24,2026-12-24,FO,NSE,STO,2,,HAL,,2026-12-29,2026-12-29,5700.00,CE,HAL5700CE,108,125,102,112.50,113.00,104.00,5677.60,111.90,250000,32000,1200,10000000,450,F1,150',
    ].join('\n');

    const rows = parseNseFoUdiffCsv(staleZeroVolCsv);
    const snap = buildOptionChainSnapshot({ allRows: rows, symbol: 'HAL' });
    assert.ok(snap !== null);
    const pe6050 = snap.rows.find((r) => r.strike === 6050)?.put;
    const ce5700 = snap.rows.find((r) => r.strike === 5700)?.call;
    assert.equal(pe6050?.ltp, 372.8);
    assert.equal(pe6050?.priceSource, 'settlement');
    assert.equal(ce5700?.ltp, 112.5);
    assert.equal(ce5700?.priceSource, 'trade');
  });
});
