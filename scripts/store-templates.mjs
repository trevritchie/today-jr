function wrapStageDocument({ width, height, background, extraStyles, bodyHtml }) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body {
        width: ${width}px;
        height: ${height}px;
        overflow: hidden;
        background: ${background};
        color: #f1f1f1;
        font-family: "Roboto", "YouTube Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
        display: flex;
      }
      ${extraStyles}
    </style>
  </head>
  <body>
    ${bodyHtml}
  </body>
</html>`;
}

export function buildStoreShellHtml({ headline, subhead, bodyHtml, width, height }) {
  return wrapStageDocument({
    width,
    height,
    background: `
      radial-gradient(circle at 18% 12%, rgba(255, 0, 51, 0.16), transparent 45%),
      radial-gradient(circle at 86% 85%, rgba(62, 166, 255, 0.10), transparent 45%),
      #0f0f0f`,
    extraStyles: `
      body {
        flex-direction: column;
        align-items: center;
        justify-content: flex-start;
        padding: 18px 36px;
        gap: 12px;
      }
      .title-block {
        text-align: center;
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .title-block h1 {
        font-size: 24px;
        font-weight: 700;
        letter-spacing: -0.02em;
      }
      .title-block p {
        font-size: 14px;
        color: #aaaaaa;
      }
      .stage {
        display: flex;
        align-items: flex-start;
        justify-content: center;
        width: 100%;
        height: 696px;
      }
      .popup-frame {
        border-radius: 14px;
        overflow: hidden;
        border: 1px solid rgba(255, 255, 255, 0.14);
        box-shadow: 0 28px 70px rgba(0, 0, 0, 0.72);
        background: #0f0f0f;
      }
      .popup-frame.light {
        border-color: rgba(0, 0, 0, 0.14);
        background: #ffffff;
      }
      .popup-frame iframe {
        display: block;
        border: none;
        width: 356px;
        height: 690px;
        overflow: hidden;
      }
      .options-frame {
        border-radius: 14px;
        overflow: hidden;
        border: 1px solid rgba(255, 255, 255, 0.14);
        box-shadow: 0 28px 70px rgba(0, 0, 0, 0.72);
        background: #0f0f0f;
      }
      .options-frame iframe {
        display: block;
        border: none;
        width: 880px;
        height: 656px;
        overflow: hidden;
      }
      .presets-closeup-frame {
        border-radius: 14px;
        overflow: hidden;
        border: 1px solid rgba(255, 255, 255, 0.14);
        box-shadow: 0 28px 70px rgba(0, 0, 0, 0.72);
        background: #0f0f0f;
        zoom: 1.68;
      }
      .presets-closeup-frame iframe {
        display: block;
        border: none;
        width: 356px;
        height: 344px;
        overflow: hidden;
      }`,
    bodyHtml: `
      <div class="title-block">
        <h1>${headline}</h1>
        <p>${subhead}</p>
      </div>
      <div class="stage">${bodyHtml}</div>`,
  });
}

export function buildPlayerStageHtml() {
  return wrapStageDocument({
    width: 1280,
    height: 800,
    background: `
      radial-gradient(circle at 20% 15%, rgba(255, 0, 51, 0.16), transparent 45%),
      radial-gradient(circle at 82% 85%, rgba(62, 166, 255, 0.10), transparent 45%),
      #0f0f0f`,
    extraStyles: `
      body {
        flex-direction: column;
        align-items: center;
        justify-content: center;
        padding: 36px 48px;
        gap: 24px;
      }
      .title-block { text-align: center; display: flex; flex-direction: column; gap: 6px; }
      .title-block h1 { font-size: 30px; font-weight: 700; letter-spacing: -0.02em; }
      .title-block p { font-size: 15px; color: #aaaaaa; }
      #movie_player {
        position: relative;
        width: 960px;
        height: 540px;
        border-radius: 14px;
        overflow: hidden;
        background:
          radial-gradient(circle at 32% 38%, rgba(255, 0, 51, 0.14), transparent 55%),
          radial-gradient(circle at 75% 28%, rgba(62, 166, 255, 0.10), transparent 50%),
          linear-gradient(160deg, #1b1c22 0%, #101014 100%);
        border: 1px solid rgba(255, 255, 255, 0.12);
        box-shadow: 0 28px 70px rgba(0, 0, 0, 0.72);
      }
      .fake-caption {
        position: absolute;
        bottom: 72px;
        left: 96px;
        background: rgba(8, 8, 8, 0.80);
        color: #fff;
        padding: 8px 14px;
        border-radius: 6px;
        font-size: 17px;
      }
      .ytp-chrome-bottom {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        height: 54px;
        padding: 0 14px 6px;
        background: linear-gradient(transparent, rgba(0, 0, 0, 0.88));
        display: flex;
        flex-direction: column;
        justify-content: flex-end;
      }
      .ytp-progress-bar { width: 100%; height: 3px; background: rgba(255, 255, 255, 0.25); margin-bottom: 8px; }
      .ytp-play-progress { width: 42%; height: 100%; background: #ff0033; }
      .ytp-chrome-controls { height: 38px; display: flex; align-items: center; justify-content: space-between; }
      .ytp-left-controls { display: flex; align-items: center; gap: 16px; color: #f1f1f1; font-size: 13px; }
      .ytp-right-controls { display: flex; align-items: center; height: 100%; gap: 6px; }
      .ytp-button { width: 34px; height: 34px; border: none; background: transparent; color: #f1f1f1; font-size: 13px; }`,
    bodyHtml: `
      <div class="title-block">
        <h1>Every speaker at your ideal pace</h1>
        <p>Compact player-bar pill with quick controls, presets, and scroll-wheel +/-5 wpm nudges</p>
      </div>
      <div id="movie_player">
        <div class="fake-caption">"...and notice how consistent the pacing stays across speakers..."</div>
        <div class="ytp-chrome-bottom">
          <div class="ytp-progress-bar"><div class="ytp-play-progress"></div></div>
          <div class="ytp-chrome-controls">
            <div class="ytp-left-controls">
              <span>▶</span>
              <span>🔊</span>
              <span>4:18 / 14:22</span>
            </div>
            <div class="ytp-right-controls">
              <button type="button" class="ytp-button">CC</button>
              <button type="button" class="ytp-button">⚙</button>
              <button type="button" class="ytp-button">⛶</button>
            </div>
          </div>
        </div>
      </div>
      <script src="/pill-preview.js"></script>`,
  });
}

