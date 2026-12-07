import { describe, expect, it } from 'vitest';
import {
  getEmbedVideoId,
  getWatchVideoId,
  isEditableEventTarget,
  isYouTubeEmbedPage,
} from '../src/content/youtube-dom';

describe('youtube-dom watch and embed URL detection', () => {
  it('identifies watch pages, standard embeds, and playlist embeds cleanly', () => {
    expect(isYouTubeEmbedPage('/embed/dQw4w9WgXcQ')).toBe(true);
    expect(isYouTubeEmbedPage('/embed/videoseries')).toBe(true);
    expect(isYouTubeEmbedPage('/watch')).toBe(false);
    expect(isYouTubeEmbedPage('/shorts/abc')).toBe(false);

    expect(getEmbedVideoId('/embed/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(getEmbedVideoId('/embed/TEST_VID_001/extra')).toBe('TEST_VID_001');
    expect(getEmbedVideoId('/embed/videoseries')).toBeNull();
    expect(getEmbedVideoId('/embed/')).toBeNull();
    expect(getEmbedVideoId('/watch')).toBeNull();

    expect(getWatchVideoId('/watch', '?v=abc123&t=42s')).toBe('abc123');
    expect(getWatchVideoId('/embed/EMBED_99', '?si=tracking')).toBe('EMBED_99');
    expect(getWatchVideoId('/embed/videoseries', '?list=PL123')).toBeNull();
    expect(getWatchVideoId('/shorts/SHORT_1', '')).toBeNull();
  });

  it('unwraps shadow-DOM active elements in isEditableEventTarget', () => {
    const scope = globalThis as unknown as { HTMLElement?: unknown };
    const origHtmlElement = scope.HTMLElement;
    class FakeElement {
      public tagName: string;
      public isContentEditable = false;
      public shadowRoot: { activeElement: unknown } | null = null;
      constructor(tagName: string) {
        this.tagName = tagName;
      }
      closest(): null {
        return null;
      }
    }
    scope.HTMLElement = FakeElement;

    try {
      const host = new FakeElement('DIV');
      const innerInput = new FakeElement('INPUT');
      host.shadowRoot = { activeElement: innerInput };

      expect(isEditableEventTarget(host as unknown as EventTarget)).toBe(true);

      host.shadowRoot = { activeElement: new FakeElement('BUTTON') };
      expect(isEditableEventTarget(host as unknown as EventTarget)).toBe(false);
    } finally {
      if (origHtmlElement === undefined) {
        delete scope.HTMLElement;
      } else {
        scope.HTMLElement = origHtmlElement;
      }
    }
  });
});
