import { ToolError, sleep, waitUntil } from '@opentabs-dev/plugin-sdk';

// ---------------------------------------------------------------------------
// Hidden same-origin frame helpers.
//
// Walmart rejects scripted calls to its cart and slot GraphQL endpoints, so the
// write tools drive Walmart's own page UI instead. Each tool loads the page it
// needs in a hidden iframe on the current walmart.com tab, presses the site's
// own buttons, and removes the frame when done. This keeps the user's visible
// tab where it is and leaves the site's own client to make every request.
// ---------------------------------------------------------------------------

/** Pause between UI actions so the page can settle (Walmart re-renders after each change). */
export const UI_SETTLE_MS = 1200;

export const isBlockedPage = (doc: Document): boolean =>
  doc.location.pathname.startsWith('/blocked') ||
  /robot or human/i.test(doc.title) ||
  Array.from(doc.querySelectorAll('[role=dialog], [aria-modal=true]')).some(d =>
    /robot or human\?/i.test((d as HTMLElement).innerText ?? ''),
  );

export const blockedError = (): ToolError =>
  ToolError.auth(
    'Walmart is showing a "Robot or human?" check. Ask the user to open walmart.com and complete it, then try again.',
  );

export const withWalmartFrame = async <T>(
  path: string,
  isReady: (doc: Document) => boolean,
  fn: (doc: Document, currentDoc: () => Document | null) => Promise<T>,
  timeoutMs = 25000,
): Promise<T> => {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText =
    'position:fixed;left:-10000px;top:0;width:1280px;height:1000px;border:0;opacity:0;pointer-events:none;';
  frame.src = `https://www.walmart.com${path}`;
  document.body.appendChild(frame);

  try {
    await waitUntil(
      () => {
        const doc = frame.contentDocument;
        if (!doc || doc.readyState === 'loading') return false;
        if (isBlockedPage(doc)) return true;
        return isReady(doc);
      },
      { interval: 300, timeout: timeoutMs },
    ).catch(() => {
      throw ToolError.timeout(`Walmart page ${path} did not finish loading.`);
    });

    const doc = frame.contentDocument;
    if (!doc) throw ToolError.internal('Could not read the Walmart page.');
    if (isBlockedPage(doc)) throw blockedError();
    return await fn(doc, () => frame.contentDocument);
  } finally {
    frame.remove();
  }
};

export const buttons = (root: ParentNode): HTMLButtonElement[] => Array.from(root.querySelectorAll('button'));

export const label = (el: Element): string => el.getAttribute('aria-label') ?? '';

export const norm = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** Click a button and wait for the page to settle. */
export const press = async (el: HTMLElement): Promise<void> => {
  el.click();
  await sleep(UI_SETTLE_MS);
};

/** Wait until a predicate over the frame document is true, or fail with a message. */
export const waitIn = async (doc: Document, pred: (doc: Document) => boolean, message: string, timeoutMs = 10000) => {
  await waitUntil(
    () => {
      if (isBlockedPage(doc)) return true;
      return pred(doc);
    },
    { interval: 250, timeout: timeoutMs },
  ).catch(() => {
    throw ToolError.internal(message);
  });
  if (isBlockedPage(doc)) throw blockedError();
};

/**
 * Wait across full page navigations inside the frame: the predicate always gets the
 * frame's current document, never a stale one.
 */
export const waitInFrame = async (
  currentDoc: () => Document | null,
  pred: (doc: Document) => boolean,
  message: string,
  timeoutMs = 10000,
): Promise<Document> => {
  let found: Document | null = null;
  await waitUntil(
    () => {
      const d = currentDoc();
      if (!d || !d.location || d.readyState === 'loading') return false;
      try {
        if (isBlockedPage(d) || pred(d)) {
          found = d;
          return true;
        }
      } catch {
        return false;
      }
      return false;
    },
    { interval: 300, timeout: timeoutMs },
  ).catch(() => {
    throw ToolError.internal(message);
  });
  const d = found as Document | null;
  if (!d) throw ToolError.internal(message);
  if (isBlockedPage(d)) throw blockedError();
  return d;
};
