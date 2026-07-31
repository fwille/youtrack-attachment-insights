import {describe, expect, it} from 'vitest';
import * as attachmentsSummary from '@/backend/router/global/attachments-summary/GET';
import * as refreshCache from '@/backend/router/global/refresh-cache/POST';
import * as scheduledRefresh from '@/backend/workflows/refresh-attachment-cache';

// categorize()/allCategories() are duplicated verbatim across these three
// files — a deliberate consequence of the backend router-bundling plugin
// dropping top-level `const` data when files are shared via import (see the
// comment at the top of attachments-summary/GET.ts). That duplication is a
// standing risk: nothing stops the three copies from drifting apart if one
// gets edited and the others don't. These tests import all three real
// implementations directly (not a shared/reference copy) and hold every
// case to the same expectations, so drift between copies fails the suite
// rather than surfacing as an inconsistency users notice in production.
const implementations = {
  'attachments-summary/GET.ts': attachmentsSummary,
  'refresh-cache/POST.ts': refreshCache,
  'refresh-attachment-cache.ts (workflow)': scheduledRefresh,
};

describe.each(Object.entries(implementations))('categorize() in %s', (_label, impl) => {
  it.each([
    ['png', undefined, 'images'],
    ['JPG', undefined, 'images'],
    ['.jpeg', undefined, 'images'],
    ['pdf', undefined, 'documents'],
    ['zip', undefined, 'archives'],
    ['mp4', undefined, 'video'],
    ['mp3', undefined, 'audio'],
    ['xlsx', undefined, 'spreadsheets'],
    ['ts', undefined, 'code'],
    ['unknown-extension', undefined, 'other'],
  ])('extension %s -> %s', (extension, mimeType, expected) => {
    expect(impl.categorize(extension, mimeType)).toBe(expected);
  });

  it.each([
    [undefined, 'image/webp', 'images'],
    [undefined, 'video/quicktime', 'video'],
    [undefined, 'audio/ogg', 'audio'],
    [undefined, 'text/plain', 'documents'],
    [undefined, 'application/octet-stream', 'other'],
  ])('mimeType fallback %s -> %s', (extension, mimeType, expected) => {
    expect(impl.categorize(extension, mimeType)).toBe(expected);
  });

  it('prefers a matching extension over the mimeType', () => {
    expect(impl.categorize('png', 'application/octet-stream')).toBe('images');
  });

  it('falls back to "other" when neither extension nor mimeType match anything', () => {
    expect(impl.categorize(undefined, undefined)).toBe('other');
  });

  it('returns all 8 categories from allCategories(), in a stable order', () => {
    expect(impl.allCategories()).toEqual([
      'images', 'documents', 'archives', 'video', 'audio', 'spreadsheets', 'code', 'other',
    ]);
  });
});

describe('cross-file consistency', () => {
  const extensions = ['png', 'pdf', 'zip', 'mp4', 'mp3', 'xlsx', 'ts', 'unknown', undefined];
  const mimeTypes = ['image/png', 'text/plain', 'application/octet-stream', undefined];

  it('all three copies agree on every extension × mimeType combination', () => {
    const [first, ...rest] = Object.values(implementations);
    for (const extension of extensions) {
      for (const mimeType of mimeTypes) {
        const expected = first.categorize(extension, mimeType);
        for (const impl of rest) {
          expect(impl.categorize(extension, mimeType)).toBe(expected);
        }
      }
    }
  });
});
