import { buildBuiltinArchetypes } from './archetypes';
import { buildDefaultFocusArchetypes } from './archetypes-default';
import { BenchmarkFixture } from './types';

/** Every deterministic archetype (Batches 1-3). */
export function buildAllArchetypes(): BenchmarkFixture[] {
  return [...buildBuiltinArchetypes(), ...buildDefaultFocusArchetypes()];
}
