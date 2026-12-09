import {
  BenchmarkReport,
  SmartPacingComparison,
  VideoBenchmarkMetrics,
  VideoBenchmarkResult,
} from './types';

function fmtNum(val: number | null, digits = 1, suffix = ''): string {
  if (val === null || !Number.isFinite(val)) return 'n/a';
  return `${val.toFixed(digits)}${suffix}`;
}

function padRight(str: string, width: number): string {
  return str.length >= width ? str.slice(0, width) : str + ' '.repeat(width - str.length);
}

function padLeft(str: string, width: number): string {
  return str.length >= width ? str.slice(0, width) : ' '.repeat(width - str.length) + str;
}

export function formatTerminalSummary(
  report: BenchmarkReport,
  baseline?: BenchmarkReport | null,
): string {
  const lines: string[] = [];
  lines.push('');
  lines.push(
    `Today Jr! Quantitative Pacing Benchmark (${report.results.length} runs across [${report.profiles.join(', ')}])`,
  );
  lines.push('='.repeat(118));
  lines.push(
    [
      padRight('Fixture (Profile)', 34),
      padLeft('SrcWPM', 7),
      padLeft('DelivWPM', 9),
      padLeft('MAE%', 7),
      padLeft('In15%', 7),
      padLeft('Rev/m', 7),
      padLeft('P95Sw', 7),
      padLeft('Clip%', 7),
      padLeft('MusLk%', 7),
      padLeft('FcErr%', 7),
      padLeft('Status', 8),
    ].join(' '),
  );
  lines.push('-'.repeat(118));

  for (const r of report.results) {
    const m = r.metrics;
    const label = `${r.fixture.archetype} (${r.profileName})`;
    const musicLeak = m.musicVideoLeakPct ?? m.musicCueLeakPct;
    const row = [
      padRight(label, 34),
      padLeft(String(m.avgSourceWpm), 7),
      padLeft(fmtNum(m.deliveredEffWpmMean, 1), 9),
      padLeft(fmtNum(m.unclampedMaePct, 1, '%'), 7),
      padLeft(m.within15PctShare !== null ? `${(m.within15PctShare * 100).toFixed(0)}%` : 'n/a', 7),
      padLeft(m.reversalsPerMin.toFixed(2), 7),
      padLeft(`${m.p95Swing3s.toFixed(2)}x`, 7),
      padLeft(fmtNum(m.clippedEntryPct, 1, '%'), 7),
      padLeft(fmtNum(musicLeak, 1, '%'), 7),
      padLeft(fmtNum(m.forecastErrorPct, 2, '%'), 7),
      padLeft(r.overallStatus.toUpperCase(), 8),
    ].join(' ');
    lines.push(row);
  }

  lines.push('-'.repeat(118));
  lines.push(
    `Summary: ${report.summary.passCount} PASS | ${report.summary.warnCount} WARN | ${report.summary.failCount} FAIL`,
  );

  const smartComparisons = report.results
    .filter((r): r is VideoBenchmarkResult & { smartComparison: SmartPacingComparison } =>
      Boolean(r.smartComparison),
    )
    .map((r) => r.smartComparison);

  if (smartComparisons.length > 0) {
    lines.push('');
    lines.push('Smart Pacing A/B Diagnostics (smart vs default):');
    for (const sc of smartComparisons) {
      lines.push(
        `  ${padRight(sc.fixtureId, 28)} denseDelta=${fmtNum(sc.denseWindowDeltaWpm, 1, ' wpm')} (n=${sc.denseWindowCount}) | fillerDelta=${fmtNum(sc.fillerWindowDeltaWpm, 1, ' wpm')} (n=${sc.fillerWindowCount}) | revDelta=${sc.smartReversalDelta.toFixed(2)}/m | allCapsFalseDense=${fmtNum(sc.allCapsFalseDensePct, 1, '%')}`,
      );
    }
  }

  if (baseline) {
    lines.push('');
    lines.push(formatComparisonSection(report, baseline));
  }

  return lines.join('\n');
}

function formatComparisonSection(current: BenchmarkReport, baseline: BenchmarkReport): string {
  const baseMap = new Map<string, VideoBenchmarkMetrics>();
  for (const r of baseline.results) {
    baseMap.set(`${r.fixture.id}::${r.profileName}`, r.metrics);
  }

  const lines: string[] = ['Baseline Comparison (current - baseline):'];
  for (const r of current.results) {
    const prev = baseMap.get(`${r.fixture.id}::${r.profileName}`);
    if (!prev) continue;
    const cur = r.metrics;
    const maeDelta =
      cur.unclampedMaePct !== null && prev.unclampedMaePct !== null
        ? `${(cur.unclampedMaePct - prev.unclampedMaePct).toFixed(2)}%`
        : 'n/a';
    const revDelta = (cur.reversalsPerMin - prev.reversalsPerMin).toFixed(2);
    const swingDelta = (cur.p95Swing3s - prev.p95Swing3s).toFixed(2);
    lines.push(
      `  ${padRight(`${r.fixture.archetype} (${r.profileName})`, 34)} MAE_delta=${maeDelta} | Rev/m_delta=${revDelta} | P95Swing_delta=${swingDelta}x`,
    );
  }
  return lines.join('\n');
}

export function formatMarkdownReport(report: BenchmarkReport): string {
  const lines: string[] = [];
  lines.push('# Today Jr! Quantitative Pacing Benchmark Report');
  lines.push('');
  lines.push(`- Generated: ${report.generatedAt}`);
  lines.push(`- Profiles: ${report.profiles.join(', ')}`);
  lines.push(
    `- Summary: **${report.summary.passCount} PASS**, **${report.summary.warnCount} WARN**, **${report.summary.failCount} FAIL**`,
  );
  lines.push('');
  lines.push(
    '| Fixture | Source | Profile | Src WPM | Deliv WPM | MAE % | Within 15% | Rev/min | P95 3s Swing | Clip % | Music Leak | Fc Err | Status |',
  );
  lines.push(
    '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
  );

  for (const r of report.results) {
    const m = r.metrics;
    const musicLeak = m.musicVideoLeakPct ?? m.musicCueLeakPct;
    lines.push(
      `| ${r.fixture.archetype} (${r.fixture.id}) | ${r.fixture.source} | ${r.profileName} | ${m.avgSourceWpm} | ${fmtNum(m.deliveredEffWpmMean, 1)} | ${fmtNum(m.unclampedMaePct, 1, '%')} | ${m.within15PctShare !== null ? `${(m.within15PctShare * 100).toFixed(0)}%` : 'n/a'} | ${m.reversalsPerMin.toFixed(2)} | ${m.p95Swing3s.toFixed(2)}x | ${fmtNum(m.clippedEntryPct, 1, '%')} | ${fmtNum(musicLeak, 1, '%')} | ${fmtNum(m.forecastErrorPct, 2, '%')} | **${r.overallStatus.toUpperCase()}** |`,
    );
  }

  lines.push('');
  lines.push('## Top Jarring Moments (Highest Rate Swing / Reversals)');
  lines.push('');

  for (const r of report.results) {
    if (r.metrics.topJarringMoments.length === 0) continue;
    lines.push(`### ${r.fixture.title} (${r.profileName})`);
    for (const jm of r.metrics.topJarringMoments) {
      lines.push(
        `- \`${jm.timeLabel}\`: swing ${jm.swing.toFixed(2)}x (${jm.minRate.toFixed(2)}x to ${jm.maxRate.toFixed(2)}x), reversals=${jm.reversals} - "${jm.snippet}"`,
      );
    }
    lines.push('');
  }

  return lines.join('\n');
}
