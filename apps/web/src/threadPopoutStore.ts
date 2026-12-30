import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type {
  AssistantCitation,
  EnvironmentId,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { create } from "zustand";

import { isElectron } from "./env";
import { readAppliedThemeCss, subscribeThemeCss } from "./themeCss";

export interface PersistedThreadPopoutBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PersistedThreadPopout {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly bounds?: PersistedThreadPopoutBounds;
}

const PERSISTED_THREAD_POPOUTS_STORAGE_KEY = "m3:persisted-thread-popouts:v1";
let mainWindowUnloading = false;
let hasRestoredPersistedPopouts = false;
let restoringPersistedPopouts = false;

function isAppQuitting(): boolean {
  return (
    mainWindowUnloading ||
    (typeof window !== "undefined" &&
      Boolean((window as unknown as { __m3AppQuitting?: boolean }).__m3AppQuitting))
  );
}

function isValidBounds(value: unknown): value is PersistedThreadPopoutBounds {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.x === "number" &&
    Number.isFinite(candidate.x) &&
    typeof candidate.y === "number" &&
    Number.isFinite(candidate.y) &&
    typeof candidate.width === "number" &&
    Number.isFinite(candidate.width) &&
    candidate.width >= 240 &&
    typeof candidate.height === "number" &&
    Number.isFinite(candidate.height) &&
    candidate.height >= 180
  );
}

export function readPersistedThreadPopouts(): ReadonlyArray<PersistedThreadPopout> {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(PERSISTED_THREAD_POPOUTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const result: PersistedThreadPopout[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const record = item as Record<string, unknown>;
      if (typeof record.environmentId !== "string" || typeof record.threadId !== "string") continue;
      const threadRef = {
        environmentId: record.environmentId as EnvironmentId,
        threadId: record.threadId as ThreadId,
      };
      result.push({
        key: scopedThreadKey(threadRef),
        environmentId: threadRef.environmentId,
        threadId: threadRef.threadId,
        ...(isValidBounds(record.bounds) ? { bounds: record.bounds } : {}),
      });
    }
    return result;
  } catch {
    return [];
  }
}

function writePersistedThreadPopouts(entries: ReadonlyArray<PersistedThreadPopout>): void {
  if (typeof window === "undefined") return;
  try {
    if (entries.length === 0) {
      window.localStorage.removeItem(PERSISTED_THREAD_POPOUTS_STORAGE_KEY);
    } else {
      window.localStorage.setItem(PERSISTED_THREAD_POPOUTS_STORAGE_KEY, JSON.stringify(entries));
    }
  } catch {
    // Ignore storage quota or restricted-origin errors.
  }
}

function captureWindowBounds(win: Window): PersistedThreadPopoutBounds | undefined {
  try {
    if (win.closed) return undefined;
    const x = Math.round(win.screenX);
    const y = Math.round(win.screenY);
    const width = Math.round(win.outerWidth);
    const height = Math.round(win.outerHeight);
    const bounds = { x, y, width, height };
    return isValidBounds(bounds) ? bounds : undefined;
  } catch {
    return undefined;
  }
}

function persistOpenPopoutsSnapshot(): void {
  if (!threadPopoutsSupported) return;
  const entries: PersistedThreadPopout[] = useThreadPopoutStore.getState().popouts.map((popout) => {
    const bounds = captureWindowBounds(popout.window);
    return {
      key: popout.key,
      environmentId: popout.threadRef.environmentId,
      threadId: popout.threadRef.threadId,
      ...(bounds ? { bounds } : {}),
    };
  });
  writePersistedThreadPopouts(entries);
}

function formatPopoutWindowFeatures(bounds?: PersistedThreadPopoutBounds): string {
  if (!bounds || !isValidBounds(bounds)) return "popup";
  return `popup,left=${Math.round(bounds.x)},top=${Math.round(bounds.y)},width=${Math.round(bounds.width)},height=${Math.round(bounds.height)}`;
}

export interface ThreadPopout {
  readonly key: string;
  /** The window's name, which is how the desktop app finds it. */
  readonly name: string;
  readonly threadRef: ScopedThreadRef;
  readonly window: Window;
  /** Where React draws the chat. */
  readonly chat: HTMLElement;
  /** Where the chat's menus, popovers, tooltips and dialogs mount. */
  readonly popups: HTMLElement;
  /** The chat, which `openThreadPopout` loads before it lists the window. */
  readonly ChatView: typeof import("./components/ChatView").default;
  readonly stopMirroringStyles: () => void;
}

