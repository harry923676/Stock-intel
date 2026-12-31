import type { DetectedPatternRecord, UniverseScanSummary } from '../types/patterns';

function csvCell(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function xmlEscape(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function keyPivotsSummary(p: DetectedPatternRecord): string {
  if (p.doubleTop) {
    const dt = p.doubleTop;
    return `P1 ${dt.p1Date} ₹${dt.p1Price.toFixed(2)} | V ${dt.valleyDate} ₹${dt.valleyPrice.toFixed(2)} | P2 ${dt.p2Date} ₹${dt.p2Price.toFixed(2)} | Neckline ₹${dt.effectiveNecklinePrice.toFixed(2)}`;
  }
  if (p.cup) {
    const c = p.cup;
    const hTxt = c.handle.detected
      ? ` | Handle ${c.handle.handleDurationBars}d (${c.handle.handleDepthPct?.toFixed(1)}%)`
      : '';
    return `Left ${c.leftRimDate} ₹${c.leftRimPrice.toFixed(2)} | Bottom ${c.cupBottomDate} ₹${c.cupBottomPrice.toFixed(2)} | Right ${c.rightRimDate} ₹${c.rightRimPrice.toFixed(2)}${hTxt}`;
  }
  return '';
}

function patternMeasurementsSummary(p: DetectedPatternRecord): string {
  if (p.doubleTop) {
    const dt = p.doubleTop;
    return `PeakDiff ${dt.peakDiffPct.toFixed(2)}%, Corr ${dt.correctionPct.toFixed(1)}%, PriorUp +${dt.priorUptrendPct.toFixed(1)}%, Sep ${dt.separationBars}d`;
  }
  if (p.cup) {
    const c = p.cup;
    return `Depth ${c.cupDepthPct.toFixed(1)}%, Recovery ${c.cupRecoveryPct.toFixed(1)}%, RimDiff ${c.rimDiffPct.toFixed(2)}%, R² ${c.roundedness.rSquared.toFixed(2)}, Dur ${c.cupDurationBars}d`;
  }
  return '';
}

function technicalJustificationSummary(p: DetectedPatternRecord): string {
  const parts = [
    p.verificationStatus,
    `RSI14 ${p.indicators.rsi14 !== null ? p.indicators.rsi14.toFixed(1) : 'NA'}`,
    `RelVol ${p.indicators.relativeVolume !== null ? p.indicators.relativeVolume.toFixed(2) + 'x' : 'NA'}`,
    `OBV ${p.indicators.obvTrend}`,
    p.indicators.bearishDivergence ? 'Bearish Divergence' : '',
    p.indicators.bullishDivergence ? 'Bullish Divergence' : '',
    p.scoreBreakdown.components
      .slice(0, 3)
      .map((c) => `${c.label}: ${c.score}/${c.maxScore}`)
      .join('; '),
  ].filter(Boolean);
  return parts.join(' | ');
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function exportPatternsToCsv(
  patterns: DetectedPatternRecord[],
  summary: UniverseScanSummary | null
): void {
  const scanTime = summary?.scannedAt ?? new Date().toISOString();
  const headers = [
    'Rank',
    'Scan Timestamp',
    'Symbol',
    'Company Name',
    'Sector',
    'Pattern Type',
    'Pattern Stage',
    'Verification',
    'Latest Price (INR)',
    'Daily Change %',
    'Historical Pivots & Dates',
    'Pattern Measurements',
    'Trigger Price (INR)',
    'Distance to Trigger %',
    'Quality Score (/100)',
    'Opportunity Score (/100)',
    'Theoretical Target (INR)',
    'Invalidation Price (INR)',
    'RSI(14)',
    'RelVol',
    'RS vs NIFTY 500 %',
    'Technical Justification',
    'Data Source',
    'Data Freshness',
  ];

  const rows = patterns.map((p, idx) =>
    [
      p.visibleRank ?? idx + 1,
      scanTime,
      p.symbol,
      p.companyName,
      p.sector,
      p.patternLabel,
      p.stage,
      p.verificationStatus,
      p.latestPrice.toFixed(2),
      p.dayChangePct.toFixed(2),
      keyPivotsSummary(p),
      patternMeasurementsSummary(p),
      p.triggerPrice.toFixed(2),
      p.distanceToTriggerPct.toFixed(2),
      p.qualityScore.toFixed(1),
      p.opportunityScore.toFixed(1),
      p.theoreticalTarget !== null ? p.theoreticalTarget.toFixed(2) : 'N/A',
      p.invalidationPrice.toFixed(2),
      p.indicators.rsi14 !== null ? p.indicators.rsi14.toFixed(1) : 'N/A',
      p.indicators.relativeVolume !== null ? p.indicators.relativeVolume.toFixed(2) : 'N/A',
      p.indicators.rsVsNifty500Pct !== null ? p.indicators.rsVsNifty500Pct.toFixed(2) : 'N/A',
      technicalJustificationSummary(p),
      p.dataSource,
      p.dataFreshness,
    ]
      .map(csvCell)
      .join(',')
  );

  const csv = [headers.map(csvCell).join(','), ...rows].join('\r\n');
  triggerDownload(
    new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' }),
    `stockintel-nifty500-patterns-${new Date().toISOString().slice(0, 10)}.csv`
  );
}

/**
 * Generates an Excel-compatible multi-worksheet XML Workbook (.xls) containing
 * Summary, Bullish Cups/Handles, Bearish Double Tops, and Full Details.
 */
export function exportPatternsToExcel(
  patterns: DetectedPatternRecord[],
  summary: UniverseScanSummary | null
): void {
  const makeWorksheet = (name: string, headers: string[], dataRows: Array<Array<string | number>>) => {
    const headerXml = `<Row>${headers
      .map((h) => `<Cell ss:StyleID="hdr"><Data ss:Type="String">${xmlEscape(h)}</Data></Cell>`)
      .join('')}</Row>`;
    const bodyXml = dataRows
      .map(
        (r) =>
          `<Row>${r
            .map((cell) =>
              typeof cell === 'number' && Number.isFinite(cell)
                ? `<Cell><Data ss:Type="Number">${cell}</Data></Cell>`
                : `<Cell><Data ss:Type="String">${xmlEscape(cell)}</Data></Cell>`
            )
            .join('')}</Row>`
      )
      .join('');
    return `<Worksheet ss:Name="${xmlEscape(name.slice(0, 31))}"><Table>${headerXml}${bodyXml}</Table></Worksheet>`;
  };

  const summaryRows: Array<Array<string | number>> = [
    ['Scan Timestamp', summary?.scannedAt ?? new Date().toISOString()],
    ['Constituent Source', summary?.constituentSource ?? 'NSE Indices NIFTY 500'],
    ['Total NIFTY 500 Constituents', summary?.totalConstituents ?? 500],
    ['Stocks Scanned Successfully', summary?.stocksSucceeded ?? 0],
    ['Data Unavailable Count', summary?.dataUnavailableCount ?? 0],
    ['Confirmed Breakouts', summary?.confirmedBreakouts ?? 0],
    ['Confirmed Breakdowns', summary?.confirmedBreakdowns ?? 0],
    ['Cup Formations', summary?.cupsDetected ?? 0],
    ['Cup and Handles', summary?.cupAndHandlesDetected ?? 0],
    ['Double Tops', summary?.doubleTopsDetected ?? 0],
    ['Early Radar Opportunities', summary?.earlyRadarCount ?? 0],
  ];

  const mainHeaders = [
    'Rank',
    'Symbol',
    'Company',
    'Sector',
    'Pattern Type',
    'Stage',
    'Verification',
    'Latest Price',
    'Trigger Price',
    'Distance %',
    'Quality Score',
    'Target',
    'Invalidation',
    'Pivots & Dates',
    'Measurements',
    'Technical Justification',
    'Freshness',
  ];

  const toRow = (p: DetectedPatternRecord, idx: number): Array<string | number> => [
    p.visibleRank ?? idx + 1,
    p.symbol,
    p.companyName,
    p.sector,
    p.patternLabel,
    p.stage,
    p.verificationStatus,
    Number(p.latestPrice.toFixed(2)),
    Number(p.triggerPrice.toFixed(2)),
    Number(p.distanceToTriggerPct.toFixed(2)),
    Number(p.qualityScore.toFixed(1)),
    p.theoreticalTarget !== null ? Number(p.theoreticalTarget.toFixed(2)) : 'N/A',
    Number(p.invalidationPrice.toFixed(2)),
    keyPivotsSummary(p),
    patternMeasurementsSummary(p),
    technicalJustificationSummary(p),
    p.dataFreshness,
  ];

  const cups = patterns.filter((p) => p.bias === 'BULLISH');
  const dts = patterns.filter((p) => p.bias === 'BEARISH');

  const workbook = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="hdr"><Font ss:Bold="1"/><Interior ss:Color="#EFE7FA" ss:Pattern="Solid"/></Style>
 </Styles>
 ${makeWorksheet('Scan Summary', ['Metric', 'Value'], summaryRows)}
 ${makeWorksheet('All Patterns', mainHeaders, patterns.map(toRow))}
 ${makeWorksheet('Bullish Cups', mainHeaders, cups.map(toRow))}
 ${makeWorksheet('Bearish Double Tops', mainHeaders, dts.map(toRow))}
</Workbook>`;

  triggerDownload(
    new Blob([workbook], { type: 'application/vnd.ms-excel' }),
    `stockintel-nifty500-patterns-${new Date().toISOString().slice(0, 10)}.xls`
  );
}

/**
 * Generates an institutional print-ready report inside an isolated hidden iframe so
 * PDF saving via Print works reliably inside sandboxed iframes without window.open popups.
 */
export function exportPatternsToPdfPrint(
  patterns: DetectedPatternRecord[],
  summary: UniverseScanSummary | null
): void {
  const scanTime = summary?.scannedAt ?? new Date().toISOString();
  const rowsHtml = patterns
    .slice(0, 120)
    .map(
      (p, idx) => `
      <tr>
        <td>${p.visibleRank ?? idx + 1}</td>
        <td><strong>${xmlEscape(p.symbol)}</strong><br/><span style="color:#666;font-size:10px;">${xmlEscape(p.companyName)}</span></td>
        <td>${xmlEscape(p.patternLabel)}<br/><span style="color:#666;font-size:10px;">${xmlEscape(p.stage)}</span></td>
        <td style="text-align:right;">₹${p.latestPrice.toFixed(2)}</td>
        <td style="text-align:right;">₹${p.triggerPrice.toFixed(2)} (${p.distanceToTriggerPct.toFixed(1)}%)</td>
        <td style="text-align:right;">${p.theoreticalTarget !== null ? '₹' + p.theoreticalTarget.toFixed(2) : 'N/A'}</td>
        <td style="text-align:right;">₹${p.invalidationPrice.toFixed(2)}</td>
        <td style="text-align:right;"><strong>${p.qualityScore.toFixed(1)}</strong></td>
        <td style="font-size:10px;">${xmlEscape(keyPivotsSummary(p))}<br/>${xmlEscape(technicalJustificationSummary(p))}</td>
      </tr>`
    )
    .join('');

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>StockIntel AI — NIFTY 500 Chart Pattern Report</title>
<style>
  body { font-family: Arial, sans-serif; color: #181320; margin: 24px; font-size: 11px; }
  h1 { font-size: 18px; margin: 0 0 6px; }
  .meta { color: #555; margin-bottom: 14px; font-size: 11px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #d7c9ea; padding: 6px 8px; vertical-align: top; text-align: left; }
  th { background: #f4eeff; font-weight: 700; }
</style>
</head>
<body>
  <h1>StockIntel AI — NIFTY 500 Chart Pattern Scanner Report</h1>
  <div class="meta">
    Scan Time: ${xmlEscape(scanTime)} | Constituents: ${summary?.totalConstituents ?? 500} | Scanned: ${summary?.stocksSucceeded ?? 0} | Source: Adjusted Daily OHLCV (${xmlEscape(patterns[0]?.dataFreshness ?? '')})<br/>
    Note: Quality scores (0–100) reflect pattern structure only, not statistical probabilities.
  </div>
  <table>
    <thead>
      <tr>
        <th>#</th><th>Stock</th><th>Pattern & Stage</th><th>Latest</th><th>Trigger (Dist)</th><th>Target</th><th>Invalidation</th><th>Score</th><th>Pivots & Justification</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
</body>
</html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.srcdoc = html;
  iframe.onload = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      setTimeout(() => iframe.remove(), 4000);
    }
  };
  document.body.appendChild(iframe);
}
