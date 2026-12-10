import { buildBuiltinArchetypes } from './archetypes';
import { buildDefaultFocusArchetypes, buildEdgeCaseArchetypes } from './archetypes-default';
import { BenchmarkFixture } from './types';

/** Every deterministic archetype (Batches 1-4). */
export function buildAllArchetypes(): BenchmarkFixture[] {
  return [
    ...buildBuiltinArchetypes(),
    ...buildDefaultFocusArchetypes(),
    ...buildEdgeCaseArchetypes(),
  ];
}