/**
 * Threads shown in their own window. The window is an empty document this page draws into, so a
 * pop-out shares this page's connections, drafts and thread state instead of starting a client.
 *
 * Desktop only: a browser freezes the frames, timers and resize observers of a covered or
 * background page, which would freeze the pop-outs it draws. The desktop app keeps its page running.
 */
export const useThreadPopoutStore = create<{
  readonly popouts: ReadonlyArray<ThreadPopout>;
  /**
   * The quote each pop-out last went to, by thread key. The main window keeps a quote in its URL;
   * a pop-out must leave that URL alone.
   */
  readonly citations: Readonly<Record<string, ThreadPopoutCitation>>;
  /** The pop-out the user last worked in, by thread key; null when that is the main window. */
  readonly workingKey: string | null;
}>(() => ({ popouts: [], citations: {}, workingKey: null }));

export interface ThreadPopoutCitation {
  readonly citation: AssistantCitation;
  /** Changes on every click, so the same quote can be revealed again. */
  readonly activation: string;
}

export const threadPopoutsSupported = isElectron;

// `window.open` reuses a window that has the same name, and a closing window keeps its name for a
// moment. A fresh name for each pop-out always makes a new window.
let openedPopouts = 0;

function findThreadPopout(threadRef: ScopedThreadRef): ThreadPopout | undefined {
  const key = scopedThreadKey(threadRef);
  return useThreadPopoutStore.getState().popouts.find((popout) => popout.key === key);
}

export function useThreadPopout(threadRef: ScopedThreadRef | null): ThreadPopout | undefined {
  const key = threadRef === null ? null : scopedThreadKey(threadRef);
  return useThreadPopoutStore((state) => state.popouts.find((popout) => popout.key === key));
}

/**
 * The pop-out the user is working in, if it is not the main window. The app's dialogs and toasts
 * are hosted once, in the main window's tree; they draw in this window so the user sees them.
 */
export function useWorkingThreadPopout(): ThreadPopout | undefined {
  return useThreadPopoutStore((state) =>
    state.popouts.find((popout) => popout.key === state.workingKey),
  );
}

let watchingMainWindowFocus = false;
function watchMainWindowFocus(): void {
  if (watchingMainWindowFocus) return;
  watchingMainWindowFocus = true;
  window.addEventListener("focus", () => useThreadPopoutStore.setState({ workingKey: null }));
  // Preserve open detached thread windows and their screen coordinates across restarts & updates.
  window.addEventListener("beforeunload", () => {
    mainWindowUnloading = true;
    persistOpenPopoutsSnapshot();
  });
}

export function isThreadPoppedOut(threadRef: ScopedThreadRef): boolean {
  return findThreadPopout(threadRef) !== undefined;
}

/** The window that shows the thread by itself, if it has one. */
export function threadPopoutWindow(threadRef: ScopedThreadRef): Window | undefined {
  return findThreadPopout(threadRef)?.window;
}

/** Whether the user is looking at the thread in its own window. */
export function isThreadPopoutFocused(threadRef: ScopedThreadRef): boolean {
  return findThreadPopout(threadRef)?.window.document.hasFocus() ?? false;
}

/** Shows a quote of the thread in its own window. */
export function showThreadPopoutCitation(
  threadRef: ScopedThreadRef,
  citation: ThreadPopoutCitation,
): void {
  useThreadPopoutStore.setState((state) => ({
    citations: { ...state.citations, [scopedThreadKey(threadRef)]: citation },
  }));
}

/** The pop-out that has the keyboard, if one does. */
export function focusedThreadPopout(): ThreadPopout | undefined {
  return useThreadPopoutStore
    .getState()
    .popouts.find((popout) => popout.window.document.hasFocus());
}

/**
 * The clipboard of the window the user is working in. A document can write to the clipboard only
 * while it has focus, and a click in a pop-out leaves this page's document without it.
 */
export function focusedClipboard(): Clipboard {
  return (focusedThreadPopout()?.window.navigator ?? navigator).clipboard;
}

