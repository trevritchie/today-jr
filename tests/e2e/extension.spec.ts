import { expect, test } from '@playwright/test';
import { closeExtensionContext, launchExtensionContext, routeMockYouTube } from './helpers';

test('loads unpacked MV3 extension, adapts speed, preserves SPA pill dismissal, and resets manual override', async () => {
  const { context, userDataDir, extensionId } = await launchExtensionContext();
  try {
    await routeMockYouTube(context);
    // 1. Verify onboarding welcome page opens on fresh install
    await expect
      .poll(
        () =>
          context
            .pages()
            .some((p) =>
              p.url().includes(`chrome-extension://${extensionId}/welcome/welcome.html`),
            ),
        { timeout: 10000 },
      )
      .toBe(true);

    // 2. Open mock YouTube watch page
    const watchPage = await context.newPage();
    const pageErrors: string[] = [];
    watchPage.on('pageerror', (err) => pageErrors.push(err.message));

    await watchPage.goto('https://www.youtube.com/watch?v=TEST_VID_001', {
      waitUntil: 'domcontentloaded',
    });

    // 3. Player pill mounts, inline time-left is off by default, and playbackRate rises > 1.15x
    const pillHost = watchPage.locator('#today-jr-player-pill');
    await expect(pillHost).toBeVisible({ timeout: 10000 });
    await expect(watchPage.locator('#today-jr-time-eta')).toHaveCount(0);

    await expect
      .poll(
        async () =>
          watchPage.evaluate(() => {
            const v = document.querySelector('video.html5-main-video') as HTMLVideoElement | null;
            return v ? v.playbackRate : 1.0;
          }),
        { timeout: 8000 },
      )
      .toBeGreaterThan(1.15);

    // 4. Wheel scroll on pill adjusts WPM by +5 and shows concise toast
    await watchPage.evaluate(() => {
      const sr = document.getElementById('today-jr-player-pill')?.shadowRoot;
      const btn = sr?.querySelector('.tj-pill');
      btn?.dispatchEvent(
        new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }),
      );
    });
    await expect
      .poll(
        async () =>
          watchPage.evaluate(() => {
            const sr = document.getElementById('today-jr-player-pill')?.shadowRoot;
            return sr?.querySelector('.tj-toast')?.textContent?.trim() ?? '';
          }),
        { timeout: 5000 },
      )
      .toBe('+5 wpm');

    // 5. Open popover, navigate SPA away -> Home -> back -> verify single-click open & Escape work
    await watchPage.evaluate(() => {
      const sr = document.getElementById('today-jr-player-pill')?.shadowRoot;
      (sr?.querySelector('.tj-pill') as HTMLElement | null)?.click();
    });
    await expect
      .poll(() =>
        watchPage.evaluate(
          () =>
            document
              .getElementById('today-jr-player-pill')
              ?.shadowRoot?.querySelector('.tj-popover')
              ?.getAttribute('data-open') ?? '',
        ),
      )
      .toBe('true');

    // Popover forecast strip renders live remaining time and finish clock
    await expect
      .poll(() =>
        watchPage.evaluate(() => {
          const sr = document.getElementById('today-jr-player-pill')?.shadowRoot;
          const el = sr?.querySelector('.tj-pop-forecast') as HTMLElement | null;
          return el && !el.hidden ? (el.textContent ?? '') : '';
        }),
      )
      .toContain('Ends');

    await watchPage.evaluate(() => {
      history.pushState({}, '', '/');
      document.dispatchEvent(new Event('yt-navigate-finish'));
    });
    await expect(pillHost).toHaveCount(0, { timeout: 5000 });

    await watchPage.evaluate(() => {
      history.pushState({}, '', '/watch?v=TEST_VID_001');
      document.dispatchEvent(new Event('yt-navigate-finish'));
    });
    await expect(pillHost).toBeVisible({ timeout: 5000 });

    // Single click must reopen popover immediately and Escape must close it
    await watchPage.evaluate(() => {
      const sr = document.getElementById('today-jr-player-pill')?.shadowRoot;
      (sr?.querySelector('.tj-pill') as HTMLElement | null)?.click();
    });
    await expect
      .poll(() =>
        watchPage.evaluate(
          () =>
            document
              .getElementById('today-jr-player-pill')
              ?.shadowRoot?.querySelector('.tj-popover')
              ?.getAttribute('data-open') ?? '',
        ),
      )
      .toBe('true');

    // Popover forecast strip renders live remaining time and finish clock
    await expect
      .poll(() =>
        watchPage.evaluate(() => {
          const sr = document.getElementById('today-jr-player-pill')?.shadowRoot;
          const el = sr?.querySelector('.tj-pop-forecast') as HTMLElement | null;
          return el && !el.hidden ? (el.textContent ?? '') : '';
        }),
      )
      .toContain('Ends');

    // Trigger Slow-Mo Recap inside the popover, verify rewind + 1.0x state + Recap Caption Peek, then resume past returnAtSec
    await watchPage.evaluate(() => {
      const v = document.querySelector('video.html5-main-video') as HTMLVideoElement | null;
      if (v) v.currentTime = 7.0;
      const sr = document.getElementById('today-jr-player-pill')?.shadowRoot;
      (sr?.querySelector('.tj-recap-btn') as HTMLElement | null)?.click();
    });
    await expect
      .poll(async () =>
        watchPage.evaluate(() => {
          const v = document.querySelector('video.html5-main-video') as HTMLVideoElement | null;
          const sr = document.getElementById('today-jr-player-pill')?.shadowRoot;
          const peekEl = sr?.querySelector('.tj-recap-peek') as HTMLElement | null;
          return {
            state: sr?.querySelector('.tj-pill')?.getAttribute('data-state') ?? '',
            rate: v ? v.playbackRate : 0,
            time: v ? v.currentTime : 99,
            peekVisible: Boolean(peekEl && !peekEl.hidden),
            peekText: peekEl?.textContent ?? '',
          };
        }),
      )
      .toMatchObject({ state: 'manual', rate: 1, peekVisible: true });
    const recapSnapshot = await watchPage.evaluate(() => {
      const v = document.querySelector('video.html5-main-video') as HTMLVideoElement | null;
      const sr = document.getElementById('today-jr-player-pill')?.shadowRoot;
      return {
        time: v ? v.currentTime : 99,
        peekText: sr?.querySelector('.tj-recap-peek-quote')?.textContent ?? '',
      };
    });
    expect(recapSnapshot.time).toBeLessThan(4.5);
    expect(recapSnapshot.peekText).toContain('speaker talks slowly');

    await watchPage.evaluate(() => {
      const v = document.querySelector('video.html5-main-video') as HTMLVideoElement | null;
      if (v) v.currentTime = 8.2;
    });
    await expect
      .poll(
        async () =>
          watchPage.evaluate(() => {
            const v = document.querySelector('video.html5-main-video') as HTMLVideoElement | null;
            const sr = document.getElementById('today-jr-player-pill')?.shadowRoot;
            const peekEl = sr?.querySelector('.tj-recap-peek') as HTMLElement | null;
            return {
              rate: v ? v.playbackRate : 1.0,
              peekHidden: peekEl ? peekEl.hidden : true,
            };
          }),
        { timeout: 5000 },
      )
      .toMatchObject({ peekHidden: true });
    const resumedRate = await watchPage.evaluate(() => {
      const v = document.querySelector('video.html5-main-video') as HTMLVideoElement | null;
      return v ? v.playbackRate : 1.0;
    });
    expect(resumedRate).toBeGreaterThan(1.15);

    // Search transcript in popover for "demonstration" -> verify match & timestamp -> jump
    await watchPage.evaluate(() => {
      const sr = document.getElementById('today-jr-player-pill')?.shadowRoot;
      (sr?.querySelector('.tj-search-toggle-btn') as HTMLElement | null)?.click();
      const input = sr?.querySelector(
        '.tj-search-panel input[type="search"]',
      ) as HTMLInputElement | null;
      if (input) {
        input.value = 'demonstration';
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    await expect
      .poll(() =>
        watchPage.evaluate(() => {
          const sr = document.getElementById('today-jr-player-pill')?.shadowRoot;
          return {
            count: sr?.querySelector('.tj-search-count')?.textContent?.trim() ?? '',
            time: sr?.querySelector('.tj-hit-time')?.textContent?.trim() ?? '',
            mark: sr?.querySelector('.tj-hit-mark')?.textContent?.trim() ?? '',
          };
        }),
      )
      .toEqual({ count: '1', time: '0:10', mark: 'demonstration' });

    await watchPage.evaluate(() => {
      const sr = document.getElementById('today-jr-player-pill')?.shadowRoot;
      (sr?.querySelector('.tj-search-hit') as HTMLElement | null)?.click();
    });
    await expect
      .poll(() =>
        watchPage.evaluate(() => {
          const v = document.querySelector('video.html5-main-video') as HTMLVideoElement | null;
          return v ? v.currentTime : 0;
        }),
      )
      .toBeGreaterThanOrEqual(10.3);

    // Fit-to-Time inside popover sets temporary per-video WPM without mutating saved WPM, then clears cleanly
    await watchPage.evaluate(() => {
      const v = document.querySelector('video.html5-main-video') as HTMLVideoElement | null;
      if (v) v.currentTime = 1.0;
      const sr = document.getElementById('today-jr-player-pill')?.shadowRoot;
      (sr?.querySelector('.tj-fit-toggle-btn') as HTMLElement | null)?.click();
      const input = sr?.querySelector('.tj-fit-panel .tj-text-input') as HTMLInputElement | null;
      const btn = sr?.querySelector('.tj-fit-panel .tj-apply-btn') as HTMLElement | null;
      if (input) input.value = '6s';
      btn?.click();
    });
    await expect
      .poll(() =>
        watchPage.evaluate(() => {
          const sr = document.getElementById('today-jr-player-pill')?.shadowRoot;
          const chip = sr?.querySelector('.tj-fit-active-chip') as HTMLElement | null;
          return chip && !chip.hidden ? (chip.textContent ?? '') : '';
        }),
      )
      .toContain('Fit ·');

    await watchPage.evaluate(() => {
      const sr = document.getElementById('today-jr-player-pill')?.shadowRoot;
      (sr?.querySelector('.tj-fit-active-chip') as HTMLElement | null)?.click();
    });
    await expect
      .poll(() =>
        watchPage.evaluate(() => {
          const sr = document.getElementById('today-jr-player-pill')?.shadowRoot;
          return sr?.querySelector('.tj-wpm')?.textContent?.trim() ?? '';
        }),
      )
      .toBe('195 wpm');

    await watchPage.evaluate(() => {
      const v = document.querySelector('video.html5-main-video') as HTMLVideoElement | null;
      if (v) v.currentTime = 1.0;
    });

    await watchPage.keyboard.press('Escape');
    await expect
      .poll(() =>
        watchPage.evaluate(
          () =>
            document
              .getElementById('today-jr-player-pill')
              ?.shadowRoot?.querySelector('.tj-popover')
              ?.getAttribute('data-open') ?? '',
        ),
      )
      .toBe('false');

    // 6. Open popup, verify registered commands & updated WPM, then test channel Off
    const popupPage = await context.newPage();
    const popupErrors: string[] = [];
    popupPage.on('pageerror', (err) => popupErrors.push(err.message));
    await popupPage.goto(`chrome-extension://${extensionId}/popup/popup.html`, {
      waitUntil: 'domcontentloaded',
    });

    await expect(popupPage.locator('#targetWpmNumber')).toHaveText('195', { timeout: 5000 });

    const commandShortcuts = await popupPage.evaluate(async () => {
      const cmds = await chrome.commands.getAll();
      return Object.fromEntries(cmds.map((c) => [c.name, c.shortcut]));
    });
    expect(commandShortcuts['toggle-enabled']).toBe('Alt+Shift+J');
    expect(commandShortcuts['increase-wpm']).toMatch(/^Alt\+Shift\+Up/);
    expect(commandShortcuts['decrease-wpm']).toMatch(/^Alt\+Shift\+Down/);
    expect(commandShortcuts['slow-recap']).toMatch(/^Alt\+Shift\+Left/);

    // Poll until >= 1.2s of saved time has accumulated while playing, then pause to flush
    await expect
      .poll(
        async () =>
          popupPage.evaluate(async () => {
            const [obj, tabs] = await Promise.all([
              chrome.storage.local.get('todayJrStats'),
              chrome.tabs.query({ url: 'https://www.youtube.com/*' }),
            ]);
            const stored =
              (obj.todayJrStats as { totalSavedSec?: number } | undefined)?.totalSavedSec ?? 0;
            const ytId = tabs[0]?.id;
            if (typeof ytId !== 'number') return stored;
            const res = (await chrome.tabs.sendMessage(ytId, { type: 'TJ_GET_TELEMETRY' })) as
              { telemetry?: { unsavedDeltaSec?: number } } | undefined;
            return stored + (res?.telemetry?.unsavedDeltaSec ?? 0);
          }),
        { timeout: 10000 },
      )
      .toBeGreaterThanOrEqual(1.2);

    await watchPage.evaluate(() => {
      const v = document.querySelector('video.html5-main-video') as HTMLVideoElement | null;
      v?.pause();
    });

    await expect
      .poll(
        async () =>
          popupPage.evaluate(async () => {
            const obj = await chrome.storage.local.get('todayJrStats');
            const stats = obj.todayJrStats as { totalSavedSec?: number } | undefined;
            return stats?.totalSavedSec ?? 0;
          }),
        { timeout: 6000 },
      )
      .toBeGreaterThanOrEqual(1);

    await watchPage.evaluate(() => {
      const v = document.querySelector('video.html5-main-video') as HTMLVideoElement | null;
      void v?.play().catch(() => {});
    });

    await expect(popupPage.locator('#statAllTimeVal')).not.toHaveText('0s');
    await expect(popupPage.locator('#resetStatsBtn')).toBeVisible();

    const ytForecast = await popupPage.evaluate(async () => {
      const tabs = await chrome.tabs.query({ url: 'https://www.youtube.com/*' });
      const ytId = tabs[0]?.id;
      if (typeof ytId !== 'number') return null;
      const res = (await chrome.tabs.sendMessage(ytId, { type: 'TJ_GET_TELEMETRY' })) as
        | {
            telemetry?: {
              forecast?: { rawRemainingSec: number; predictedRemainingWallSec: number };
            };
          }
        | undefined;
      return res?.telemetry?.forecast ?? null;
    });
    expect(ytForecast).not.toBeNull();
    if (ytForecast) {
      expect(ytForecast.predictedRemainingWallSec).toBeLessThan(ytForecast.rawRemainingSec);
    }

    // Opt-in to inline player timestamp ETA -> mounts cleanly inside .ytp-time-contents, opt-out removes cleanly
    await popupPage.locator('#showPlayerTimeLeftCheck').check();
    await expect(
      watchPage.locator('#movie_player .ytp-time-contents > #today-jr-time-eta'),
    ).toContainText('left', {
      timeout: 5000,
    });
    await popupPage.locator('#showPlayerTimeLeftCheck').uncheck();
    await expect(watchPage.locator('#today-jr-time-eta')).toHaveCount(0, { timeout: 5000 });

    // Two-click inline stats reset clears todayJrStats back to zero
    await popupPage.locator('#resetStatsBtn').click();
    await expect(popupPage.locator('#resetStatsBtn')).toHaveAttribute('data-confirming', 'true');
    await popupPage.locator('#resetStatsBtn').click();
    await expect(popupPage.locator('#statAllTimeVal')).toHaveText('0s', { timeout: 5000 });
    await expect(popupPage.locator('#resetStatsBtn')).toBeHidden();

    await popupPage.evaluate(async () => {
      const localObj = await chrome.storage.local.get('todayJrChannelRules');
      const existing = (localObj.todayJrChannelRules as Record<string, unknown>) || {};
      await chrome.storage.local.set({
        todayJrChannelRules: {
          ...existing,
          schemaVersion: 2,
          ignoredChannels: [{ id: 'UC_E2E_CHANNEL', name: 'E2E Professor', updatedAt: Date.now() }],
        },
      });
    });

    await expect
      .poll(
        async () =>
          watchPage.evaluate(() => {
            const v = document.querySelector('video.html5-main-video') as HTMLVideoElement | null;
            return v ? v.playbackRate : 0;
          }),
        { timeout: 5000 },
      )
      .toBeCloseTo(1.0, 2);

    // 7. Restore channel to global, trigger manual override (1.75x), then turn Today Jr! Off -> 1.0x
    await popupPage.evaluate(async () => {
      await chrome.storage.local.set({
        todayJrChannelRules: {
          schemaVersion: 2,
          ignoredChannels: [],
          channelOverrides: [],
        },
      });
    });

    await expect
      .poll(
        async () =>
          watchPage.evaluate(() => {
            const v = document.querySelector('video.html5-main-video') as HTMLVideoElement | null;
            return v ? v.playbackRate : 1.0;
          }),
        { timeout: 5000 },
      )
      .toBeGreaterThan(1.15);

    await watchPage.evaluate(() => {
      const v = document.querySelector('video.html5-main-video') as HTMLVideoElement | null;
      if (v) {
        v.playbackRate = 1.75;
        v.dispatchEvent(new Event('ratechange'));
      }
    });

    await expect
      .poll(() =>
        watchPage.evaluate(
          () =>
            document
              .getElementById('today-jr-player-pill')
              ?.shadowRoot?.querySelector('.tj-pill')
              ?.getAttribute('data-state') ?? '',
        ),
      )
      .toBe('manual');

    await popupPage.evaluate(async () => {
      const syncObj = await chrome.storage.sync.get('todayJrSettings');
      const current = (syncObj.todayJrSettings as Record<string, unknown>) || {};
      await chrome.storage.sync.set({
        todayJrSettings: { ...current, enabled: false },
      });
    });

    await expect
      .poll(
        async () =>
          watchPage.evaluate(() => {
            const v = document.querySelector('video.html5-main-video') as HTMLVideoElement | null;
            return v ? v.playbackRate : 0;
          }),
        { timeout: 5000 },
      )
      .toBeCloseTo(1.0, 2);

    expect(pageErrors).toEqual([]);
    expect(popupErrors).toEqual([]);
  } finally {
    await closeExtensionContext(context, userDataDir);
  }
});

test('popup Fit-to-Time and Transcript Search drive live active YouTube playback', async () => {
  const { context, userDataDir, extensionId } = await launchExtensionContext();
  try {
    await routeMockYouTube(context);

    const watchPage = await context.newPage();
    await watchPage.goto('https://www.youtube.com/watch?v=TEST_VID_001', {
      waitUntil: 'domcontentloaded',
    });
    await expect(watchPage.locator('#today-jr-player-pill')).toBeVisible({ timeout: 10000 });
    await expect
      .poll(
        async () =>
          watchPage.evaluate(() => {
            const v = document.querySelector('video.html5-main-video') as HTMLVideoElement | null;
            return v ? v.playbackRate : 1.0;
          }),
        { timeout: 8000 },
      )
      .toBeGreaterThan(1.15);

    await watchPage.evaluate(() => {
      const v = document.querySelector('video.html5-main-video') as HTMLVideoElement | null;
      if (v) v.currentTime = 1.0;
    });

    const popupPage = await context.newPage();
    const popupErrors: string[] = [];
    popupPage.on('pageerror', (err) => popupErrors.push(err.message));

    await popupPage.addInitScript(() => {
      const origQuery = chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.query = ((
        queryInfo: chrome.tabs.QueryInfo,
        callback?: (result: chrome.tabs.Tab[]) => void,
      ) => {
        const effectiveQuery =
          queryInfo && queryInfo.active && queryInfo.currentWindow
            ? { url: 'https://www.youtube.com/*' }
            : queryInfo;
        return callback ? origQuery(effectiveQuery, callback) : origQuery(effectiveQuery);
      }) as typeof chrome.tabs.query;
    });

    await popupPage.goto(`chrome-extension://${extensionId}/popup/popup.html`, {
      waitUntil: 'domcontentloaded',
    });

    await expect(popupPage.locator('#liveToolsBar')).toBeVisible({ timeout: 5000 });

    await popupPage.locator('#toggleFitPanelBtn').click();
    await popupPage.locator('#popupFitInput').fill('6s');
    await popupPage.locator('#popupFitForm').dispatchEvent('submit');

    await expect(popupPage.locator('#clearFitBtn')).toBeVisible({ timeout: 5000 });
    await expect(popupPage.locator('#clearFitBtn')).toContainText('Fit ·');

    await popupPage.locator('#clearFitBtn').click();
    await expect(popupPage.locator('#clearFitBtn')).toBeHidden({ timeout: 5000 });
    await expect(popupPage.locator('#targetWpmNumber')).toHaveText('190', { timeout: 5000 });

    await popupPage.locator('#toggleSearchPanelBtn').click();
    await popupPage.locator('#popupSearchInput').fill('demonstration');
    await expect(popupPage.locator('#popupSearchCount')).toHaveText('1', { timeout: 5000 });
    await expect(popupPage.locator('#popupSearchResults .popup-hit-time')).toHaveText('0:10');

    await popupPage.locator('#popupSearchResults .popup-search-hit').click();
    await expect
      .poll(() =>
        watchPage.evaluate(() => {
          const v = document.querySelector('video.html5-main-video') as HTMLVideoElement | null;
          return v ? v.currentTime : 0;
        }),
      )
      .toBeGreaterThanOrEqual(10.3);

    expect(popupErrors).toEqual([]);
  } finally {
    await closeExtensionContext(context, userDataDir);
  }
});