export function buildSmallPromoHtml() {
  return wrapStageDocument({
    width: 440,
    height: 280,
    background: `
      radial-gradient(circle at 22% 24%, rgba(255, 0, 51, 0.24), transparent 55%),
      radial-gradient(circle at 85% 80%, rgba(255, 26, 94, 0.14), transparent 50%),
      #0f0f0f`,
    extraStyles: `
      body {
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 14px;
        padding: 24px;
        text-align: center;
      }
      img { width: 64px; height: 64px; border-radius: 14px; box-shadow: 0 12px 28px rgba(0,0,0,0.6); }
      h1 { font-size: 28px; font-weight: 700; letter-spacing: -0.02em; }
      p { font-size: 14px; color: #aaaaaa; }
      .pill {
        padding: 5px 12px;
        border-radius: 999px;
        background: rgba(255, 0, 51, 0.16);
        border: 1px solid rgba(255, 0, 51, 0.42);
        color: #ff708a;
        font-size: 12px;
        font-weight: 600;
      }`,
    bodyHtml: `
      <img src="/icons/icon-128.png" alt="Today Jr!" />
      <div>
        <h1>Today Jr!</h1>
        <p>YouTube WPM Speed Control</p>
      </div>
      <div class="pill">190 WPM Research Sweet Spot</div>`,
  });
}

export function buildMarqueePromoHtml() {
  return wrapStageDocument({
    width: 1400,
    height: 560,
    background: `
      radial-gradient(circle at 18% 50%, rgba(255, 0, 51, 0.22), transparent 48%),
      radial-gradient(circle at 82% 20%, rgba(62, 166, 255, 0.12), transparent 45%),
      #0f0f0f`,
    extraStyles: `
      body {
        align-items: center;
        justify-content: space-between;
        padding: 48px 84px;
        gap: 48px;
      }
      .copy { max-width: 640px; display: flex; flex-direction: column; gap: 18px; }
      .brand { display: flex; align-items: center; gap: 16px; }
      .brand img { width: 56px; height: 56px; border-radius: 12px; }
      .brand span { font-size: 26px; font-weight: 700; }
      h1 { font-size: 46px; font-weight: 700; letter-spacing: -0.025em; line-height: 1.12; }
      p { font-size: 18px; color: #aaaaaa; line-height: 1.5; }
      .tags { display: flex; gap: 10px; flex-wrap: wrap; }
      .tags span {
        padding: 6px 14px;
        border-radius: 999px;
        background: #181818;
        border: 1px solid rgba(255, 255, 255, 0.14);
        font-size: 13px;
        color: #f1f1f1;
      }
      .preview {
        border-radius: 16px;
        overflow: hidden;
        border: 1px solid rgba(255, 255, 255, 0.16);
        box-shadow: 0 28px 70px rgba(0, 0, 0, 0.78);
        flex-shrink: 0;
      }
      .preview iframe { width: 356px; height: 536px; border: none; display: block; overflow: hidden; }`,
    bodyHtml: `
      <div class="copy">
        <div class="brand">
          <img src="/icons/icon-128.png" alt="Today Jr!" />
          <span>Today Jr!</span>
        </div>
        <h1>Cruise control for YouTube speech.</h1>
        <p>
          Set your target Words Per Minute once. Automatically speed up slow talkers, tame rapid ones,
          skip dead air, and leave music at 1.0x.
        </p>
        <div class="tags">
          <span>190 WPM Default</span>
          <span>Skip Dead Air</span>
          <span>Per-Channel Controls</span>
          <span>100% Local</span>
        </div>
      </div>
      <div class="preview">
        <iframe src="/popup/popup.html?mock=dark"></iframe>
      </div>`,
  });
}