function flashPopoutWindow(child: Window): void {
  const doc = child.document;
  if (!doc?.body) return;
  const existing = doc.getElementById("m3-popout-highlight");
  existing?.remove();
  const overlay = doc.createElement("div");
  overlay.id = "m3-popout-highlight";
  overlay.setAttribute("aria-hidden", "true");
  overlay.style.cssText = [
    "position:fixed",
    "inset:2px",
    "border-radius:14px",
    "border:4px solid #f97316",
    "box-shadow:0 0 0 2px rgba(249,115,22,0.35), inset 0 0 24px rgba(249,115,22,0.18)",
    "pointer-events:none",
    "z-index:2147483647",
    "opacity:1",
    "transition:opacity 0.55s ease-out",
  ].join(";");
  doc.body.appendChild(overlay);
  child.setTimeout(() => {
    overlay.style.opacity = "0";
    child.setTimeout(() => overlay.remove(), 600);
  }, 850);
}

/**
 * Raises the thread's window, and says whether it has one. A page cannot raise an Electron window
 * by itself.
 */
export function revealThreadPopout(threadRef: ScopedThreadRef): boolean {
  const popout = findThreadPopout(threadRef);
  if (popout) {
    void window.desktopBridge?.revealThreadPopout(popout.name);
    flashPopoutWindow(popout.window);
  }
  return popout !== undefined;
}

interface WindowControlsOverlay extends EventTarget {
  readonly visible: boolean;
}

function windowControlsOverlayOf(view: Window | null): WindowControlsOverlay | undefined {
  const navigator: (Navigator & { windowControlsOverlay?: WindowControlsOverlay }) | undefined =
    view?.navigator;
  return navigator?.windowControlsOverlay;
}

/**
 * Copies this page's styles and root attributes into `child`, and keeps them current. The `wco`
 * class is the child's own: each window reports whether its native buttons cover its page.
 */
export function mirrorDocumentStyles(child: Document): () => void {
  const copies = new Map<Node, Node>();
  const overlay = windowControlsOverlayOf(child.defaultView);
  const syncHead = () => {
    const sources = document.head.querySelectorAll('style, link[rel="stylesheet"]');
    const live = new Set<Node>(sources);
    for (const [source, copy] of copies) {
      if (live.has(source)) continue;
      copy.parentNode?.removeChild(copy);
      copies.delete(source);
    }
    for (const source of sources) {
      const previous = copies.get(source);
      if (previous?.textContent === source.textContent) continue;
      const copy = child.importNode(source, true);
      if (previous) previous.parentNode?.replaceChild(copy, previous);
      else child.head.appendChild(copy);
      copies.set(source, copy);
    }
  };
  const syncRoot = () => {
    const source = document.documentElement;
    for (const name of child.documentElement.getAttributeNames()) {
      if (!source.hasAttribute(name)) child.documentElement.removeAttribute(name);
    }
    for (const name of source.getAttributeNames()) {
      child.documentElement.setAttribute(name, source.getAttribute(name) ?? "");
    }
    child.documentElement.classList.toggle("wco", overlay?.visible === true);
  };
  syncHead();
  syncRoot();
  // A theme's own CSS is a constructed sheet, which only the document that made it can use.
  const view = child.defaultView;
  const themeCopy = view ? new view.CSSStyleSheet() : null;
  const syncThemeCss = () => themeCopy?.replaceSync(readAppliedThemeCss());
  if (themeCopy) child.adoptedStyleSheets = [themeCopy];
  syncThemeCss();
  const stopThemeCss = subscribeThemeCss(syncThemeCss);
  const headObserver = new MutationObserver(syncHead);
  headObserver.observe(document.head, { childList: true, subtree: true, characterData: true });
  const rootObserver = new MutationObserver(syncRoot);
  rootObserver.observe(document.documentElement, { attributes: true });
  overlay?.addEventListener("geometrychange", syncRoot);
  return () => {
    headObserver.disconnect();
    rootObserver.disconnect();
    overlay?.removeEventListener("geometrychange", syncRoot);
    stopThemeCss();
  };
}

