import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildBuiltinArchetypes } from './archetypes';
import { compareSmartPacing, computeBenchmarkMetrics, evaluateSloChecks } from './metrics';
import { formatMarkdownReport, formatTerminalSummary } from './report';
import { BENCHMARK_PROFILES, simulateFixture } from './simulator';
import {
  BenchmarkFixture,
  BenchmarkProfileName,
  BenchmarkReport,
  SimulationResult,
  VideoBenchmarkResult,
} from './types';

interface CliOptions {
  realOnly: boolean;
  archetypesOnly: boolean;
  categoryFilter: string | null;
  videoFilter: string | null;
  profiles: BenchmarkProfileName[];
  comparePath: string | null;
  failOnSlo: boolean;
}

const VALID_PROFILES: BenchmarkProfileName[] = ['default', 'boost', 'smart', 'steady', 'snappy'];

function parseArgs(argv: readonly string[]): CliOptions {
  let realOnly = false;
  let archetypesOnly = false;
  let categoryFilter: string | null = null;
  let videoFilter: string | null = null;
  let profiles: BenchmarkProfileName[] = ['default'];
  let comparePath: string | null = null;
  let failOnSlo = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--real-only') realOnly = true;
    else if (arg === '--archetypes-only') archetypesOnly = true;
    else if (arg === '--fail-on-slo') failOnSlo = true;
    else if (arg === '--category' && i + 1 < argv.length) {
      categoryFilter = argv[++i].toLowerCase();
    } else if (arg === '--video' && i + 1 < argv.length) {
      videoFilter = argv[++i].toLowerCase();
    } else if (arg === '--compare' && i + 1 < argv.length) {
      comparePath = argv[++i];
    } else if (arg === '--profile' && i + 1 < argv.length) {
      const val = argv[++i].toLowerCase();
      if (val === 'all') {
        profiles = [...VALID_PROFILES];
      } else {
        const picked = val
          .split(',')
          .map((s) => s.trim())
          .filter((s): s is BenchmarkProfileName => (VALID_PROFILES as string[]).includes(s));
        if (picked.length > 0) profiles = picked;
      }
    }
  }

  return {
    realOnly,
    archetypesOnly,
    categoryFilter,
    videoFilter,
    profiles,
    comparePath,
    failOnSlo,
  };
}

function loadCapturedCorpus(corpusDir: string): BenchmarkFixture[] {
  if (!existsSync(corpusDir)) return [];
  const files = readdirSync(corpusDir)
    .filter((f) => f.endsWith('.json'))
    .sort();
  const fixtures: BenchmarkFixture[] = [];

  for (const file of files) {
    try {
      const parsed = JSON.parse(readFileSync(resolve(corpusDir, file), 'utf8')) as BenchmarkFixture;
      if (parsed && parsed.id && parsed.json3) {
        fixtures.push({ ...parsed, source: 'youtube' });
      }
    } catch {
      // Skip malformed local fixture
    }
  }
  return fixtures;
}

function main(): void {
  const opts = parseArgs(process.argv.slice(2));
  const root = process.cwd();
  const corpusDir = resolve(root, 'benchmarks/corpus');
  const reportsDir = resolve(root, 'benchmarks/reports');

  let fixtures: BenchmarkFixture[] = [];
  if (!opts.realOnly) fixtures.push(...buildBuiltinArchetypes());
  if (!opts.archetypesOnly) fixtures.push(...loadCapturedCorpus(corpusDir));

  if (opts.categoryFilter) {
    fixtures = fixtures.filter(
      (f) =>
        f.category.toLowerCase().includes(opts.categoryFilter!) ||
        f.archetype.toLowerCase().includes(opts.categoryFilter!),
    );
  }
  if (opts.videoFilter) {
    fixtures = fixtures.filter(
      (f) =>
        f.id.toLowerCase().includes(opts.videoFilter!) ||
        f.archetype.toLowerCase().includes(opts.videoFilter!),
    );
  }

  if (fixtures.length === 0) {
    console.log('No benchmark fixtures matched your filter.');
    return;
  }

  const results: VideoBenchmarkResult[] = [];
  const baselineCache = new Map<string, SimulationResult>();

  for (const fixture of fixtures) {
    for (const profileName of opts.profiles) {
      if (!(profileName in BENCHMARK_PROFILES)) continue;
      const sim = simulateFixture(fixture, profileName);
      if (profileName === 'default') {
        baselineCache.set(fixture.id, sim);
      }

      const metrics = computeBenchmarkMetrics(sim);
      const { checks, overallStatus } = evaluateSloChecks(
        metrics,
        sim.isMusicCategoryBypass,
        profileName === 'boost',
      );

      let smartComparison = null;
      if (profileName === 'smart') {
        const baselineSim = baselineCache.get(fixture.id) ?? simulateFixture(fixture, 'default');
        baselineCache.set(fixture.id, baselineSim);
        smartComparison = compareSmartPacing(baselineSim, sim);
      }

      results.push({
        fixture,
        profileName,
        metrics,
        smartComparison,
        sloChecks: checks,
        overallStatus,
      });
    }
  }

  const report: BenchmarkReport = {
    generatedAt: new Date().toISOString(),
    profiles: opts.profiles,
    results,
    summary: {
      totalRuns: results.length,
      passCount: results.filter((r) => r.overallStatus === 'pass').length,
      warnCount: results.filter((r) => r.overallStatus === 'warn').length,
      failCount: results.filter((r) => r.overallStatus === 'fail').length,
    },
  };

  let baselineReport: BenchmarkReport | null = null;
  if (opts.comparePath && existsSync(resolve(root, opts.comparePath))) {
    try {
      baselineReport = JSON.parse(
        readFileSync(resolve(root, opts.comparePath), 'utf8'),
      ) as BenchmarkReport;
    } catch {
      baselineReport = null;
    }
  }

  mkdirSync(reportsDir, { recursive: true });
  writeFileSync(resolve(reportsDir, 'latest.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  writeFileSync(resolve(reportsDir, 'latest.md'), formatMarkdownReport(report), 'utf8');

  console.log(formatTerminalSummary(report, baselineReport));
  console.log(
    `\nReports written to benchmarks/reports/latest.md and benchmarks/reports/latest.json`,
  );

  if (opts.failOnSlo && report.summary.failCount > 0) {
    process.exitCode = 1;
  }
}

main();
