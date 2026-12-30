import { useMemo, useState } from 'react';
import { Calculator, CheckCircle2, HelpCircle, ShieldAlert, XCircle } from 'lucide-react';
import {
  calcCommodityFxImpact,
  calcDebtDefaultImpact,
  calcDilutionImpact,
  calcEarningsSurprise,
  calcOrderMateriality,
  calcPenaltyLegalImpact,
  evaluateBankNbfcFramework,
  evaluateUniformFundamentalRule,
  formatCr,
  formatExactPct,
} from '../../lib/bmpCore';
import type { BmpScannerSettings } from '../../types/bmp';

type CalcTab = 'ORDER' | 'EARNINGS' | 'DILUTION' | 'DEBT' | 'PENALTY' | 'COMMODITY' | 'BANK';

interface BmpFundamentalsWorkbenchProps {
  settings: BmpScannerSettings;
}

export function BmpFundamentalsWorkbench({ settings }: BmpFundamentalsWorkbenchProps) {
  const [activeCalc, setActiveCalc] = useState<CalcTab>('ORDER');

  // Order materiality state
  const [orderValueCr, setOrderValueCr] = useState('250');
  const [ttmRevenueCr, setTtmRevenueCr] = useState('1200');
  const [orderMcapCr, setOrderMcapCr] = useState('3500');
  const [execYears, setExecYears] = useState('2');
  const [orderMarginPct, setOrderMarginPct] = useState('12');
  const [orderPatCr, setOrderPatCr] = useState('110');
  const [orderBookCr, setOrderBookCr] = useState('1800');

  // Earnings surprise state
  const [actRev, setActRev] = useState('420');
  const [expRev, setExpRev] = useState('385');
  const [actPat, setActPat] = useState('68');
  const [expPat, setExpPat] = useState('54');
  const [oneOff, setOneOff] = useState('0');
  const [actMargin, setActMargin] = useState('19.2');
  const [prevMargin, setPrevMargin] = useState('17.5');

  // Dilution state
  const [existShares, setExistShares] = useState('10');
  const [newShares, setNewShares] = useState('1.5');
  const [issuePrice, setIssuePrice] = useState('180');
  const [curPrice, setCurPrice] = useState('210');
  const [dilPat, setDilPat] = useState('90');
  const [incPat, setIncPat] = useState('8');

  // Debt / Default state
  const [debtAmt, setDebtAmt] = useState('120');
  const [totDebt, setTotDebt] = useState('800');
  const [netWorth, setNetWorth] = useState('1400');
  const [cashLiq, setCashLiq] = useState('95');
  const [rateBps, setRateBps] = useState('100');

  // Penalty / Legal state
  const [penAmt, setPenAmt] = useState('35');
  const [penPat, setPenPat] = useState('200');
  const [penNw, setPenNw] = useState('1600');
  const [penMcap, setPenMcap] = useState('5000');
  const [penCash, setPenCash] = useState('180');
  const [affRev, setAffRev] = useState('120');
  const [totRev, setTotRev] = useState('1500');

  // Commodity / FX state
  const [cmdExp, setCmdExp] = useState('400');
  const [cmdMove, setCmdMove] = useState('15');
  const [cmdPass, setCmdPass] = useState('40');
  const [cmdPat, setCmdPat] = useState('140');
  const [isCost, setIsCost] = useState(true);

  // Bank / NBFC state
  const [gnpa, setGnpa] = useState('2.8');
  const [prevGnpa, setPrevGnpa] = useState('3.2');
  const [nnpa, setNnpa] = useState('0.8');
  const [nim, setNim] = useState('4.1');
  const [prevNim, setPrevNim] = useState('3.9');
  const [cet1, setCet1] = useState('14.8');
  const [depGrowth, setDepGrowth] = useState('16.5');
  const [creditCost, setCreditCost] = useState('95');
  const [pcr, setPcr] = useState('72');

  // Uniform 10-point rule evaluation toggles
  const [ruleSourceVerified, setRuleSourceVerified] = useState(true);
  const [ruleCorroborated, setRuleCorroborated] = useState(true);
  const [ruleInWindow, setRuleInWindow] = useState(true);
  const [ruleAlreadyDisclosed, setRuleAlreadyDisclosed] = useState(false);
  const [ruleOneOff, setRuleOneOff] = useState(false);
  const [ruleCashFlowOk, setRuleCashFlowOk] = useState(true);
  const [ruleBsRedFlag, setRuleBsRedFlag] = useState(false);
  const [ruleGovClean, setRuleGovClean] = useState(true);
  const [ruleBearEps, setRuleBearEps] = useState('4.2');
  const [ruleBaseEps, setRuleBaseEps] = useState('7.6');
  const [ruleBullEps, setRuleBullEps] = useState('11.4');
  const [ruleAbsorbed, setRuleAbsorbed] = useState('1.8');

  const n = (v: string) => {
    const num = Number(v);
    return Number.isFinite(num) ? num : 0;
  };

  const orderRes = useMemo(
    () =>
      calcOrderMateriality({
        orderValueCr: n(orderValueCr),
        ttmRevenueCr: n(ttmRevenueCr),
        marketCapCr: n(orderMcapCr) || null,
        executionYears: n(execYears) || 1,
        expectedMarginPct: n(orderMarginPct),
        currentPatCr: n(orderPatCr) || null,
        orderBookCr: n(orderBookCr) || null,
      }),
    [orderValueCr, ttmRevenueCr, orderMcapCr, execYears, orderMarginPct, orderPatCr, orderBookCr]
  );

  const earningsRes = useMemo(
    () =>
      calcEarningsSurprise({
        actualRevenueCr: n(actRev),
        expectedRevenueCr: n(expRev) || null,
        actualPatCr: n(actPat),
        expectedPatCr: n(expPat) || null,
        oneOffItemCr: n(oneOff),
        actualEbitdaMarginPct: n(actMargin),
        prevYearEbitdaMarginPct: n(prevMargin),
      }),
    [actRev, expRev, actPat, expPat, oneOff, actMargin, prevMargin]
  );

  const dilRes = useMemo(
    () =>
      calcDilutionImpact({
        existingSharesCr: n(existShares),
        newSharesCr: n(newShares),
        issuePrice: n(issuePrice),
        currentPrice: n(curPrice),
        currentAnnualPatCr: n(dilPat),
        expectedIncrementalPatCr: n(incPat),
      }),
    [existShares, newShares, issuePrice, curPrice, dilPat, incPat]
  );

  const debtRes = useMemo(
    () =>
      calcDebtDefaultImpact({
        amountCr: n(debtAmt),
        totalDebtCr: n(totDebt),
        netWorthCr: n(netWorth),
        cashAndLiquidCr: n(cashLiq),
        rateChangeBps: n(rateBps),
      }),
    [debtAmt, totDebt, netWorth, cashLiq, rateBps]
  );

  const penRes = useMemo(
    () =>
      calcPenaltyLegalImpact({
        penaltyCr: n(penAmt),
        annualPatCr: n(penPat),
        netWorthCr: n(penNw),
        marketCapCr: n(penMcap),
        cashCr: n(penCash),
        affectedRevenueCr: n(affRev),
        totalRevenueCr: n(totRev),
      }),
    [penAmt, penPat, penNw, penMcap, penCash, affRev, totRev]
  );

  const cmdRes = useMemo(
    () =>
      calcCommodityFxImpact({
        annualExposureCr: n(cmdExp),
        priceMovePct: n(cmdMove),
        passThroughPct: n(cmdPass),
        annualPatCr: n(cmdPat),
        isCostExposure: isCost,
      }),
    [cmdExp, cmdMove, cmdPass, cmdPat, isCost]
  );

  const bankRes = useMemo(
    () =>
      evaluateBankNbfcFramework({
        gnpaPct: n(gnpa),
        prevGnpaPct: n(prevGnpa),
        nnpaPct: n(nnpa),
        nimPct: n(nim),
        prevNimPct: n(prevNim),
        cet1Pct: n(cet1),
        depositGrowthYoYPct: n(depGrowth),
        creditCostBps: n(creditCost),
        pcrPct: n(pcr),
      }),
    [gnpa, prevGnpa, nnpa, nim, prevNim, cet1, depGrowth, creditCost, pcr]
  );

  const ruleRes = useMemo(
    () =>
      evaluateUniformFundamentalRule({
        sourceVerified: ruleSourceVerified,
        hasOfficialOrLevel2Corroboration: ruleCorroborated,
        publishedWithinWindow: ruleInWindow,
        alreadyDisclosedOrPricedIn: ruleAlreadyDisclosed,
        isOneOffOnly: ruleOneOff,
        cashFlowConsistent: ruleCashFlowOk,
        hasBalanceSheetRedFlag: ruleBsRedFlag,
        governanceClean: ruleGovClean,
        bearEpsImpactPct: ruleBearEps.trim() === '' ? null : n(ruleBearEps),
        baseEpsImpactPct: ruleBaseEps.trim() === '' ? null : n(ruleBaseEps),
        bullEpsImpactPct: ruleBullEps.trim() === '' ? null : n(ruleBullEps),
        minAbsEpsThresholdPct: settings.minFundamentalEpsImpactPct,
        marketAlreadyAbsorbedPct: ruleAbsorbed.trim() === '' ? null : n(ruleAbsorbed),
        priceMoveMatchesDirection: null,
        isFinancialSector: activeCalc === 'BANK',
      }),
    [
      ruleSourceVerified,
      ruleCorroborated,
      ruleInWindow,
      ruleAlreadyDisclosed,
      ruleOneOff,
      ruleCashFlowOk,
      ruleBsRedFlag,
      ruleGovClean,
      ruleBearEps,
      ruleBaseEps,
      ruleBullEps,
      ruleAbsorbed,
      settings.minFundamentalEpsImpactPct,
      activeCalc,
    ]
  );

  const tabs: Array<{ id: CalcTab; label: string }> = [
    { id: 'ORDER', label: 'Order Materiality' },
    { id: 'EARNINGS', label: 'Earnings Surprise' },
    { id: 'DILUTION', label: 'EPS Dilution' },
    { id: 'DEBT', label: 'Debt / Default' },
    { id: 'PENALTY', label: 'Legal / Penalty' },
    { id: 'COMMODITY', label: 'Commodity / FX' },
    { id: 'BANK', label: 'Bank / NBFC' },
  ];

  const NumField = ({
    label,
    value,
    onChange,
  }: {
    label: string;
    value: string;
    onChange: (v: string) => void;
  }) => (
    <label className="block">
      <span className="block text-[11px] font-medium text-[var(--e6-muted)] mb-1">{label}</span>
      <input
        type="number"
        step="any"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="e6-input w-full px-3 py-1.5 text-sm font-mono tabular-nums"
      />
    </label>
  );

  const MetricBox = ({ label, value, tone }: { label: string; value: string; tone?: 'pos' | 'neg' | 'neutral' }) => (
    <div className="e6-pocket p-3">
      <div className="text-[11px] text-[var(--e6-muted)]">{label}</div>
      <div
        className={`mt-1 text-base font-mono font-semibold tabular-nums ${
          tone === 'pos'
            ? 'text-[var(--si-pos)]'
            : tone === 'neg'
            ? 'text-[var(--si-neg)]'
            : 'text-[var(--e6-ink)]'
        }`}
      >
        {value}
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="e6-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Calculator className="w-4 h-4 text-[var(--si-violet)]" />
              <h3 className="text-base font-semibold text-[var(--e6-ink)]">
                Deterministic Fundamental Impact Calculators
              </h3>
            </div>
            <p className="mt-1 text-xs text-[var(--e6-muted)] max-w-3xl">
              Enter verified figures from NSE/BSE filings to compute exact materiality, annualized revenue impact, EPS sensitivity, and Bank/NBFC health indicators. Default inputs below are editable worksheet placeholders — replace with actual filing numbers before saving conclusions.
            </p>
          </div>
          <span className="px-2 py-1 rounded-[6px] text-[10px] font-mono uppercase tracking-wider e6-well text-[var(--e6-muted)]">
            Exact Formula Worksheet
          </span>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveCalc(t.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-[7px] transition-colors ${
                activeCalc === t.id ? 'e6-key text-[var(--e6-key-ink)]' : 'e6-key-quiet text-[var(--e6-muted)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {activeCalc === 'ORDER' && (
          <div className="mt-4 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <NumField label="Order Value (₹ Cr)" value={orderValueCr} onChange={setOrderValueCr} />
              <NumField label="TTM Revenue (₹ Cr)" value={ttmRevenueCr} onChange={setTtmRevenueCr} />
              <NumField label="Market Cap (₹ Cr)" value={orderMcapCr} onChange={setOrderMcapCr} />
              <NumField label="Execution Period (Yrs)" value={execYears} onChange={setExecYears} />
              <NumField label="Expected EBITDA Margin (%)" value={orderMarginPct} onChange={setOrderMarginPct} />
              <NumField label="Current Annual PAT (₹ Cr)" value={orderPatCr} onChange={setOrderPatCr} />
              <NumField label="Existing Order Book (₹ Cr)" value={orderBookCr} onChange={setOrderBookCr} />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <MetricBox label="Annualized Revenue" value={formatCr(orderRes.annualizedRevenueCr)} />
              <MetricBox label="Order % of TTM Rev" value={formatExactPct(orderRes.pctOfTtmRevenue)} tone={(orderRes.pctOfTtmRevenue ?? 0) >= 15 ? 'pos' : 'neutral'} />
              <MetricBox label="Annualized % TTM Rev" value={formatExactPct(orderRes.annualizedPctOfTtmRevenue)} />
              <MetricBox label="Order % Market Cap" value={formatExactPct(orderRes.pctOfMarketCap)} />
              <MetricBox label="Est. Annual PAT" value={formatCr(orderRes.estimatedAnnualPatCr)} />
              <MetricBox label="Est. EPS Impact" value={formatExactPct(orderRes.estimatedEpsImpactPct)} tone={(orderRes.estimatedEpsImpactPct ?? 0) >= settings.minFundamentalEpsImpactPct ? 'pos' : 'neutral'} />
            </div>
          </div>
        )}

        {activeCalc === 'EARNINGS' && (
          <div className="mt-4 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <NumField label="Actual Revenue (₹ Cr)" value={actRev} onChange={setActRev} />
              <NumField label="Expected Revenue (₹ Cr)" value={expRev} onChange={setExpRev} />
              <NumField label="Actual PAT (₹ Cr)" value={actPat} onChange={setActPat} />
              <NumField label="Expected PAT (₹ Cr)" value={expPat} onChange={setExpPat} />
              <NumField label="One-Off Gain/Loss (₹ Cr)" value={oneOff} onChange={setOneOff} />
              <NumField label="Actual EBITDA Margin (%)" value={actMargin} onChange={setActMargin} />
              <NumField label="Prev Yr Margin (%)" value={prevMargin} onChange={setPrevMargin} />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <MetricBox label="Normalized PAT" value={formatCr(earningsRes.normalizedPatCr)} />
              <MetricBox label="Revenue Surprise" value={formatExactPct(earningsRes.revenueSurprisePct)} tone={(earningsRes.revenueSurprisePct ?? 0) >= 0 ? 'pos' : 'neg'} />
              <MetricBox label="Normalized PAT Surprise" value={formatExactPct(earningsRes.patSurprisePct)} tone={(earningsRes.patSurprisePct ?? 0) >= 0 ? 'pos' : 'neg'} />
              <MetricBox label="EBITDA Margin Shift" value={earningsRes.marginChangeBps !== null ? `${earningsRes.marginChangeBps >= 0 ? '+' : ''}${earningsRes.marginChangeBps.toFixed(0)} bps` : 'N/A'} tone={(earningsRes.marginChangeBps ?? 0) >= 0 ? 'pos' : 'neg'} />
            </div>
          </div>
        )}

        {activeCalc === 'DILUTION' && (
          <div className="mt-4 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <NumField label="Existing Shares (Cr)" value={existShares} onChange={setExistShares} />
              <NumField label="New Shares Issued (Cr)" value={newShares} onChange={setNewShares} />
              <NumField label="Issue Price (₹)" value={issuePrice} onChange={setIssuePrice} />
              <NumField label="Current Market Price (₹)" value={curPrice} onChange={setCurPrice} />
              <NumField label="Current Annual PAT (₹ Cr)" value={dilPat} onChange={setDilPat} />
              <NumField label="Expected Incr. PAT (₹ Cr)" value={incPat} onChange={setIncPat} />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              <MetricBox label="Gross Proceeds" value={formatCr(dilRes.proceedsCr)} />
              <MetricBox label="Share Count Increase" value={formatExactPct(dilRes.shareCountIncreasePct)} tone="neg" />
              <MetricBox label="Discount to CMP" value={formatExactPct(dilRes.discountToMarketPct)} tone={dilRes.discountToMarketPct > 5 ? 'neg' : 'neutral'} />
              <MetricBox label="Old → New EPS" value={`₹${dilRes.oldEps.toFixed(2)} → ₹${dilRes.newEps.toFixed(2)}`} />
              <MetricBox label="Net EPS Impact" value={formatExactPct(dilRes.epsImpactPct)} tone={dilRes.epsImpactPct >= 0 ? 'pos' : 'neg'} />
            </div>
          </div>
        )}

        {activeCalc === 'DEBT' && (
          <div className="mt-4 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <NumField label="Affected / Default Amt (₹ Cr)" value={debtAmt} onChange={setDebtAmt} />
              <NumField label="Total Debt (₹ Cr)" value={totDebt} onChange={setTotDebt} />
              <NumField label="Net Worth (₹ Cr)" value={netWorth} onChange={setNetWorth} />
              <NumField label="Cash & Liquid Inv. (₹ Cr)" value={cashLiq} onChange={setCashLiq} />
              <NumField label="Rate Change (bps)" value={rateBps} onChange={setRateBps} />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <MetricBox label="% of Total Debt" value={formatExactPct(debtRes.pctOfTotalDebt)} tone={(debtRes.pctOfTotalDebt ?? 0) > 10 ? 'neg' : 'neutral'} />
              <MetricBox label="% of Net Worth" value={formatExactPct(debtRes.pctOfNetWorth)} tone={(debtRes.pctOfNetWorth ?? 0) > 5 ? 'neg' : 'neutral'} />
              <MetricBox label="Cash Coverage Ratio" value={debtRes.cashCoverageRatio !== null ? `${debtRes.cashCoverageRatio.toFixed(2)}×` : 'N/A'} tone={(debtRes.cashCoverageRatio ?? 0) < 1 ? 'neg' : 'pos'} />
              <MetricBox label="Annual Interest Shift" value={formatCr(debtRes.annualInterestImpactCr)} />
            </div>
          </div>
        )}

        {activeCalc === 'PENALTY' && (
          <div className="mt-4 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <NumField label="Penalty / Demand (₹ Cr)" value={penAmt} onChange={setPenAmt} />
              <NumField label="Annual PAT (₹ Cr)" value={penPat} onChange={setPenPat} />
              <NumField label="Net Worth (₹ Cr)" value={penNw} onChange={setPenNw} />
              <NumField label="Market Cap (₹ Cr)" value={penMcap} onChange={setPenMcap} />
              <NumField label="Cash Balance (₹ Cr)" value={penCash} onChange={setPenCash} />
              <NumField label="Affected Revenue (₹ Cr)" value={affRev} onChange={setAffRev} />
              <NumField label="Total Revenue (₹ Cr)" value={totRev} onChange={setTotRev} />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              <MetricBox label="% of Annual PAT" value={formatExactPct(penRes.pctOfPat)} tone={(penRes.pctOfPat ?? 0) > 10 ? 'neg' : 'neutral'} />
              <MetricBox label="% of Net Worth" value={formatExactPct(penRes.pctOfNetWorth)} />
              <MetricBox label="% of Market Cap" value={formatExactPct(penRes.pctOfMarketCap)} />
              <MetricBox label="% of Cash" value={formatExactPct(penRes.pctOfCash)} tone={(penRes.pctOfCash ?? 0) > 20 ? 'neg' : 'neutral'} />
              <MetricBox label="Revenue at Risk" value={formatExactPct(penRes.revenueAtRiskPct)} tone={(penRes.revenueAtRiskPct ?? 0) > 5 ? 'neg' : 'neutral'} />
            </div>
          </div>
        )}

        {activeCalc === 'COMMODITY' && (
          <div className="mt-4 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 items-end">
              <NumField label="Annual Exposure (₹ Cr)" value={cmdExp} onChange={setCmdExp} />
              <NumField label="Price / FX Move (%)" value={cmdMove} onChange={setCmdMove} />
              <NumField label="Customer Pass-Through (%)" value={cmdPass} onChange={setCmdPass} />
              <NumField label="Annual PAT (₹ Cr)" value={cmdPat} onChange={setCmdPat} />
              <button
                type="button"
                onClick={() => setIsCost((p) => !p)}
                className="e6-key px-3 py-2 text-xs font-medium text-[var(--e6-key-ink)]"
              >
                Type: {isCost ? 'Input Cost' : 'Revenue Output'}
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <MetricBox label="Net EBITDA Impact" value={formatCr(cmdRes.netAnnualEbitdaImpactCr)} tone={cmdRes.netAnnualEbitdaImpactCr >= 0 ? 'pos' : 'neg'} />
              <MetricBox label="Net After-Tax PAT Impact" value={formatCr(cmdRes.netAnnualPatImpactCr)} tone={cmdRes.netAnnualPatImpactCr >= 0 ? 'pos' : 'neg'} />
              <MetricBox label="Estimated EPS Impact" value={formatExactPct(cmdRes.epsImpactPct)} tone={(cmdRes.epsImpactPct ?? 0) >= 0 ? 'pos' : 'neg'} />
            </div>
          </div>
        )}

        {activeCalc === 'BANK' && (
          <div className="mt-4 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <NumField label="GNPA (%)" value={gnpa} onChange={setGnpa} />
              <NumField label="Prev GNPA (%)" value={prevGnpa} onChange={setPrevGnpa} />
              <NumField label="NNPA (%)" value={nnpa} onChange={setNnpa} />
              <NumField label="NIM (%)" value={nim} onChange={setNim} />
              <NumField label="Prev NIM (%)" value={prevNim} onChange={setPrevNim} />
              <NumField label="CET1 Ratio (%)" value={cet1} onChange={setCet1} />
              <NumField label="Deposit Growth YoY (%)" value={depGrowth} onChange={setDepGrowth} />
              <NumField label="Credit Cost (bps)" value={creditCost} onChange={setCreditCost} />
              <NumField label="PCR (%)" value={pcr} onChange={setPcr} />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <MetricBox label="Bank/NBFC Tone" value={bankRes.overallTone} tone={bankRes.overallTone === 'POSITIVE' ? 'pos' : bankRes.overallTone === 'NEGATIVE' ? 'neg' : 'neutral'} />
              <MetricBox label="GNPA Change" value={bankRes.gnpaChangeBps !== null ? `${bankRes.gnpaChangeBps >= 0 ? '+' : ''}${bankRes.gnpaChangeBps.toFixed(0)} bps` : 'N/A'} tone={(bankRes.gnpaChangeBps ?? 0) <= 0 ? 'pos' : 'neg'} />
              <MetricBox label="NIM Change" value={bankRes.nimChangeBps !== null ? `${bankRes.nimChangeBps >= 0 ? '+' : ''}${bankRes.nimChangeBps.toFixed(0)} bps` : 'N/A'} tone={(bankRes.nimChangeBps ?? 0) >= 0 ? 'pos' : 'neg'} />
            </div>
            {bankRes.flags.length > 0 && (
              <ul className="e6-pocket p-3 space-y-1 text-xs text-[var(--e6-ink)]">
                {bankRes.flags.map((f) => (
                  <li key={f}>• {f}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* Uniform 10-Point Fundamental Rule Evaluator */}
      <div className="e6-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <h3 className="text-base font-semibold text-[var(--e6-ink)]">
              Uniform 10-Point Fundamental Rule Gate
            </h3>
            <p className="text-xs text-[var(--e6-muted)]">
              Uses the most conservative EPS estimate closest to zero. Ranges crossing zero are automatically classified as <span className="font-mono">WATCH</span>.
            </p>
          </div>
          <div
            className={`px-3 py-1.5 rounded-[7px] font-mono text-sm font-bold ${
              ruleRes.verdict === 'UP'
                ? 'e6-card-sage text-[var(--si-pos)]'
                : ruleRes.verdict === 'DOWN'
                ? 'e6-card-rose text-[var(--si-neg)]'
                : ruleRes.verdict === 'WATCH'
                ? 'e6-card-amber text-[var(--si-warn)]'
                : 'e6-well text-[var(--e6-muted)]'
            }`}
          >
            VERDICT: {ruleRes.verdict}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
          <NumField label="Bear EPS Impact (%)" value={ruleBearEps} onChange={setRuleBearEps} />
          <NumField label="Base EPS Impact (%)" value={ruleBaseEps} onChange={setRuleBaseEps} />
          <NumField label="Bull EPS Impact (%)" value={ruleBullEps} onChange={setRuleBullEps} />
          <NumField label="Already Absorbed Move (%)" value={ruleAbsorbed} onChange={setRuleAbsorbed} />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4 text-xs">
          {[
            ['Source verified', ruleSourceVerified, setRuleSourceVerified],
            ['Official / L2 corroborated', ruleCorroborated, setRuleCorroborated],
            ['Within catalyst window', ruleInWindow, setRuleInWindow],
            ['Already disclosed / priced', ruleAlreadyDisclosed, setRuleAlreadyDisclosed],
            ['Purely one-off item', ruleOneOff, setRuleOneOff],
            ['Cash flow consistent', ruleCashFlowOk, setRuleCashFlowOk],
            ['Balance sheet red flag', ruleBsRedFlag, setRuleBsRedFlag],
            ['Governance clean', ruleGovClean, setRuleGovClean],
          ].map(([label, checked, setter]) => (
            <label key={String(label)} className="e6-pocket px-2.5 py-2 flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(checked)}
                onChange={(e) => (setter as (v: boolean) => void)(e.target.checked)}
                className="accent-[var(--si-violet)]"
              />
              <span className="text-[var(--e6-ink)]">{String(label)}</span>
            </label>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          {ruleRes.checks.map((chk) => (
            <div key={chk.id} className="e6-pocket p-2.5 flex items-start gap-2.5">
              {chk.passed === true ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[var(--si-pos)]" />
              ) : chk.passed === false ? (
                <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-[var(--si-neg)]" />
              ) : (
                <HelpCircle className="w-4 h-4 shrink-0 mt-0.5 text-[var(--si-warn)]" />
              )}
              <div className="min-w-0">
                <div className="text-xs font-medium text-[var(--e6-ink)]">
                  {chk.id}. {chk.label}
                </div>
                <div className="text-[11px] text-[var(--e6-muted)]">{chk.detail}</div>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-3 e6-well p-3 flex items-start gap-2 text-xs text-[var(--e6-ink)]">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-[var(--si-violet)]" />
          <div>
            <span className="font-semibold">Rule Rationale: </span>
            {ruleRes.reasons.join(' ')}
            {ruleRes.conservativeEpsImpactPct !== null && (
              <span className="ml-2 font-mono text-[var(--e6-muted)]">
                (Conservative: {formatExactPct(ruleRes.conservativeEpsImpactPct)})
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
