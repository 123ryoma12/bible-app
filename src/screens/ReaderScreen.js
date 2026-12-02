import React, { useRef, useCallback, useEffect, useState, useMemo, memo } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  PanResponder,
  Animated,
  StatusBar,
  Platform,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { uiFont, readingFont } from "../theme/fonts";
import ChapterViewBase from "../components/ChapterView";
import ReaderTabBar from "../components/ReaderTabBar";
import ReaderTopBar from "../components/ReaderTopBar";
import SermonSheet from "../components/SermonSheet";
import BookIntroView, { TocSheet } from "../components/BookIntroView";
import { loadBookIntro, pinBookIntro } from "../data/bookIntroData";
import { getChapter, loadBibleChapter, pinBibleChapter } from "../data/bibleData";
import { incrementReadCount } from "../data/progressStore";
import { addToHistory } from "../data/historyStore";
import { useTheme } from "../theme/ThemeContext";
import { getActiveReadingVersion } from "../data/bibleVersionStore";
import { getStudyNotesByVerse, getHeadingNote, hasStudyNotesChapter, loadStudyNotesChapter, pinStudyNotesChapter } from "../data/studyNotesData";
import { getInterlinearChapter, hasInterlinear, hasInterlinearChapter, loadInterlinearChapter } from "../data/interlinearData";
import { getReaderPrefs, setReaderPref } from "../data/readerPrefsStore";
import VerseNotePopover from "../components/VerseNotePopover";
import InterlinearWordPopover from "../components/InterlinearWordPopover";
// lastPositionStore is intentionally not imported here — the global
// lastPosition record is only needed at cold-launch time (handled in App.js).
// Per-tab scroll offsets are passed in via the initialScrollY prop so each
// tab independently restores to its own saved position.

// Memoized wrapper so scroll-driven ReaderScreen re-renders (chromeVisible state
// toggling ~16×/sec while scrolling) never cascade into ChapterView or its
// subtree. Only re-renders when the actual chapter data changes.
const ChapterView = memo(ChapterViewBase);


// Same visible text symbol as the inline verse note icons in ChapterView.
const INFO_ICON_GLYPH = "ⓘ";

const SWIPE_THRESHOLD = 50;
const SWIPE_LIMIT = 80;
// How far you must scroll down before the chrome hides (avoids twitchy hiding).
const HIDE_SCROLL_DELTA = 12;
// Upward fling speed (px per ms) that force-reveals the chrome.
const FAST_UP_VELOCITY = 1.2;
// Distance from the bottom that counts as "reached the end".
const END_THRESHOLD = 48;
// How many px the user must scroll before the verse note popover dismisses.
const POPOVER_SCROLL_DISMISS = 40;

