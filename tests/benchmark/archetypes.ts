import { BenchmarkFixture } from './types';

interface Json3Seg {
  utf8: string;
  tOffsetMs?: number;
}

interface Json3Event {
  tStartMs: number;
  dDurationMs: number;
  segs: Json3Seg[];
}

export interface SegmentSpec {
  wpm: number;
  text: string;
  pauseAfterSec?: number;
  isMusic?: boolean;
  lingeringDurationSec?: number;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildSyntheticJson3(
  segments: readonly SegmentSpec[],
  seed: number,
  introPauseSec = 0.4,
  jitterFrac = 0.15,
): { json3: { events: Json3Event[] }; durationSec: number } {
  const rand = mulberry32(seed);
  const events: Json3Event[] = [];
  let cursorSec = introPauseSec;

  for (const seg of segments) {
    if (seg.isMusic) {
      const pauseDur = Math.max(1.5, seg.pauseAfterSec ?? 8.0);
      events.push({
        tStartMs: Math.round(cursorSec * 1000),
        dDurationMs: Math.round(pauseDur * 1000),
        segs: [{ utf8: seg.text || '[Music]', tOffsetMs: 0 }],
      });
      cursorSec += pauseDur;
      continue;
    }

    const words = seg.text.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      cursorSec += seg.pauseAfterSec ?? 1.0;
      continue;
    }

    // Group into ~8-word caption events matching YouTube ASR cue chunking
    const chunkSize = 8;
    for (let i = 0; i < words.length; i += chunkSize) {
      const chunk = words.slice(i, i + chunkSize);
      const baseWordSec = 60 / Math.max(60, seg.wpm);
      const segs: Json3Seg[] = [];
      let localOffsetSec = 0;

      for (let wIdx = 0; wIdx < chunk.length; wIdx += 1) {
        const jitter = 1 - jitterFrac + rand() * 2 * jitterFrac; // natural ASR timing jitter (+/-15% default)
        const wordDur = baseWordSec * jitter;
        segs.push({
          utf8: wIdx === 0 ? chunk[wIdx] : ` ${chunk[wIdx]}`,
          tOffsetMs: Math.round(localOffsetSec * 1000),
        });
        localOffsetSec += wordDur;
      }

      const evDurSec = Math.max(0.5, localOffsetSec + 0.12);
      events.push({
        tStartMs: Math.round(cursorSec * 1000),
        dDurationMs: Math.round(evDurSec * 1000),
        segs,
      });
      cursorSec += localOffsetSec;
    }

    if (seg.pauseAfterSec && seg.pauseAfterSec > 0) {
      cursorSec += seg.pauseAfterSec;
    }
  }

  return {
    json3: { events },
    durationSec: Number((cursorSec + 1.0).toFixed(2)),
  };
}

export function repeatSegments(base: readonly SegmentSpec[], cycles: number): SegmentSpec[] {
  const out: SegmentSpec[] = [];
  for (let i = 0; i < cycles; i += 1) {
    for (const s of base) {
      out.push({ ...s });
    }
  }
  return out;
}

function buildManualPhraseJson3(
  segments: readonly SegmentSpec[],
  seed: number,
  introPauseSec = 0.4,
): { json3: { events: Json3Event[] }; durationSec: number } {
  const rand = mulberry32(seed);
  const events: Json3Event[] = [];
  let cursorSec = introPauseSec;

  for (const seg of segments) {
    if (seg.isMusic) {
      const pauseDur = Math.max(1.5, seg.pauseAfterSec ?? 8.0);
      events.push({
        tStartMs: Math.round(cursorSec * 1000),
        dDurationMs: Math.round(pauseDur * 1000),
        segs: [{ utf8: seg.text || '[Music]' }],
      });
      cursorSec += pauseDur;
      continue;
    }

    const words = seg.text.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      cursorSec += seg.pauseAfterSec ?? 1.0;
      continue;
    }

    // Group into ~6-word human-authored phrase cards with no word-level tOffsetMs
    const chunkSize = 6;
    for (let i = 0; i < words.length; i += chunkSize) {
      const chunk = words.slice(i, i + chunkSize);
      const baseWordSec = 60 / Math.max(60, seg.wpm);
      const jitter = 0.9 + rand() * 0.2;
      const speechDurSec = Math.max(0.4, chunk.length * baseWordSec * jitter);
      const evDurSec =
        seg.lingeringDurationSec && seg.lingeringDurationSec > speechDurSec
          ? seg.lingeringDurationSec
          : speechDurSec;
      events.push({
        tStartMs: Math.round(cursorSec * 1000),
        dDurationMs: Math.round(evDurSec * 1000),
        segs: [{ utf8: chunk.join(' ') }],
      });
      cursorSec += evDurSec;
    }

    if (seg.pauseAfterSec && seg.pauseAfterSec > 0) {
      cursorSec += seg.pauseAfterSec;
    }
  }

  return {
    json3: { events },
    durationSec: Number((cursorSec + 1.0).toFixed(2)),
  };
}