export function buildChromeMockScript(initialSettings, telemetry, stats) {
  return `
    (() => {
      const stored = ${JSON.stringify(initialSettings)};
      const telemetry = ${JSON.stringify(telemetry)};
      const stats = ${JSON.stringify(stats)};
      window.chrome = {
        storage: {
          sync: { get: async () => ({ todayJrSettings: stored }), set: async () => {} },
          local: {
            get: async () => ({
              todayJrChannelRules: {
                schemaVersion: 2,
                channelOverrides: stored.channelOverrides || [],
                ignoredChannels: stored.ignoredChannels || [],
              },
              todayJrStats: stats,
            }),
            set: async () => {},
          },
          onChanged: { addListener: () => {}, removeListener: () => {} },
        },
        tabs: {
          query: async () => [{ id: 1, url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }],
          sendMessage: async () => ({ telemetry, settings: stored }),
        },
        commands: {
          getAll: async () => [
            { name: 'toggle-enabled', shortcut: 'Alt+Shift+J' },
            { name: 'increase-wpm', shortcut: 'Alt+Shift+Up' },
            { name: 'decrease-wpm', shortcut: 'Alt+Shift+Down' },
            { name: 'slow-recap', shortcut: 'Alt+Shift+Left' },
          ],
        },
        runtime: { sendMessage: async () => ({ ok: true }) },
        permissions: {
          getAll: async () => ({
            origins: ['https://www.youtube.com/*', 'https://*.ted.com/*'],
          }),
        },
      };
    })();
  `;
}

export function buildLiveYouTubeStageHtml() {
  return wrapStageDocument({
    width: 1280,
    height: 800,
    extraStyles: `
      body {
        flex-direction: column;
        align-items: stretch;
        justify-content: flex-start;
      }
      .live-header {
        height: 80px;
        padding: 0 36px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        border-bottom: 1px solid rgba(255, 255, 255, 0.1);
        background: linear-gradient(180deg, #161616 0%, #0f0f0f 100%);
      }
      .live-header h1 {
        font-size: 22px;
        font-weight: 700;
        letter-spacing: -0.02em;
      }
      .live-header p {
        font-size: 14px;
        color: #aaaaaa;
        margin-top: 2px;
      }
      .live-shot {
        display: block;
        width: 1280px;
        height: 720px;
        object-fit: cover;
        object-position: center;
      }`,
    bodyHtml: `
      <div class="live-header">
        <div>
          <h1>Instant controls right inside the YouTube player</h1>
          <p>Real-time WPM pacing, presets, speed limits, and time-left readout in the video bar</p>
        </div>
      </div>
      <img class="live-shot" src="/live-youtube-preview.jpg" alt="Today Jr! live on YouTube" />`,
  });
}

export function buildStorePages() {
  return {
    '/stage-presets.html': buildStoreShellHtml({
      headline: '190 WPM default, backed by comprehension research',
      subhead:
        'Start at the 190 WPM sweet spot or pick Relaxed (155), Study (190), Brisk (235), or Rapid (270)',
      bodyHtml:
        '<div class="presets-closeup-frame"><iframe src="/popup/popup.html?mock=dark"></iframe></div>',
      width: 1280,
      height: 800,
    }),
    '/stage-player.html': buildPlayerStageHtml(),
    '/stage-live-youtube.html': buildLiveYouTubeStageHtml(),
    '/stage-popup-dark.html': buildStoreShellHtml({
      headline: 'Fit to Time, Slow-Mo Recap & Live Search',
      subhead:
        'Finish by a target time, replay the last 5s with caption peek, or search spoken words',
      bodyHtml:
        '<div class="popup-frame"><iframe src="/popup/popup.html?mock=dark&fit=1"></iframe></div>',
      width: 1280,
      height: 800,
    }),
    '/stage-popup-light.html': buildStoreShellHtml({
      headline: 'Matches YouTube Dark & Light mode',
      subhead: 'Automatically adapts to your active YouTube theme and system preference',
      bodyHtml:
        '<div class="popup-frame light"><iframe src="/popup/popup.html?mock=light"></iframe></div>',
      width: 1280,
      height: 800,
    }),
    '/stage-channel.html': buildStoreShellHtml({
      headline: 'Per-channel rules, dead-air skipping & Fit to Time',
      subhead:
        'Customize speed per creator, skip silent gaps without clipping speech, or finish by a target time',
      bodyHtml:
        '<div class="popup-frame"><iframe src="/popup/popup.html?mock=custom"></iframe></div>',
      width: 1280,
      height: 800,
    }),
    '/stage-options.html': buildStoreShellHtml({
      headline: 'Smart Pacing, Category Rules & Any HTML5 Video',
      subhead:
        'Ease on dense technical speech, auto-pause Music at 1.0x, and enable on any captioned site',
      bodyHtml:
        '<div class="options-frame"><iframe src="/options/options.html?mock=options"></iframe></div>',
      width: 1280,
      height: 800,
    }),
    '/promo-small.html': buildSmallPromoHtml(),
    '/promo-marquee.html': buildMarqueePromoHtml(),
  };
}