/**
 * Marks the pop-out's body while macOS draws its window buttons over the page, which it does
 * except in full screen. A new pop-out starts windowed unless it opens from a full screen window;
 * then the desktop app sends its state once at creation. The root's attributes are this page's,
 * which `mirrorDocumentStyles` copies over.
 */
function trackWindowButtons(child: Document, name: string): () => void {
  if (!isMacPlatform(navigator.platform)) return () => {};
  child.body.toggleAttribute("data-popout-window-buttons", true);
  const onChange = window.desktopBridge?.onWindowFullscreenStateChange;
  if (typeof onChange !== "function") return () => {};
  return onChange((fullscreen) => {
    child.body.toggleAttribute("data-popout-window-buttons", !fullscreen);
  }, name);
}

/**
 * A node made by another window's document is not an instance of this page's `Element`, which
 * breaks `instanceof` checks across the app and its libraries. React, and libraries that portal
 * into a node of their own, make nodes with the document they draw in. The pop-out's document
 * makes them with this page's document instead, and adopts them when they are inserted.
 */
export function makeNodesWithThisDocument(child: Document): void {
  Object.defineProperties(child, {
    createElement: { value: document.createElement.bind(document) },
    createElementNS: { value: document.createElementNS.bind(document) },
    createTextNode: { value: document.createTextNode.bind(document) },
    createComment: { value: document.createComment.bind(document) },
    createDocumentFragment: { value: document.createDocumentFragment.bind(document) },
  });
}

export function createPopoutContainer(child: Document): HTMLElement {
  const container = document.createElement("div");
  child.body.appendChild(container);
  return container;
}

/**
 * The packaged app loads its styles from files. A chat drawn before they arrive is measured
 * unstyled, and the timeline keeps the widest width it has measured.
 */
export function stylesLoaded(child: Document): Promise<unknown> {
  const pending = [
    ...child.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'),
  ].filter((link) => link.sheet === null);
  return Promise.all(
    pending.map(
      (link) =>
        new Promise((resolve) => {
          link.addEventListener("load", resolve, { once: true });
          link.addEventListener("error", resolve, { once: true });
        }),
    ),
  );
}

const opening = new Set<string>();
// One entry for each open that is still waiting. `closeAllThreadPopouts` calls them.
const cancelPendingOpens = new Set<() => void>();

/**
 * Opens the thread in its own window, or raises the one it already has. False when the window
 * could not be made; a request that another one overtakes is not a failure. `popOutThread`
 * reports a failure to the user.
 */