export default function ReaderScreen({
  book,
  chapterNumber,
  initialScrollY = 0,
  targetVerse,
  onReferenceReached,
  onOpenReference,
  onScrollPositionChange,
  onPrev,
  onNext,
  onBack,
  onOpenBooks,
  onOpenHistory,
  onChromeChange,
  keepReaderHidden,
  hasPrev,
  hasNext,
  // Tab bar props – passed through from App
  readerTabs,
  activeTabId,
  onSelectTab,
  onCloseTab,
  onAddTab,
  // Tab bar strip scroll position — persisted in App.js so it survives the
  // ReaderScreen remounts that happen on tab switches (key prop changes on tab id).
  tabBarScrollX = 0,
  onTabBarScrollX,
  // When true, ReaderTabBar should scroll to make the active tab visible
  // (used when returning from Stats/Memory/Settings). Consumed after use.
  tabBarScrollToActive = false,
  onTabBarScrollToActiveConsumed,
  // Sermon playback is owned by App.js so it outlives tab switches.
  onPlaySermon,
  activeSermonId,
  // Height of the app-level bottom chrome (sermon player + tab bar) that this
  // screen now draws behind. The reader's own footer stacks directly on top of
  // it, and the scroll content reserves both so the end of a chapter still
  // comes to rest clear of everything.
  bottomChromeHeight = 0,
  // Callback so App.js can shift the bottom chrome up when notes are open.
  onNotesOpenChange,
  // When true, this tab shows book intro instead of chapter content.
  isIntro = false,
  // Called when user taps "Read [Book] 1" on the intro view.
  onOpenChapterOne,
}) {
  const { colors, readingFontKey } = useTheme();
  const insets = useSafeAreaInsets();

  // Bump this to force a re-read of the (synchronously cached) active version
  // when the user picks a new translation from the top bar. Declared first so
  // the chapter useMemo below can reference it without a TDZ error.
  const [versionKey, setVersionKey] = useState(0);

  // Read in the user's selected translation. The active version is a synchronous
  // cached value (primed at startup, updated when changed in Settings); the
  // Reader re-reads it on each render, so switching versions then returning here
  // shows the new translation. Unbundled versions fall back to NIV in getChapter.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const version = getActiveReadingVersion();
  const chapterLoadKey = `${version}:${book.id}:${chapterNumber}`;
  const [chapterLoad, setChapterLoad] = useState({ key: null, error: false });
  const chapterReady = !!getChapter(book.id, chapterNumber, version);

  useEffect(() => {
    if (isIntro) return undefined;
    const release = pinBibleChapter(book.id, chapterNumber, version);
    let cancelled = false;
    loadBibleChapter(book.id, chapterNumber, version)
      .then((loaded) => {
        if (!cancelled) setChapterLoad({ key: chapterLoadKey, error: !loaded });
      })
      .catch(() => {
        if (!cancelled) setChapterLoad({ key: chapterLoadKey, error: true });
      });
    return () => {
      cancelled = true;
      release();
    };
  }, [book.id, version, chapterNumber, chapterLoadKey, isIntro]);

  // Warm only the chapters reachable with the reader's previous/next buttons.
  // The App cache retention effect keeps these parsed chapters available when
  // navigation changes the active chapter. Each loader deduplicates requests.
  useEffect(() => {
    if (isIntro) return;
    const neighbors = [chapterNumber - 1, chapterNumber + 1]
      .filter((number) => number >= 1 && number <= book.chapterCount);
    neighbors.forEach((number) => {
      loadBibleChapter(book.id, number, version).catch(() => {});
    });
  }, [book.id, book.chapterCount, chapterNumber, version, isIntro]);

  const [introLoad, setIntroLoad] = useState({ bookId: null, info: null, error: false });
  const introInfo = introLoad.bookId === book.id ? introLoad.info : null;
  useEffect(() => {
    if (!isIntro) {
      setIntroLoad({ bookId: null, info: null, error: false });
      return undefined;
    }
    const release = pinBookIntro(book.id);
    let cancelled = false;
    loadBookIntro(book.id)
      .then((info) => {
        if (!cancelled) setIntroLoad({ bookId: book.id, info, error: !info });
      })
      .catch(() => {
        if (!cancelled) setIntroLoad({ bookId: book.id, info: null, error: true });
      });
    return () => {
      cancelled = true;
      release();
    };
  }, [isIntro, book.id]);

  // Re-derive chapter whenever book, chapter number, or version changes.
  // versionKey triggers re-evaluation after a top-bar version switch.
  // getChapter() reads the currently retained chapter.
  // chapterNumber is 0 for intro tabs — skip the lookup in that case.
  const chapter = useMemo(
    () => chapterNumber > 0 && chapterReady
      ? getChapter(book.id, chapterNumber, version) : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [book.id, chapterNumber, version, versionKey, chapterReady]
  );
  const scrollRef = useRef(null);
  const readerRootRef = useRef(null);

  // Local mirror of chrome visibility so the Reader's own footer can animate
  // in sync with the app-level tab bar.
  const [chromeVisible, setChromeVisible] = useState(() => !keepReaderHidden.current);
  const chromeVisibleRef = useRef(chromeVisible);
  const swipeActive = useRef(false);
  const [readyDirection, setReadyDirection] = useState(0);
  const swipeOffset = useRef(new Animated.Value(0)).current;
  const footerAnim = useRef(new Animated.Value(chromeVisible ? 0 : 1)).current; // 0 shown, 1 hidden
  const topBarAnim = useRef(new Animated.Value(chromeVisible ? 0 : 1)).current;  // 0 shown, 1 hidden
  const lastOffset = useRef(0);
  // Measured footer height so the scroll content can reserve space for it -
  // this keeps the "Mark as Read" button clear of the footer at the end of
  // the chapter (the footer sits waiting below it, never overlapping).
  const [footerHeight, setFooterHeight] = useState(0);
  const [topBarHeight, setTopBarHeight] = useState(0);
  const verseAnchor = useRef(null);
  const jumpingToVerse = useRef(false);
  // Programmatic reference jumps can emit scroll events after layout settles.
  // Keep both chrome bars visible until the reader deliberately interacts.
  const referenceChromePinned = useRef(!!targetVerse);
  const handleUserScroll = useCallback(() => { referenceChromePinned.current = false; }, []);
  const jumpToVerse = useCallback(() => {
    const anchor = verseAnchor.current;
    if (!targetVerse || !anchor || !scrollRef.current || !topBarHeight || jumpingToVerse.current) return;
    jumpingToVerse.current = true;
    requestAnimationFrame(() => {
      anchor.node.measureInWindow((_x, verseY) => {
        scrollRef.current?.measureInWindow((_sx, scrollY) => {
          const y = Math.max(0, lastOffset.current + verseY + anchor.lineY - scrollY - topBarHeight - 12);
          scrollRef.current?.scrollTo({ y, animated: false });
          requestAnimationFrame(() => {
            setScrollReady(true);
            onReferenceReached?.(activeTabId);
            jumpingToVerse.current = false;
          });
        });
      });
    });
  }, [targetVerse, topBarHeight, onReferenceReached, activeTabId]);
  const handleVerseAnchor = useCallback((node, lineY = 0) => {
    verseAnchor.current = { node, lineY };
    jumpToVerse();
  }, [jumpToVerse]);
  useEffect(() => { jumpToVerse(); }, [jumpToVerse]);
  const handleOpenReference = useCallback((reference) => {
    onScrollPositionChange?.(lastOffset.current);
    onOpenReference?.(reference);
  }, [onOpenReference, onScrollPositionChange]);

  // Sermon sheet visibility. Closes when the chapter changes (see reset effect).
  // Playback deliberately does NOT live here — the player is hosted in App.js
  // so audio survives navigation.
  const [sermonsOpen, setSermonsOpen] = useState(false);


  // Heading note — shown as a ⓘ icon next to the chapter number in the heading.
  // Only present for Psalms and a handful of other books with title notes.
  // Load notes alongside the chapter so their buttons are ready when enabled.
  // Inline verse notes are enabled from the persisted reader preference.
  const [verseNotesActive, setVerseNotesActive] = useState(
    () => getReaderPrefs().verseNotesActive
  );
  const notesLoadKey = `${book.id}:${chapterNumber}`;
  const [loadedNotesKey, setLoadedNotesKey] = useState(null);
  useEffect(() => {
    if (isIntro) {
      setLoadedNotesKey(null);
      return undefined;
    }
    const release = pinStudyNotesChapter(book.id, chapterNumber);
    let cancelled = false;
    loadStudyNotesChapter(book.id, chapterNumber)
      .then(() => { if (!cancelled) setLoadedNotesKey(notesLoadKey); })
      .catch(() => { if (!cancelled) setLoadedNotesKey(null); });
    return () => {
      cancelled = true;
      release();
    };
  }, [book.id, chapterNumber, isIntro, notesLoadKey]);
  useEffect(() => {
    if (isIntro) return;
    [chapterNumber - 1, chapterNumber + 1]
      .filter((number) => number >= 1 && number <= book.chapterCount)
      .forEach((number) => {
        loadStudyNotesChapter(book.id, number).catch(() => {});
      });
  }, [book.id, book.chapterCount, chapterNumber, isIntro]);
  const notesReady = loadedNotesKey === notesLoadKey
    || hasStudyNotesChapter(book.id, chapterNumber);
  const headingNote = useMemo(
    () => notesReady ? getHeadingNote(book.name, chapterNumber) : null,
    [book.name, chapterNumber, notesReady]
  );

  // Inline verse note icons — toggled by the ⓘ button in the top bar.
  const verseNotesByVerse = useMemo(
    () => verseNotesActive && notesReady ? getStudyNotesByVerse(book.name, chapterNumber) : null,
    [verseNotesActive, book.name, chapterNumber, notesReady]
  );
  // Original-language interlinear — mutually exclusive with verse notes.
  // When interlinear is activated, verse notes are forced off (and vice versa).
  const [interlinearActive, setInterlinearActive] = useState(
    () => getReaderPrefs().interlinearActive
  );
  const [loadedInterlinearChapter, setLoadedInterlinearChapter] = useState(null);
  useEffect(() => {
    if (isIntro || !hasInterlinear(book.id)) {
      setLoadedInterlinearChapter(null);
      return undefined;
    }
    let cancelled = false;
    setLoadedInterlinearChapter(null);
    loadInterlinearChapter(book.id, chapterNumber)
      .then((verses) => {
        if (!cancelled) setLoadedInterlinearChapter(verses ? `${book.id}:${chapterNumber}` : null);
      })
      .catch(() => {
        if (!cancelled) setLoadedInterlinearChapter(null);
      });
    return () => { cancelled = true; };
  }, [isIntro, book.id, chapterNumber]);
  useEffect(() => {
    if (isIntro || !hasInterlinear(book.id)) return;
    [chapterNumber - 1, chapterNumber + 1]
      .filter((number) => number >= 1 && number <= book.chapterCount)
      .forEach((number) => {
        loadInterlinearChapter(book.id, number).catch(() => {});
      });
  }, [book.id, book.chapterCount, chapterNumber, isIntro]);
  const interlinearChapter = useMemo(
    () => interlinearActive && (loadedInterlinearChapter === `${book.id}:${chapterNumber}`
      || hasInterlinearChapter(book.id, chapterNumber))
      ? getInterlinearChapter(book.id, chapterNumber)
      : null,
    [interlinearActive, loadedInterlinearChapter, book.id, chapterNumber]
  );
  const handleToggleInterlinear = useCallback(() => {
    setInterlinearActive((o) => {
      const next = !o;
      setReaderPref("interlinearActive", next);
      // Force verse notes off when interlinear turns on
      if (next) {
        setVerseNotesActive(false);
        setReaderPref("verseNotesActive", false);
      }
      return next;
    });
  }, []);

  // Also force interlinear off when verse notes turn on
  const handleToggleVerseNotes = useCallback(() => {
    setVerseNotesActive((o) => {
      const next = !o;
      setReaderPref("verseNotesActive", next);
      if (next) {
        setInterlinearActive(false);
        setReaderPref("interlinearActive", false);
      }
      return next;
    });
  }, []);

  // Interlinear word popover state
  const [interlinearPopover, setInterlinearPopover] = useState({ visible: false, word: null, anchorY: 0 });

  // Verse note popover state — handlers defined after setChrome below.
  const [popover, setPopover] = useState({ visible: false, notes: [], anchorY: 0 });
  const suppressReaderTap = useRef(false);
  const scrollYAtOpen = useRef(0);
  const lastReaderTouch = useRef(null);

  // TOC for book intro tabs
  const [tocOpen, setTocOpen] = useState(false);
  const introSectionRefs = useRef([]);
  const handleIntroSectionRefs = useCallback((refs) => {
    introSectionRefs.current = refs;
  }, []);
  const handleTocSelect = useCallback((index) => {
    setTocOpen(false);
    const ref = introSectionRefs.current[index];
    if (ref && scrollRef.current) {
      ref.measureLayout(
        scrollRef.current,
        (_x, y) => scrollRef.current?.scrollTo({ y, animated: false }),
        () => {}
      );
    }
  }, []);

  const handleSelectSermon = useCallback(
    (sermon) => {
      setSermonsOpen(false);
      onPlaySermon?.(sermon);
    },
    [onPlaySermon]
  );

  // Scroll-position restore/persist. `pendingScrollY` is the offset we still
  // want to jump to once the content has grown tall enough to reach it; it is
  // consumed (set to null) after a successful restore so user scrolling isn't
  // fought. `saveTimer` debounces persistence while scrolling.
  const pendingScrollY = useRef(initialScrollY > 0 ? initialScrollY : null);
  const saveTimer = useRef(null);
  // False until the async "what offset should we restore?" lookup for the
  // current chapter has resolved. We suppress saving until then so an early
  // mount-time onScroll at y=0 can't overwrite the stored offset before we've
  // had the chance to read and restore it.
  const restoreResolved = useRef(false);
  // Keep content invisible until we've jumped to the restored position so the
  // user never sees it flash from y=0 to wherever they left off.
  // Intro tabs always start at top so they're immediately ready.
  const [scrollReady, setScrollReady] = useState(isIntro);
  // Largest content height seen for the current chapter, used to tell whether
  // the ScrollView content is still growing across layout passes.
  const lastContentHeight = useRef(0);

  // Tracks whether the chrome was hidden by a deliberate tap (vs. by scrolling
  // down). When true, scroll-based reveals (reaching top, reaching end, fast
  // upward fling) are suppressed — only another tap can restore the chrome.
  const hiddenByTap = useRef(false);
  const setChrome = useCallback(
    (next, { byTap = false } = {}) => {
      if (!next) {
        // Hiding: record whether it was a tap-initiated hide.
        hiddenByTap.current = byTap;
      } else {
        // Showing: clear the flag.
        hiddenByTap.current = false;
      }
      chromeVisibleRef.current = next;
      setChromeVisible((prev) => (prev === next ? prev : next));
      onChromeChange?.(next);
    },
    [onChromeChange]
  );

  // Nested Text presses can report pageY=0 on Android. The ScrollView receives
  // the original touch, so use its position to anchor native note popovers.
  const captureReaderTouch = useCallback((event) => {
    const touch = event.nativeEvent?.touches?.[0] ?? event.nativeEvent;
    const pageY = touch?.pageY;
    lastReaderTouch.current = Number.isFinite(pageY) && pageY > 0
      ? { pageY, at: Date.now() }
      : null;
  }, []);

  const openNotePopover = useCallback((notes, anchor) => {
    // Android can forward a nested Text press to the surrounding reader tap.
    suppressReaderTap.current = true;
    setTimeout(() => { suppressReaderTap.current = false; }, 0);
    scrollYAtOpen.current = lastOffset.current;
    const recentTouch = lastReaderTouch.current;
    const touchY = Platform.OS === "android" && recentTouch && Date.now() - recentTouch.at < 2000
      ? recentTouch.pageY
      : null;
    const show = (rootY = 0, height = null) => {
      const validAnchor = Number.isFinite(anchor?.bottom) && anchor.bottom > 0 ? anchor : null;
      const pageY = touchY ?? validAnchor?.bottom;
      const y = Number.isFinite(pageY) && pageY > rootY ? pageY - rootY : null;
      const top = touchY != null ? y : validAnchor && Number.isFinite(validAnchor.top) && validAnchor.top > rootY
        ? validAnchor.top - rootY : y;
      setPopover({ visible: true, notes, anchorY: y, anchorTopY: top, containerHeight: height });
      setChrome(false, { byTap: true });
    };
    if (Platform.OS !== "web" && readerRootRef.current?.measure) {
      readerRootRef.current.measure((_x, _y, _width, height, _pageX, pageY) => {
        show(Number.isFinite(pageY) ? pageY : 0, Number.isFinite(height) && height > 0 ? height : null);
      });
    } else if (readerRootRef.current?.measureInWindow) {
      readerRootRef.current.measureInWindow((_x, y, _width, height) => {
        show(Number.isFinite(y) ? y : 0, Number.isFinite(height) && height > 0 ? height : null);
      });
    } else {
      show();
    }
  }, [setChrome]);

  // Verse note popover handlers — defined here because they depend on setChrome.
  const handleNotePress = useCallback((verseNum, anchor) => {
    const notes = verseNotesByVerse?.get(verseNum) ?? [];
    if (notes.length === 0) return;
    openNotePopover(notes, anchor);
  }, [verseNotesByVerse, openNotePopover]);

  const handleDismissPopover = useCallback(() => {
    setPopover((p) => ({ ...p, visible: false }));
    setChrome(true);
  }, [setChrome]);

  // Hide chrome when an interlinear verse row is expanded.
  // Collapsing does NOT restore chrome — only a tap on the reader does.
  const handleToggleVerseInterlinear = useCallback((verseNum, expanded) => {
    if (expanded) {
      setChrome(false, { byTap: true });
    }
  }, [setChrome]);

  // Interlinear word popover handlers — depend on setChrome, same as note handlers.
  const handleWordPress = useCallback((word, pageY) => {
    scrollYAtOpen.current = lastOffset.current;
    setInterlinearPopover({ visible: true, word, anchorY: pageY });
    setChrome(false, { byTap: true });
  }, [setChrome]);

  const handleDismissInterlinearPopover = useCallback(() => {
    setInterlinearPopover((p) => ({ ...p, visible: false }));
    setChrome(true);
  }, [setChrome]);

  // Reset transient UI state whenever the chapter changes. Previously these
  // were reset "for free" by the full ReaderScreen remount (key prop). Now that
  // the screen persists across chapter changes we reset them explicitly.
  useEffect(() => {
    lastOffset.current = 0;
    if (keepReaderHidden.current) {
      keepReaderHidden.current = false;
      hiddenByTap.current = true;
    } else {
      hiddenByTap.current = false;
      setChrome(true);
    }
    setSermonsOpen(false);
    setPopover({ visible: false, notes: [], anchorY: 0 });
    setInterlinearPopover({ visible: false, word: null, anchorY: 0 });
  }, [book.id, chapterNumber, setChrome, keepReaderHidden]);

  // Decide what scroll offset to restore whenever the chapter changes.
  // `initialScrollY` is the single source of truth: App.js resolves it from
  // the per-tab scroll map (populated as the user scrolls) so each tab
  // independently restores its own position. Cold-launch restore is also
  // handled in App.js before the Reader ever mounts.
  //
  // Since ReaderScreen is no longer remounted on every chapter change (the key
  // prop only changes on tab switches), we must imperatively reset the scroll
  // position here. Without this the ScrollView would stay at its previous
  // chapter's offset when the content beneath it changes.
  useEffect(() => {
    restoreResolved.current = false;
    lastContentHeight.current = 0;
    setScrollReady(false);

    if (initialScrollY > 0) {
      // Non-zero restore target: hide content until we've jumped to it.
      pendingScrollY.current = initialScrollY;
    } else {
      // Jump to top immediately — no flash of wrong position.
      pendingScrollY.current = null;
      scrollRef.current?.scrollTo({ y: 0, animated: false });
      lastOffset.current = 0;
      setScrollReady(!targetVerse);
    }

    restoreResolved.current = true;
  }, [book.id, chapterNumber, initialScrollY]);

  // A missing/omitted verse or failed asset must still leave a usable reader.
  useEffect(() => {
    if (!targetVerse) return;
    const failed = chapterLoad.key === chapterLoadKey && chapterLoad.error;
    const hasVerse = chapter?.blocks?.some((block) => block.verses?.some((verse) => parseInt(verse.verse, 10) === targetVerse && verse.text?.trim() && !/^\[.*\]$/.test(verse.text.trim())));
    if (failed || (chapter && !hasVerse)) {
      setScrollReady(true);
      onReferenceReached?.(activeTabId);
    }
  }, [targetVerse, chapter, chapterLoad, chapterLoadKey, onReferenceReached, activeTabId]);

  // Flush any pending debounced save when unmounting.
  useEffect(() => {
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, []);

  // Restore the saved scroll offset once the chapter content has laid out tall
  // enough to contain it. Fires on content-size changes; consumes the pending
  // target on the first successful jump so we never fight the user afterwards.
  const handleContentSizeChange = useCallback(
    (_w, contentHeight) => {
      if (targetVerse) {
        jumpToVerse();
        return;
      }
      const target = pendingScrollY.current;
      if (target == null || target <= 0) return;
      // Content grows across several layout passes; onContentSizeChange fires
      // for each. Wait until it's tall enough to actually reach the target so we
      // don't clamp short and land above where the user left off. If the content
      // has stopped growing but is still shorter than the target (e.g. the
      // chapter is shorter now after a version switch), consume the target
      // anyway - scrollTo clamps to the max - so restore never gets stuck.
      const grew = contentHeight > lastContentHeight.current;
      lastContentHeight.current = contentHeight;
      if (contentHeight < target && grew) return;
      pendingScrollY.current = null;
      // A tiny delay lets the ScrollView settle its layout before jumping.
      requestAnimationFrame(() => {
        scrollRef.current?.scrollTo({ y: target, animated: false });
        lastOffset.current = target;
        // Reveal now that we're at the right position.
        setScrollReady(true);
      });
    },
    [targetVerse, jumpToVerse]
  );

  useEffect(() => {
    const duration = chromeVisible ? 120 : 160;
    Animated.parallel([
      Animated.timing(footerAnim, {
        toValue: chromeVisible ? 0 : 1,
        duration,
        useNativeDriver: true,
      }),
      Animated.timing(topBarAnim, {
        toValue: chromeVisible ? 0 : 1,
        duration,
        useNativeDriver: true,
      }),
    ]).start();
  }, [chromeVisible, footerAnim, topBarAnim]);

  const handleScroll = useCallback(
    (e) => {
      const { contentOffset, contentSize, layoutMeasurement, velocity } = e.nativeEvent;
      const y = contentOffset.y;
      const prevY = lastOffset.current;
      const dy = y - prevY;
      lastOffset.current = y;

      // Dismiss popovers if the user scrolls away from where they tapped.
      if (Math.abs(y - scrollYAtOpen.current) > POPOVER_SCROLL_DISMISS) {
        setPopover((p) => {
          if (!p.visible) return p;
          if (!hiddenByTap.current) setChrome(true);
          return { ...p, visible: false };
        });
        setInterlinearPopover((p) => {
          if (!p.visible) return p;
          if (!hiddenByTap.current) setChrome(true);
          return { ...p, visible: false };
        });
      }

      // Persist the reading position (debounced) so we can resume at this exact
      // spot next launch. While a restore is still owed (pendingScrollY set), we
      // skip saving so a spurious mount-time onScroll at y=0 can't clobber the
      // stored offset before we've jumped to it. The programmatic restore jump
      // clears pendingScrollY, after which real user scrolls persist normally.
      if (
        onScrollPositionChange &&
        restoreResolved.current &&
        pendingScrollY.current == null
      ) {
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => {
          onScrollPositionChange(Math.max(0, y));
        }, 300);
      }

      if (swipeActive.current) return;
      if (referenceChromePinned.current) {
        setChrome(true);
        return;
      }

      // Always show at the very top.
      if (y <= 0) {
        if (!hiddenByTap.current) setChrome(true);
        return;
      }

      // Always show once the end of the chapter is reached.
      const distanceToEnd = contentSize.height - (y + layoutMeasurement.height);
      if (distanceToEnd <= END_THRESHOLD) {
        if (!hiddenByTap.current) setChrome(true);
        return;
      }

      // Fast upward fling reveals chrome immediately (scroll-initiated only).
      const vy = velocity ? velocity.y : 0;
      if (vy < -FAST_UP_VELOCITY || dy < -HIDE_SCROLL_DELTA * 2) {
        if (!hiddenByTap.current) setChrome(true);
        return;
      }

      // Scrolling down past the threshold hides chrome (scroll-initiated hide).
      // Skip if already hidden — avoids clobbering a tap-initiated hide with
      // byTap:false, which would allow scroll-up to re-show it incorrectly.
      if (dy > HIDE_SCROLL_DELTA && !hiddenByTap.current) {
        setChrome(false, { byTap: false });
      }
    },
    [setChrome, onScrollPositionChange]
  );

  const toggleChrome = useCallback(() => {
    referenceChromePinned.current = false;
    if (suppressReaderTap.current) {
      suppressReaderTap.current = false;
      return;
    }
    // If either popover is open, tap only dismisses the popover — chrome stays
    // as-is. The user must tap again (with no popover open) to toggle chrome.
    let didDismiss = false;
    setInterlinearPopover((ip) => {
      if (ip.visible) { didDismiss = true; return { ...ip, visible: false }; }
      return ip;
    });
    setPopover((p) => {
      if (p.visible) { didDismiss = true; return { ...p, visible: false }; }
      return p;
    });
    if (didDismiss) return;
    const next = !chromeVisible;
    setChrome(next, { byTap: !next });
  }, [chromeVisible, setChrome]);

  const handleMarkRead = useCallback(async () => {
    await incrementReadCount(book.id, chapterNumber);
    addToHistory(book.id, chapterNumber);
    // Advance to the next chapter after marking read, when there is one.
    if (hasNext) {
      if (!chromeVisible) {
        keepReaderHidden.current = true;
        hiddenByTap.current = true;
      }
      onNext();
    }
  }, [book.id, chapterNumber, chromeVisible, hasNext, onNext, keepReaderHidden]);

  // Keep the gesture responder stable while navigation targets change.
  const hasPrevRef = useRef(hasPrev);
  const hasNextRef = useRef(hasNext);
  const onPrevRef = useRef(onPrev);
  const onNextRef = useRef(onNext);
  useEffect(() => { hasPrevRef.current = hasPrev; }, [hasPrev]);
  useEffect(() => { hasNextRef.current = hasNext; }, [hasNext]);
  useEffect(() => { onPrevRef.current = onPrev; }, [onPrev]);
  useEffect(() => { onNextRef.current = onNext; }, [onNext]);

  const panResponder = useMemo(() => {
    const releaseDirection = ({ dx, dy }) => {
      if (Math.abs(dx) < SWIPE_THRESHOLD || Math.abs(dx) <= 1.5 * Math.abs(dy)) return 0;
      if (dx < 0 && hasNextRef.current) return 1;
      if (dx > 0 && hasPrevRef.current) return -1;
      return 0;
    };
    const settle = () => {
      setReadyDirection(0);
      swipeActive.current = false;
      Animated.timing(swipeOffset, {
        toValue: 0,
        duration: 140,
        useNativeDriver: false,
      }).start();
    };
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (event, g) =>
        (Platform.OS !== "web" || event.nativeEvent.type === "touchmove") &&
        g.numberActiveTouches === 1 &&
        Math.abs(g.dx) > 12 && Math.abs(g.dx) > 1.5 * Math.abs(g.dy),
      onPanResponderGrant: () => {
        swipeActive.current = true;
        swipeOffset.setValue(0);
      },
      onPanResponderMove: (_, gesture) => {
        const { dx } = gesture;
        setReadyDirection(releaseDirection(gesture));
        const limitLeft = hasNextRef.current ? -SWIPE_LIMIT : 0;
        const limitRight = hasPrevRef.current ? SWIPE_LIMIT : 0;
        swipeOffset.setValue(Math.max(limitLeft, Math.min(dx, limitRight)));
      },
      onPanResponderTerminate: settle,
      onPanResponderRelease: (_, gesture) => {
        const direction = releaseDirection(gesture);
        if (!direction) {
          settle();
          return;
        }
        setReadyDirection(0);
        swipeActive.current = false;
        swipeOffset.setValue(0);
        if (!chromeVisibleRef.current) {
          keepReaderHidden.current = true;
          hiddenByTap.current = true;
        }
        if (direction === 1) onNextRef.current();
        else onPrevRef.current();
      },
    });
  }, [keepReaderHidden, swipeOffset]);

  // Memoized so scroll-driven re-renders (chromeVisible toggling) don't create
  // new style objects on every frame. Only recalculates when layout metrics change.
  const contentContainerStyle = useMemo(() => [
    styles.scrollContent,
    {
      // Reserve the full chrome stack — the reader's footer plus the
      // app's player / tab bar it sits on — so scrolling to the end of a
      // chapter leaves "Mark as Read" clear of all of it. The chrome
      // overlays the text on the way down, which is fine; this only has
      // to guarantee somewhere to land at the bottom.
      paddingBottom: footerHeight + bottomChromeHeight + 16,
      // Push content below the top bar (which itself includes insets.top).
      paddingTop: topBarHeight || insets.top,
    },
  ], [footerHeight, bottomChromeHeight, topBarHeight, insets.top]);

  return (
    <SafeAreaView
      ref={readerRootRef}
      style={[styles.safe, { backgroundColor: colors.background }]}
      edges={["left", "right"]}
    >
      <StatusBar hidden={!chromeVisible} animated translucent />
      <View style={styles.readerViewport} {...(isIntro ? {} : panResponder.panHandlers)}>
        {!isIntro && [-1, 1].map((direction) => {
          const forward = direction === 1;
          if (forward ? !hasNext : !hasPrev) return null;
          const ready = readyDirection === direction;
          const number = chapterNumber + direction;
          const intro = number < 1 || number > book.chapterCount;
          return (
            <Animated.View key={direction} pointerEvents="none" accessible={false}
              accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
              style={[styles.swipePreview, {
                [forward ? "right" : "left"]: 4,
                opacity: swipeOffset.interpolate({
                  inputRange: forward ? [-SWIPE_THRESHOLD, 0] : [0, SWIPE_THRESHOLD],
                  outputRange: forward ? [1, 0] : [0, 1],
                  extrapolate: "clamp",
                }),
              }]}
            >
              <View style={[styles.swipeSquare, {
                borderColor: colors.accent,
                backgroundColor: ready ? colors.accent : colors.background,
              }]}>
                <Text numberOfLines={1} adjustsFontSizeToFit style={[
                  styles.swipeNumber,
                  { color: ready ? colors.accentContrast : colors.text },
                ]}>{intro ? "Intro" : number}</Text>
              </View>
            </Animated.View>
          );
        })}
        <Animated.ScrollView
          ref={scrollRef}
          style={[
            { backgroundColor: colors.background, transform: [{ translateX: swipeOffset }] },
            scrollReady ? styles.scrollViewReady : styles.scrollViewHidden,
            Platform.OS === "web" && !isIntro && styles.chapterTouchAction,
          ]}
          contentInsetAdjustmentBehavior="never"
          contentContainerStyle={contentContainerStyle}
          onScroll={handleScroll}
          onScrollBeginDrag={handleUserScroll}
          onTouchMove={handleUserScroll}
          {...(Platform.OS === 'web' ? {
            onWheel: handleUserScroll,
            onKeyDown: (event) => {
              if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) handleUserScroll();
            },
          } : {})}
          onTouchStart={Platform.OS === "android" ? captureReaderTouch : undefined}
          scrollEventThrottle={16}
          onContentSizeChange={handleContentSizeChange}
        >
          {isIntro ? (
            <TouchableOpacity activeOpacity={1} onPress={toggleChrome}>
              {introInfo ? <BookIntroView
                book={book}
                info={introInfo}
                onOpenChapter={onOpenChapterOne}
                scrollRef={scrollRef}
                onSectionRefs={handleIntroSectionRefs}
              /> : (
                <Text style={{ color: colors.secondaryText, textAlign: "center", padding: 24 }}>
                  {introLoad.bookId === book.id && introLoad.error
                    ? "Couldn't load this book introduction."
                    : "Loading introduction…"}
                </Text>
              )}
            </TouchableOpacity>
          ) : (
            /* Tapping the reading area toggles the chrome (immersive reading). */
            <TouchableOpacity activeOpacity={1} onPress={toggleChrome}>
              {/* Non-interactive page heading (the tappable version lives in the
                  footer pill). Purely decorative, so it is not a button. */}
              <View style={styles.chapterHeading}>
                <Text
                  style={[
                    styles.chapterHeadingBook,
                    { color: colors.text, fontFamily: readingFont(readingFontKey, "bold") },
                  ]}
                >
                  {book.name}
                </Text>
                <View style={styles.chapterHeadingNumberRow}>
                  <Text
                    style={[
                      styles.chapterHeadingNumber,
                      { color: colors.accent, fontFamily: readingFont(readingFontKey, "semiBold") },
                    ]}
                  >
                    Chapter {chapterNumber}
                  </Text>
                  {headingNote && verseNotesActive ? (
                    <TouchableOpacity
                      onPress={(e) => {
                        e.stopPropagation?.();
                        const y = e.nativeEvent?.pageY;
                        openNotePopover([headingNote], Number.isFinite(y) ? { top: y, bottom: y } : null);
                      }}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      activeOpacity={0.6}
                    >
                      <Text style={[styles.headingNoteIcon, { color: colors.accent }]}>
                        {INFO_ICON_GLYPH}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
                <View style={[styles.chapterHeadingRule, { backgroundColor: colors.border }]} />
              </View>

              {!chapterReady ? (
                <Text style={{ color: colors.secondaryText, textAlign: "center", padding: 24 }}>
                  {chapterLoad.key === chapterLoadKey && chapterLoad.error
                    ? "Couldn't load this chapter."
                    : "Loading chapter…"}
                </Text>
              ) : <ChapterView
                chapter={chapter}
                targetVerse={targetVerse}
                onVerseAnchor={handleVerseAnchor}
                noteVerses={verseNotesByVerse}
                onNotePress={handleNotePress}
                interlinearChapter={interlinearChapter}
                onWordPress={handleWordPress}
                onToggleVerseInterlinear={handleToggleVerseInterlinear}
              />}
            </TouchableOpacity>
          )}

          {/* End-of-chapter action — only for real chapters, not intro. */}
          {!isIntro && chapter && (
            <TouchableOpacity
              style={[
                styles.markReadBtn,
                { backgroundColor: colors.accent, borderColor: colors.accentBorder },
              ]}
              onPress={handleMarkRead}
              activeOpacity={0.85}
            >
              <Text style={[styles.markReadText, { color: colors.accentContrast }]}>
                Mark as Read
              </Text>
            </TouchableOpacity>
          )}
        </Animated.ScrollView>
      </View>

      {/* Reading appearance + version selector. Slides up out of view while
          scrolling down, reveals on scroll-up / at top / at bottom — same
          trigger as the footer so both chrome bars move together. */}
      <ReaderTopBar
        barAnim={topBarAnim}
        barHeight={topBarHeight}
        onHeightChange={setTopBarHeight}
        activeVersion={version}
        onVersionChange={() => setVersionKey((k) => k + 1)}
        onOpenSermons={() => setSermonsOpen(true)}
        onOpenHistory={onOpenHistory}
        verseNotesActive={verseNotesActive}
        onToggleVerseNotes={isIntro ? undefined : handleToggleVerseNotes}
        interlinearActive={interlinearActive}
        interlinearLanguage={book.testament === "OT" ? "Hebrew" : "Greek"}
        onToggleInterlinear={isIntro || !hasInterlinear(book.id) ? undefined : handleToggleInterlinear}
        tocOpen={tocOpen}
        onToggleToc={isIntro && introInfo ? () => setTocOpen((o) => !o) : undefined}
      />

      {/* TOC sheet for intro tabs — Modal manages its own overlay */}
      {isIntro && tocOpen && introInfo && (
        <TocSheet
          sections={introInfo.sections}
          onSelect={handleTocSelect}
          onClose={() => setTocOpen(false)}
          colors={colors}
        />
      )}

      {/* Sermons for the current book / chapter. Mounted only while open so
          that nothing is fetched until the Listen button is actually tapped. */}
      {sermonsOpen && (
        <SermonSheet
          visible={sermonsOpen}
          onClose={() => setSermonsOpen(false)}
          book={book}
          chapterNumber={isIntro ? null : chapterNumber}
          onSelectSermon={handleSelectSermon}
          activeSermonId={activeSermonId}
        />
      )}


      {/* Verse note popover — contextual card anchored near a tapped ⓘ icon.
          Dismisses on tap-outside or when the user scrolls away. */}
      <VerseNotePopover
        book={book}
        chapterNumber={chapterNumber}
        onReferencePress={handleOpenReference}
        visible={popover.visible}
        notes={popover.notes}
        anchorY={popover.anchorY}
        anchorTopY={popover.anchorTopY}
        containerHeight={popover.containerHeight}
        onDismiss={handleDismissPopover}
      />

      {/* Interlinear word popover — shows full original-language detail on tap.
          Same dismiss behaviour as VerseNotePopover. */}
      <InterlinearWordPopover
        visible={interlinearPopover.visible}
        word={interlinearPopover.word}
        anchorY={interlinearPopover.anchorY}
        onDismiss={handleDismissInterlinearPopover}
      />

      {/* Persistent chapter navigator: ‹  [ Book Chapter ]  ›. The center pill
          is a button that returns to book selection; the arrows move between
          chapters and disable at the very first / last chapter of the Bible.
          It hides while scrolling down for an immersive read. */}
      <Animated.View
        pointerEvents={chromeVisible ? "auto" : "none"}
        onLayout={(e) => {
          const h = e.nativeEvent.layout.height;
          if (h > 0 && Math.abs(h - footerHeight) > 0.5) setFooterHeight(h);
        }}
        style={[
          styles.footer,
          {
            borderTopColor: colors.border,
            backgroundColor: colors.background,
            // No bottom inset here. This footer rests directly on the app's
            // bottom chrome, which already clears the gesture pill / home
            // indicator. Padding for it again left a band of dead background
            // under the chapter pill.
            // Web rounds the separately measured chrome and footer to CSS
            // pixels, which can leave a hairline between them on iPhone PWAs.
            bottom: Math.max(0, bottomChromeHeight - (Platform.OS === "web" ? 1 : 0)),
            opacity: footerAnim.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
            transform: [
              {
                // Travel past the chrome below it as well, so the footer clears
                // the screen entirely rather than parking over the tab bar.
                translateY: footerAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0, (footerHeight || 80) + bottomChromeHeight],
                }),
              },
            ],
          },
        ]}
      >
        {/* Chrome-style tab strip – sits above the nav arrows */}
        {readerTabs && readerTabs.length > 0 && (
          <ReaderTabBar
            tabs={readerTabs}
            activeTabId={activeTabId}
            onSelectTab={onSelectTab}
            onCloseTab={onCloseTab}
            onAddTab={onAddTab}
            scrollX={tabBarScrollX}
            onScrollX={onTabBarScrollX}
            scrollToActive={tabBarScrollToActive}
            onScrollToActiveConsumed={onTabBarScrollToActiveConsumed}
          />
        )}

        {/* Nav row: ‹  [ Book Chapter ]  › */}
        <View style={styles.footerNav}>
          <TouchableOpacity
            style={styles.footerArrow}
            onPress={onPrev}
            disabled={!hasPrev}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <Text
              style={[
                styles.footerArrowText,
                { color: hasPrev ? colors.accent : colors.disabledText },
              ]}
            >
              {"‹"}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.footerPill, { borderColor: colors.accent, backgroundColor: colors.surface }]}
            onPress={onOpenBooks}
            hitSlop={{ top: 10, bottom: 10 }}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={isIntro ? `${book.name} introduction` : `${book.name} ${chapterNumber}, tap to choose another book or chapter`}
          >
            <Text
              style={[
                styles.footerPillText,
                { color: colors.text, fontFamily: readingFont(readingFontKey, "semiBold") },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.7}
            >
              {isIntro ? book.name : `${book.name} ${chapterNumber}`}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.footerArrow}
            onPress={onNext}
            disabled={!hasNext}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <Text
              style={[
                styles.footerArrowText,
                { color: hasNext ? colors.accent : colors.disabledText },
              ]}
            >
              {"›"}
            </Text>
          </TouchableOpacity>
        </View>
      </Animated.View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scrollContent: {},
  readerViewport: { flex: 1, overflow: "hidden" },
  swipePreview: {
    position: "absolute", top: 0, bottom: 0,
    alignItems: "center", justifyContent: "center",
  },
  swipeSquare: {
    width: 44, height: 44, borderWidth: 2, borderRadius: 5,
    justifyContent: "center", alignItems: "center",
  },
  swipeNumber: { fontSize: 18, fontWeight: "600" },
  chapterTouchAction: { touchAction: "pan-y pinch-zoom" },
  scrollViewReady: { flex: 1, opacity: 1 },
  scrollViewHidden: { flex: 1, opacity: 0 },
  chapterHeading: {
    alignItems: "center",
    paddingTop: 28,
    paddingBottom: 8,
    paddingHorizontal: 24,
  },
  chapterHeadingBook: {
    fontSize: 26,
    letterSpacing: 0.1,
    textAlign: "center",
  },
  chapterHeadingNumberRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginTop: 4,
  },
  chapterHeadingNumber: {
    fontSize: 15,
    letterSpacing: 0.8,
    textTransform: "uppercase",
  },
  headingNoteIcon: {
    fontFamily: Platform.OS === "android" ? "sans-serif" : undefined,
    fontSize: 15,
    lineHeight: 18,
  },
  chapterHeadingRule: {
    width: 40,
    height: 2,
    borderRadius: 1,
    marginTop: 14,
  },
  markReadBtn: {
    marginTop: 12,
    marginHorizontal: 24,
    paddingVertical: 15,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  markReadText: { fontSize: 16, fontFamily: uiFont(700) },
  footer: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: "column",
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  footerNav: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 8,
    paddingVertical: 8,
  },
  footerArrow: {
    width: 52,
    paddingVertical: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  footerArrowText: { fontSize: 28, fontFamily: uiFont(400), lineHeight: 30 },
  footerPill: {
    flex: 1,
    marginHorizontal: 8,
    borderWidth: 1.5,
    borderRadius: 999,
    paddingVertical: 9,
    paddingHorizontal: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  footerPillText: { fontSize: 16 },
});