export function buildBuiltinArchetypes(): BenchmarkFixture[] {
  const fixtures: BenchmarkFixture[] = [];

  // 1. Science & Dense Technical (Education, 135-160 WPM, equations/acronyms/numbers)
  {
    const core: SegmentSpec[] = [
      {
        wpm: 145,
        text: 'Welcome back. In this section we examine why gradient descent converges slowly when the Hessian matrix has high condition numbers.',
        pauseAfterSec: 0.6,
      },
      {
        wpm: 138,
        text: 'Specifically, consider optimizing f(x) over R^n using stochastic backpropagation with learning rate 0.001, L2 regularization, covariance whitening, and SIMD matrix multiplication across GPU tensor cores.',
        pauseAfterSec: 0.8,
      },
      {
        wpm: 152,
        text: 'When eigenvalues span six orders of magnitude from 1e-4 to 100, momentum and Adam adaptive estimation stabilize parameter updates across non-convex optimization landscapes.',
        pauseAfterSec: 0.7,
      },
    ];
    const built = buildSyntheticJson3(repeatSegments(core, 5), 101);
    fixtures.push({
      id: 'arch-science-dense',
      source: 'archetype',
      archetype: 'science-dense',
      title: 'Dense Machine Learning & Optimization Lecture',
      channelName: 'Archetype Science',
      category: 'Education',
      durationSec: built.durationSec,
      isAutoGenerated: true,
      json3: built.json3,
    });
  }

  // 2. Gaming with Long Pauses (Gaming, 4s-16s silent exploration gaps + 205 WPM callouts)
  {
    const core: SegmentSpec[] = [
      {
        wpm: 200,
        text: 'Alright we just entered the upper courtyard, watch the left doorway for the knight patrol and keep your shield raised.',
        pauseAfterSec: 6.5,
      },
      {
        wpm: 210,
        text: 'Okay he turned away, sprint behind the pillar and grab the golden seed before the archer spots us.',
        pauseAfterSec: 11.0,
      },
      {
        wpm: 195,
        text: 'Nice, clean dodge roll right there, now let us rest at the site of grace and level up vigor.',
        pauseAfterSec: 15.0,
      },
      {
        wpm: 205,
        text: 'Wait hear that audio cue, boss phase two is starting so stay calm and punish only after the triple slash combo.',
        pauseAfterSec: 4.5,
      },
    ];
    const built = buildSyntheticJson3(repeatSegments(core, 4), 202, 2.0);
    fixtures.push({
      id: 'arch-gaming-long-pauses',
      source: 'archetype',
      archetype: 'gaming-long-pauses',
      title: 'Action RPG Gameplay With Long Quiet Exploration Gaps',
      channelName: 'Archetype Gaming',
      category: 'Gaming',
      durationSec: built.durationSec,
      isAutoGenerated: true,
      json3: built.json3,
    });
  }

  // 3. Official Music Video (category: Music -> must bypass at 1.00x)
  {
    const core: SegmentSpec[] = [
      { wpm: 120, isMusic: true, text: '[Music]', pauseAfterSec: 10.0 },
      {
        wpm: 125,
        text: 'We are no strangers to love, you know the rules and so do I, a full commitment is what I am thinking of.',
        pauseAfterSec: 2.0,
      },
      { wpm: 120, isMusic: true, text: '♪ Never gonna give you up ♪', pauseAfterSec: 8.0 },
    ];
    const built = buildSyntheticJson3(repeatSegments(core, 4), 303, 1.5);
    fixtures.push({
      id: 'arch-music-video',
      source: 'archetype',
      archetype: 'music-video',
      title: 'Official Music Video With Lyrics & Instrumentals',
      channelName: 'Archetype Music',
      category: 'Music',
      durationSec: built.durationSec,
      isAutoGenerated: false,
      json3: built.json3,
    });
  }

  // 4. Documentary With Music Interludes (Education category + [Music] bridges)
  {
    const core: SegmentSpec[] = [
      {
        wpm: 145,
        text: 'For millions of years, microscopic cells evolved elaborate chemical defenses to detect and neutralize invading pathogens before damage spread.',
        pauseAfterSec: 1.0,
      },
      { wpm: 120, isMusic: true, text: '[Music]', pauseAfterSec: 14.0 },
      {
        wpm: 150,
        text: 'Macrophages patrol the tissue constantly, engulfing debris and releasing signaling cytokines that summon reinforcements from nearby lymph nodes.',
        pauseAfterSec: 1.0,
      },
    ];
    const built = buildSyntheticJson3(repeatSegments(core, 5), 404);
    fixtures.push({
      id: 'arch-documentary-music',
      source: 'archetype',
      archetype: 'documentary-music-interludes',
      title: 'Science Documentary With Musical Montage Bridges',
      channelName: 'Archetype Documentary',
      category: 'Education',
      durationSec: built.durationSec,
      isAutoGenerated: false,
      json3: built.json3,
    });
  }

  // 5. Multi-Speaker Podcast (alternating 120 WPM host and 225 WPM guest)
  {
    const core: SegmentSpec[] = [
      {
        wpm: 120,
        text: 'When you look back at writing the early graphics engine, what architectural trade-off surprised you the most over the following decade of hardware evolution?',
        pauseAfterSec: 0.7,
      },
      {
        wpm: 225,
        text: 'Honestly the biggest surprise was how memory bandwidth became far more precious than raw arithmetic instructions, so data layout and cache locality wound up dictating almost every design decision we made later on.',
        pauseAfterSec: 0.6,
      },
    ];
    const built = buildSyntheticJson3(repeatSegments(core, 7), 505);
    fixtures.push({
      id: 'arch-podcast-two-speakers',
      source: 'archetype',
      archetype: 'podcast-two-speakers',
      title: 'Two-Speaker Engineering Podcast (Slow Host / Fast Guest)',
      channelName: 'Archetype Podcast',
      category: 'People & Blogs',
      durationSec: built.durationSec,
      isAutoGenerated: true,
      json3: built.json3,
    });
  }

  // 6. Filler-Heavy Conversational Vlog (150 WPM with dense um/uh/you know/basically)
  {
    const core: SegmentSpec[] = [
      {
        wpm: 152,
        text: 'So yeah, um, basically when I started testing this setup, uh, you know, I mean it was kind of slow at first, literally like waiting around forever.',
        pauseAfterSec: 0.5,
      },
      {
        wpm: 158,
        text: 'Right so, uh, actually what fixed it was, um, sort of tightening the workflow and, you know, basically removing all the extra steps we were doing manually.',
        pauseAfterSec: 0.5,
      },
    ];
    const built = buildSyntheticJson3(repeatSegments(core, 8), 606);
    fixtures.push({
      id: 'arch-filler-heavy-vlog',
      source: 'archetype',
      archetype: 'filler-heavy-vlog',
      title: 'Conversational Vlog With Frequent Hesitation Fillers',
      channelName: 'Archetype Vlog',
      category: 'Entertainment',
      durationSec: built.durationSec,
      isAutoGenerated: true,
      json3: built.json3,
    });
  }

  // 7. Fast Tech Review (225-250 WPM rapid delivery)
  {
    const core: SegmentSpec[] = [
      {
        wpm: 235,
        text: 'Today we are breaking down a super fast runtime in just one hundred seconds, starting with zero-cost abstractions, deterministic memory management, and built-in compiler diagnostics that catch bugs before your code ever hits production.',
        pauseAfterSec: 0.4,
      },
      {
        wpm: 245,
        text: 'Unlike traditional toolchains that bolt on linters afterward, everything ships in one unified binary so teams move quickly without sacrificing runtime predictability or cross-platform portability.',
        pauseAfterSec: 0.4,
      },
    ];
    const built = buildSyntheticJson3(repeatSegments(core, 8), 707);
    fixtures.push({
      id: 'arch-fast-tech-review',
      source: 'archetype',
      archetype: 'fast-tech-review',
      title: 'Rapid-Fire Software & Hardware Explainer',
      channelName: 'Archetype Tech',
      category: 'Science & Technology',
      durationSec: built.durationSec,
      isAutoGenerated: true,
      json3: built.json3,
    });
  }

  // 8. ALL-CAPS Casual Commentary (must NOT trigger false technical density)
  {
    const core: SegmentSpec[] = [
      {
        wpm: 155,
        text: 'WELCOME BACK EVERYONE TODAY WE ARE CHECKING OUT SIMPLE EVERYDAY ITEMS FOR YOUR HOME AND KITCHEN THAT ACTUALLY WORK RELIABLY.',
        pauseAfterSec: 0.5,
      },
      {
        wpm: 160,
        text: 'NONE OF THESE ARE SPONSORED AND WE TESTED EVERY SINGLE ONE OF THEM OVER SEVERAL MONTHS BEFORE MAKING THIS LIST FOR YOU.',
        pauseAfterSec: 0.5,
      },
    ];
    const built = buildSyntheticJson3(repeatSegments(core, 8), 808);
    fixtures.push({
      id: 'arch-all-caps-casual',
      source: 'archetype',
      archetype: 'all-caps-casual',
      title: 'ALL-CAPS Casual Product Commentary',
      channelName: 'Archetype Casual',
      category: 'Entertainment',
      durationSec: built.durationSec,
      isAutoGenerated: false,
      json3: built.json3,
    });
  }

  // 9. Manual Phrase Captions (no word-level tOffsetMs + lingering 3-word cards)
  {
    const core: SegmentSpec[] = [
      {
        wpm: 155,
        text: 'Clinical trials should always report primary outcomes transparently before any secondary subgroup analysis is published in medical journals.',
        pauseAfterSec: 0.35,
      },
      {
        wpm: 155,
        text: 'Check the registry.',
        lingeringDurationSec: 5.8,
        pauseAfterSec: 0.3,
      },
      {
        wpm: 155,
        text: 'When negative results quietly disappear from the published record, clinicians overestimate treatment benefits and patients absorb real harm.',
        pauseAfterSec: 0.35,
      },
      {
        wpm: 155,
        text: 'Demand open data.',
        lingeringDurationSec: 6.6,
        pauseAfterSec: 0.3,
      },
    ];
    const built = buildManualPhraseJson3(repeatSegments(core, 5), 909);
    fixtures.push({
      id: 'arch-manual-phrase-captions',
      source: 'archetype',
      archetype: 'manual-phrase-captions',
      title: 'Human-Authored Phrase Captions & Lingering Cards',
      channelName: 'Archetype TED',
      category: 'Education',
      durationSec: built.durationSec,
      isAutoGenerated: false,
      json3: built.json3,
    });
  }

  // 10. Coding Tutorial (technical tokens + 2.2s-6.5s typing/thinking pauses)
  {
    const core: SegmentSpec[] = [
      {
        wpm: 142,
        text: 'Inside our useEffect hook we pass a cleanup function so stale async subscriptions never mutate unmounted component state.',
        pauseAfterSec: 3.4,
      },
      {
        wpm: 142,
        text: 'Notice how the dependency array triggers re-synchronization whenever userId or abortController changes across renders.',
        pauseAfterSec: 5.8,
      },
      {
        wpm: 142,
        text: 'If you omit the dependency array entirely, TypeScript compiles cleanly while React re-runs the effect on every single render.',
        pauseAfterSec: 2.5,
      },
    ];
    const built = buildSyntheticJson3(repeatSegments(core, 5), 1010);
    fixtures.push({
      id: 'arch-coding-tutorial',
      source: 'archetype',
      archetype: 'coding-tutorial',
      title: 'React Hooks Coding Tutorial with Typing Pauses',
      channelName: 'Archetype Code',
      category: 'Education',
      durationSec: built.durationSec,
      isAutoGenerated: true,
      json3: built.json3,
    });
  }

  // 11. Cooking Sparse Walkthrough (short 5-8 word cues + 10s-16s silent prep gaps)
  {
    const core: SegmentSpec[] = [
      {
        wpm: 150,
        text: 'Saute finely diced shallots in olive oil.',
        pauseAfterSec: 12.5,
      },
      {
        wpm: 150,
        text: 'Deglaze the pan with dry white wine.',
        pauseAfterSec: 15.0,
      },
      {
        wpm: 150,
        text: 'Simmer gently until the sauce coats your spoon.',
        pauseAfterSec: 10.5,
      },
      {
        wpm: 150,
        text: 'Fold in cold butter off the heat.',
        pauseAfterSec: 13.5,
      },
    ];
    const built = buildSyntheticJson3(repeatSegments(core, 4), 1111);
    fixtures.push({
      id: 'arch-cooking-sparse-walkthrough',
      source: 'archetype',
      archetype: 'cooking-sparse-walkthrough',
      title: 'Sparse Culinary Walkthrough with Silent Prep Gaps',
      channelName: 'Archetype Kitchen',
      category: 'Howto & Style',
      durationSec: built.durationSec,
      isAutoGenerated: true,
      json3: built.json3,
    });
  }

  // 12. Comedy Standup with [Laughter] and [Applause] SFX spans
  {
    const core: SegmentSpec[] = [
      {
        wpm: 165,
        text: 'Whenever someone asks me for directions in New York, I suddenly speak with complete authority even if I moved here last Tuesday.',
        pauseAfterSec: 0.3,
      },
      {
        wpm: 0,
        text: '[Laughter]',
        pauseAfterSec: 4.2,
        isMusic: true,
      },
      {
        wpm: 165,
        text: 'You just point down Seventh Avenue, tell them to walk three blocks past the scaffolding, and disappear into a bodega before they check their phone.',
        pauseAfterSec: 0.3,
      },
      {
        wpm: 0,
        text: '[Applause]',
        pauseAfterSec: 5.0,
        isMusic: true,
      },
    ];
    const built = buildSyntheticJson3(repeatSegments(core, 5), 1212);
    fixtures.push({
      id: 'arch-comedy-laughter-sfx',
      source: 'archetype',
      archetype: 'comedy-laughter-sfx',
      title: 'Standup Comedy Special with Laughter & Applause',
      channelName: 'Archetype Comedy',
      category: 'Comedy',
      durationSec: built.durationSec,
      isAutoGenerated: true,
      json3: built.json3,
    });
  }

  // 13. Slow Deliberate Lecture (85-95 WPM hitting the 2.25x ceiling)
  {
    const core: SegmentSpec[] = [
      {
        wpm: 88,
        text: 'Let us pause carefully and examine each boundary condition in this differential equation before substituting our initial values.',
        pauseAfterSec: 0.9,
      },
      {
        wpm: 92,
        text: 'Notice how the homogeneous solution decays exponentially while the particular term oscillates steadily at the driving frequency.',
        pauseAfterSec: 0.8,
      },
    ];
    const built = buildSyntheticJson3(repeatSegments(core, 6), 1313);
    fixtures.push({
      id: 'arch-slow-deliberate-lecture',
      source: 'archetype',
      archetype: 'slow-deliberate-lecture',
      title: 'Slow Deliberate University Lecture',
      channelName: 'Archetype Lecture',
      category: 'Education',
      durationSec: built.durationSec,
      isAutoGenerated: true,
      json3: built.json3,
    });
  }

  // 14. Video Essay with Music Bookends & Mid-roll (18s intro, mid-roll, 18s outro)
  {
    const body1: SegmentSpec[] = repeatSegments(
      [
        {
          wpm: 150,
          text: 'How can you cut a solid sphere into five pieces, rotate them through three-dimensional space, and reassemble two identical spheres of the exact same size.',
          pauseAfterSec: 0.4,
        },
        {
          wpm: 150,
          text: 'The answer relies on non-measurable sets and the axiom of choice, where classical intuition about geometric volume breaks down completely.',
          pauseAfterSec: 0.4,
        },
      ],
      3,
    );
    const body2: SegmentSpec[] = repeatSegments(
      [
        {
          wpm: 145,
          text: 'In everyday physics, matter is made of discrete atoms rather than infinite mathematical points, so Banach-Tarski never threatens conservation of mass.',
          pauseAfterSec: 0.4,
        },
        {
          wpm: 145,
          text: 'Still, paradoxes like this forced mathematicians to formalize measure theory and clarify which subsets of space can meaningfully possess a volume.',
          pauseAfterSec: 0.4,
        },
      ],
      3,
    );
    const segments: SegmentSpec[] = [
      { wpm: 0, text: '[Music]', pauseAfterSec: 18.0, isMusic: true },
      ...body1,
      { wpm: 0, text: '[Music]', pauseAfterSec: 16.0, isMusic: true },
      ...body2,
      { wpm: 0, text: '[Music]', pauseAfterSec: 18.0, isMusic: true },
    ];
    const built = buildManualPhraseJson3(segments, 1414, 0.5);
    fixtures.push({
      id: 'arch-video-essay-music-bookends',
      source: 'archetype',
      archetype: 'video-essay-music-bookends',
      title: 'Video Essay with Music Intro, Mid-Roll, and Outro',
      channelName: 'Archetype Essay',
      category: 'Science & Technology',
      durationSec: built.durationSec,
      isAutoGenerated: false,
      json3: built.json3,
    });
  }

  return fixtures;
}