export async function openThreadPopout(
  threadRef: ScopedThreadRef,
  restoredBounds?: PersistedThreadPopoutBounds,
  drop?: { x: number; y: number },
): Promise<boolean> {
  if (revealThreadPopout(threadRef)) return true;
  const key = scopedThreadKey(threadRef);
  // A second request for the same thread can arrive while the first one waits.
  if (opening.has(key)) return true;
  opening.add(key);
  let cancelled = false;
  // The window and its style mirror until the store lists them. An open that stops before then
  // closes both.
  let pending: { readonly window: Window; readonly stopMirroringStyles: () => void } | null = null;
  const cancel = () => {
    cancelled = true;
    pending?.window.close();
  };
  cancelPendingOpens.add(cancel);
  try {
    openedPopouts += 1;
    const placement = drop ? `:drop=${Math.round(drop.x)},${Math.round(drop.y)}` : "";
    const name = `t3-thread-popout:${openedPopouts}${placement}::${encodeURIComponent(key)}`;
    await window.desktopBridge?.allowThreadPopout(name);
    if (cancelled) return true;
    const initialBounds =
      restoredBounds ?? readPersistedThreadPopouts().find((entry) => entry.key === key)?.bounds;
    const child = window.open("about:blank", name, formatPopoutWindowFeatures(initialBounds));
    if (child === null) return false;
    makeNodesWithThisDocument(child.document);
    const stopMirroringDocument = mirrorDocumentStyles(child.document);
    const stopTrackingWindowButtons = trackWindowButtons(child.document, name);
    const stopMirroringStyles = () => {
      stopMirroringDocument();
      stopTrackingWindowButtons();
    };
    pending = { window: child, stopMirroringStyles };
    // A window closed while it gets ready never reports its styles as loaded.
    const closed = new Promise<"closed">((resolve) => {
      child.addEventListener("pagehide", () => resolve("closed"), { once: true });
    });
    // The chat loads here, with the first pop-out, so pages without one do not download it. It
    // must not load under Suspense instead: React holds a suspended tree back for a moment before
    // it shows it, and the composer's editor is destroyed when its first render is not shown at
    // once.
    const ready = await Promise.race([
      Promise.all([
        import("./components/ChatView"),
        import("./pierre-icons"),
        stylesLoaded(child.document),
      ]),
      closed,
    ]);
    if (ready === "closed" || cancelled || child.closed) return true;
    // The chat's file icons point at a sprite, which they find only in their own document.
    ready[1].ensurePierreIconSprite(child.document);
    const popout: ThreadPopout = {
      key,
      name,
      threadRef,
      window: child,
      chat: createPopoutContainer(child.document),
      popups: createPopoutContainer(child.document),
      ChatView: ready[0].default,
      stopMirroringStyles,
    };
    // The user closing the window returns the thread to the main window.
    // During app quit or auto-update install, Electron closes child windows before main unloads —
    // keep localStorage intact so every detached window reopens in place after restart.
    child.addEventListener("pagehide", () => {
      if (!isAppQuitting()) closeThreadPopout(threadRef);
    });
    watchMainWindowFocus();
    const saveBounds = () => {
      if (!isAppQuitting()) persistOpenPopoutsSnapshot();
    };
    child.addEventListener("resize", saveBounds);
    child.addEventListener("blur", saveBounds);
    child.addEventListener("focus", () => {
      useThreadPopoutStore.setState({ workingKey: key });
      saveBounds();
    });
    // A new window opens in front, but the user can leave it while the chat loads.
    useThreadPopoutStore.setState((state) => ({
      popouts: [...state.popouts, popout],
      workingKey: child.document.hasFocus() ? key : state.workingKey,
    }));
    if (!restoringPersistedPopouts) persistOpenPopoutsSnapshot();
    pending = null;
    return true;
  } finally {
    // Also when the chat fails to load, which `popOutThread` reports.
    pending?.stopMirroringStyles();
    pending?.window.close();
    opening.delete(key);
    cancelPendingOpens.delete(cancel);
  }
}

/** Reopens any detached thread windows saved before the previous app restart or update. */
export async function restorePersistedThreadPopouts(): Promise<void> {
  if (!threadPopoutsSupported || hasRestoredPersistedPopouts) return;
  hasRestoredPersistedPopouts = true;
  const saved = readPersistedThreadPopouts();
  if (saved.length === 0) return;
  restoringPersistedPopouts = true;
  try {
    for (const entry of saved) {
      await openThreadPopout(
        { environmentId: entry.environmentId, threadId: entry.threadId },
        entry.bounds,
      );
    }
  } finally {
    restoringPersistedPopouts = false;
    if (!isAppQuitting()) persistOpenPopoutsSnapshot();
  }
}

/** Closes every pop-out. Nothing draws into them once the part of the app that does is gone. */
export function closeAllThreadPopouts(): void {
  // Never wipe persisted pop-out state on shell unmount, reload, or auto-update quit.
  if (useThreadPopoutStore.getState().popouts.length > 0) {
    persistOpenPopoutsSnapshot();
  }
  for (const cancel of cancelPendingOpens) cancel();
  for (const popout of useThreadPopoutStore.getState().popouts) {
    closeThreadPopout(popout.threadRef, { preservePersisted: true });
  }
}

/** Closes the thread's window, which returns the thread to the main window. */
export function closeThreadPopout(
  threadRef: ScopedThreadRef,
  options?: { readonly preservePersisted?: boolean },
): void {
  const popout = findThreadPopout(threadRef);
  if (!popout) return;
  useThreadPopoutStore.setState((state) => {
    const { [popout.key]: _citation, ...citations } = state.citations;
    return {
      popouts: state.popouts.filter((entry) => entry !== popout),
      citations,
      workingKey: state.workingKey === popout.key ? null : state.workingKey,
    };
  });
  if (!options?.preservePersisted && !isAppQuitting() && !restoringPersistedPopouts) {
    persistOpenPopoutsSnapshot();
  }
  popout.stopMirroringStyles();
  popout.window.close();
}
