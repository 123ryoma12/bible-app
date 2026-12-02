import React, { useState, useEffect, useRef, useCallback, useMemo, useSyncExternalStore, memo } from "react";
import { StatusBar } from "expo-status-bar";
import { View, ActivityIndicator, StyleSheet, BackHandler, Platform, AppState, useWindowDimensions } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { BOOKS } from "./src/data/books";
import ReaderScreen from "./src/screens/ReaderScreen";
import HistoryScreen from "./src/screens/HistoryScreen";
import StatsScreen from "./src/screens/StatsScreen";
import MemoryScreen from "./src/screens/MemoryScreen";
import PrayerScreen from "./src/screens/PrayerScreen";
import LanguagesScreen from "./src/screens/LanguagesScreen";
import BottomTabBar from "./src/components/BottomTabBar";
import SermonPlayer from "./src/components/SermonPlayer";
import PrayerMiniBar from "./src/components/PrayerMiniBar";
import * as SplashScreen from "expo-splash-screen";
import { useFonts } from "expo-font";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { Lora_400Regular } from "@expo-google-fonts/lora/400Regular";
import { Lora_500Medium } from "@expo-google-fonts/lora/500Medium";
import { Lora_600SemiBold } from "@expo-google-fonts/lora/600SemiBold";
import { Lora_700Bold } from "@expo-google-fonts/lora/700Bold";
import { Lora_400Regular_Italic } from "@expo-google-fonts/lora/400Regular_Italic";
import { Inter_400Regular } from "@expo-google-fonts/inter/400Regular";
import { Inter_500Medium } from "@expo-google-fonts/inter/500Medium";
import { Inter_600SemiBold } from "@expo-google-fonts/inter/600SemiBold";
import { Inter_700Bold } from "@expo-google-fonts/inter/700Bold";
import { CrimsonText_400Regular } from "@expo-google-fonts/crimson-text/400Regular";
import { CrimsonText_400Regular_Italic } from "@expo-google-fonts/crimson-text/400Regular_Italic";
import { CrimsonText_600SemiBold } from "@expo-google-fonts/crimson-text/600SemiBold";
import { CrimsonText_700Bold } from "@expo-google-fonts/crimson-text/700Bold";
import { getLastPosition, setLastPosition, setLastScroll } from "./src/data/lastPositionStore";
import { getSermonPlayback } from "./src/data/sermonPlaybackStore";
import { loadMemoryPrefs } from "./src/data/memoryPrefsStore";
import { loadPrayerSettings, getActivePrayers } from "./src/data/prayerStore";
import { PrayerSessionProvider, usePrayerSession } from "./src/data/prayerSession";
import { loadReadingVersion, getActiveReadingVersion, subscribeReadingVersion } from "./src/data/bibleVersionStore";
import { retainBibleChapters } from "./src/data/bibleData";
import { loadReaderPrefs } from "./src/data/readerPrefsStore";
import { retainInterlinearChapters } from "./src/data/interlinearData";
import { retainStudyNotesChapters } from "./src/data/studyNotesData";
import { retainBookIntros } from "./src/data/bookIntroData";
import { preloadAllProgress } from "./src/data/progressStore";
import { preloadStatsSettings } from "./src/data/statsSettingsStore";
import { preloadTheme } from "./src/theme/ThemeContext";

import { Linking } from "react-native";
import { syncWidgetData, startWidgetAutoSync } from "./src/data/widgetBridge";
import {
  getReaderTabs,
  setReaderTabs,
  newTabId,
  MAX_TABS,
} from "./src/data/readerTabsStore";
import { ThemeProvider, useTheme } from "./src/theme/ThemeContext";
import {
  BackHandlerProvider,
  useBackHandlerRegistry,
} from "./src/navigation/BackHandlerRegistry";

// Keep the native splash visible until our custom fonts are ready, so text
// never flashes in the system default font first.
SplashScreen.preventAutoHideAsync();

// Fire preloads immediately — before any component mounts. By the time fonts
// load and App first renders, storage reads are resolved and caches are warm.
preloadTheme();
preloadAllProgress(BOOKS.map((b) => b.id));
preloadStatsSettings();

export default function App() {
  const [fontsLoaded, fontError] = useFonts({
    // Use the family names expected by @expo/vector-icons. On web, the icon
    // fonts only contain private-use glyphs, so FontFaceObserver needs an
    // actual glyph from each font instead of its default Latin test string.
    ionicons: {
      uri: Ionicons.font.ionicons,
      testString: String.fromCodePoint(Ionicons.getRawGlyphMap().bulb),
    },
    "material-community": {
      uri: MaterialCommunityIcons.font["material-community"],
      testString: String.fromCodePoint(MaterialCommunityIcons.getRawGlyphMap()["hands-pray"]),
    },
    Lora_400Regular,
    Lora_500Medium,
    Lora_600SemiBold,
    Lora_700Bold,
    Lora_400Regular_Italic,
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    CrimsonText_400Regular,
    CrimsonText_400Regular_Italic,
    CrimsonText_600SemiBold,
    CrimsonText_700Bold,
  });

  // Prime the Memory prioritisation prefs cache once at startup so the (sync)
  // ranking functions have the user's saved values before the Memory list first
  // sorts. Fire-and-forget: the scorer safely defaults until this resolves.
  useEffect(() => {
    loadMemoryPrefs().catch(() => {
      // Non-fatal: leaving the cache at defaults just means default ranking.
    });
    loadReadingVersion().catch(() => {
      // Non-fatal: the reader falls back to the default version (NIV).
    });
    loadPrayerSettings().catch(() => {
      // Non-fatal: the Prayer tab falls back to the default daily goal.
    });
    loadReaderPrefs().catch(() => {
      // Non-fatal: reader prefs fall back to defaults (verse notes off, etc.).
    });
  }, []);

  useEffect(() => {
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync();
    }
  }, [fontsLoaded, fontError]);

  // Hold rendering until fonts are ready (or failed) so the UI paints once in
  // the correct typeface. The native splash stays up during this window.
  if (!fontsLoaded && !fontError) {
    return null;
  }

  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <BackHandlerProvider>
          {/* Above AppContent so a running prayer timer survives tab switches. */}
          <PrayerSessionProvider>
            <AppContent />
          </PrayerSessionProvider>
        </BackHandlerProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

const AppContent = memo(function AppContent() {
  const { mode, colors } = useTheme();
  const backRegistry = useBackHandlerRegistry();
  const { width: windowWidth } = useWindowDimensions();

  useEffect(() => {
    if (Platform.OS !== "web") return;
    document.documentElement.style.setProperty("--app-background", colors.background);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", colors.background);
  }, [colors.background]);

  // Drives the mini prayer bar in the bottom chrome. The countdown itself lives
  // in the provider, so this only re-renders App when a session starts/stops.
  const prayerSession = usePrayerSession();

  // activeTab: "bible" | "memory" | "prayer" | "languages"
  // "bible" is the heat-map / reading progress screen (formerly "stats").
  const [activeTab, setActiveTab] = useState("bible");

  // Internal screen state: "reader" | "history" | "bible"
  // "bible" shows the StatsScreen heat-map (the Bible tab view).
  // "reader" shows the ReaderScreen (always on the bible activeTab).
  // Starts on "reader" — the restore effect below switches to "bible" if no
  // saved session is found, or keeps "reader" if a chapter is restored.
  const [screen, setScreen] = useState("bible");

  const [bookIndex, setBookIndex] = useState(0);
  const [chapterNumber, setChapterNumber] = useState(1);
  // The scroll offset to restore into the Reader. Non-zero only for the chapter
  // resumed on launch; any in-app navigation to a chapter starts at the top and
  // resets this to 0.
  const [initialScrollY, setInitialScrollY] = useState(0);
  // One-shot verse destinations; consumed after layout, never reapplied when
  // returning to a tab whose scroll position the user has since changed.
  const [referenceTarget, setReferenceTarget] = useState(null);

  // chromeVisible and bottomChromeHeight change constantly during scrolling.
  // Keeping them as state causes the entire AppContent tree (all 4 screens)
  // to re-render on every scroll event. Store them in refs and use a single
  // lightweight chromeState object only for the chrome component itself.
  const chromeVisibleRef = useRef(true);
  const keepReaderHidden = useRef(false);
  const bottomChromeHeightRef = useRef(0);
  const [chromeState, setChromeState] = useState({ visible: true, height: 0 });

  const updateChromeVisible = useCallback((v) => {
    if (chromeVisibleRef.current === v) return;
    chromeVisibleRef.current = v;
    setChromeState((s) => ({ ...s, visible: v }));
  }, []);

  const updateBottomChromeHeight = useCallback((h) => {
    if (bottomChromeHeightRef.current === h) return;
    bottomChromeHeightRef.current = h;
    setChromeState((s) => ({ ...s, height: h }));
  }, []);

  // The sermon currently loaded into the player, or null when nothing is
  // playing. Held at this level so audio survives chapter and tab changes.
  const [activeSermon, setActiveSermon] = useState(null);
  // Restored from the previous session — pre-resolved URL skips the page scrape
  // and seekTo resumes from where the user left off.
  const [restoredAudioUrl, setRestoredAudioUrl] = useState(null);
  const [restoredSeekTo, setRestoredSeekTo] = useState(0);

  const handlePlaySermon = useCallback((sermon) => {
    // A saved URL and position belong only to the restored sermon, never a
    // fresh selection (even when it comes from a different source).
    setRestoredAudioUrl(null);
    setRestoredSeekTo(0);
    setActiveSermon(sermon);
  }, []);

  // ── Reader tabs ────────────────────────────────────────────────────────────
  // Each tab: { id: string, bookId: string, chapterNumber: number }
  // The active tab drives bookIndex/chapterNumber in the reader. Opening a new
  // chapter from the book/chapter lists always updates the active tab.
  const [readerTabs, setReaderTabsState] = useState([]);
  const [activeTabId, setActiveTabId] = useState(null);
  const readingVersion = useSyncExternalStore(subscribeReadingVersion, getActiveReadingVersion);

  // Release parsed chapters once no open reader tab uses them. Keep the active
  // chapter's immediate neighbours for instant chapter navigation.
  useEffect(() => {
    const tabs = [...readerTabs];
    // Navigation updates the active book just before it updates its tab record.
    if (activeTabId) {
      const activeBook = BOOKS[bookIndex];
      tabs.push({ bookId: activeBook.id, chapterNumber });
      if (chapterNumber > 0) {
        if (chapterNumber > 1) tabs.push({ bookId: activeBook.id, chapterNumber: chapterNumber - 1 });
        if (chapterNumber < activeBook.chapterCount) {
          tabs.push({ bookId: activeBook.id, chapterNumber: chapterNumber + 1 });
        }
      }
    }
    retainInterlinearChapters(tabs);
    retainBibleChapters(tabs, readingVersion);
    retainStudyNotesChapters(tabs);
    retainBookIntros(readerTabs.filter((tab) => tab.chapterNumber === 0).map((tab) => tab.bookId));
  }, [readerTabs, activeTabId, bookIndex, chapterNumber, readingVersion]);

  // Per-tab scroll offsets: { [tabId]: number }. Populated as the user scrolls
  // within each tab so switching back to a tab restores the exact position.
  const tabScrollPositions = useRef({});
  // The horizontal scroll offset of the ReaderTabBar strip. Stored here so it
  // survives ReaderScreen remounts (which happen on every tab switch due to the
  // key prop) and can be restored correctly.
  const tabBarScrollX = useRef(0);
  // Remembers which bible sub-screen (reader/bible) was active when the user
  // switched away to Memory/Settings, so we can restore it on return.
  const lastBibleScreen = useRef("bible");
  // True only when returning to the Bible reader from another bottom tab
  // (Stats/Memory/Settings). Tells ReaderTabBar to scroll the active tab into
  // view rather than just restoring the strip's last x position.
  const tabBarScrollToActive = useRef(false);

  /** Persist tabs and update local state in one call. */
  function applyTabs(tabs, tabId) {
    setReaderTabsState(tabs);
    setActiveTabId(tabId);
    setReaderTabs(tabs, tabs.findIndex((t) => t.id === tabId));
  }

  /** Sync bookIndex/chapterNumber from the active tab object, restoring its saved scroll offset. */
  function syncReaderFromTab(tab) {
    const idx = BOOKS.findIndex((b) => b.id === tab.bookId);
    if (idx === -1) return;
    setBookIndex(idx);
    setChapterNumber(tab.chapterNumber);
    setInitialScrollY(tabScrollPositions.current[tab.id] ?? 0);
  }

  // ── Restore chrome when switching screens or bottom tabs. ReaderScreen
  //    handles chapter changes, including preserving hidden chrome after
  //    "Mark as Read" advances to the next chapter.
  useEffect(() => {
    updateChromeVisible(true);
  }, [activeTab, screen, updateChromeVisible]);

  const [isRestoring, setIsRestoring] = useState(true);

  // On launch, restore tabs and last position.
  useEffect(() => {
    let cancelled = false;

    Promise.all([getReaderTabs(), getLastPosition(), getSermonPlayback()])
      .then(([savedTabs, position, savedSermon]) => {
        if (cancelled) return;

        // ── Restore sermon player ────────────────────────────────────────────
        if (savedSermon?.sermon && savedSermon?.audioUrl) {
          setActiveSermon(savedSermon.sermon);
          setRestoredAudioUrl(savedSermon.audioUrl);
          setRestoredSeekTo(savedSermon.positionSecs ?? 0);
        }

        // ── Restore reader tabs ──────────────────────────────────────────────
        if (savedTabs && savedTabs.tabs && savedTabs.tabs.length > 0) {
          // Validate that all saved tab bookIds still exist in BOOKS.
          const validTabs = savedTabs.tabs.filter((t) =>
            BOOKS.some((b) => b.id === t.bookId)
          );
          if (validTabs.length > 0) {
            const savedIdx = Math.min(
              Math.max(savedTabs.activeIndex || 0, 0),
              validTabs.length - 1
            );
            const activeTab = validTabs[savedIdx];
            setReaderTabsState(validTabs);
            setActiveTabId(activeTab.id);
            const bookIdx = BOOKS.findIndex((b) => b.id === activeTab.bookId);
            if (bookIdx !== -1) {
              setBookIndex(bookIdx);
              setChapterNumber(activeTab.chapterNumber);
            }
            setInitialScrollY(position?.scrollY || 0);
            setScreen("reader");
            return;
          }
        }

        // ── Fall back: restore from lastPosition (pre-tabs users) ────────────
        if (position) {
          const idx = BOOKS.findIndex((b) => b.id === position.bookId);
          if (idx !== -1) {
            const tab = {
              id: newTabId(),
              bookId: position.bookId,
              chapterNumber: position.chapterNumber,
            };
            setReaderTabsState([tab]);
            setActiveTabId(tab.id);
            setBookIndex(idx);
            setChapterNumber(position.chapterNumber);
            setInitialScrollY(position.scrollY || 0);
            setScreen("reader");
            setReaderTabs([tab], 0);
          }
        }
      })
      .finally(() => {
        if (!cancelled) setIsRestoring(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const book = BOOKS[bookIndex];

  // ── Update the active tab's stored chapter whenever book/chapter changes ──
  // (covers prev/next navigation and direct opens)
  useEffect(() => {
    if (!activeTabId || readerTabs.length === 0) return;
    setReaderTabsState((prev) => {
      const updated = prev.map((t) =>
        t.id === activeTabId
          ? { ...t, bookId: book.id, chapterNumber }
          : t
      );
      const activeIdx = updated.findIndex((t) => t.id === activeTabId);
      setReaderTabs(updated, activeIdx);
      return updated;
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book?.id, chapterNumber]);

  // History can be reached from the book/chapter picker or from the reader's
  // top bar. Remember which so Back (both the on-screen arrow and Android's
  // hardware button) returns to where the user actually came from.
  // Track which screen to return to when closing History.
  const historyReturnScreen = useRef("reader");

  const [bibleInitialChapter, setBibleInitialChapter] = useState(null);
  const [statsScreenReady, setStatsScreenReady] = useState(true);

  const openHistory = useCallback((returnTo = "reader") => {
    historyReturnScreen.current = returnTo;
    setScreen("history");
  }, []);

  const openBibleTab = useCallback((bookId, chapterNumber) => {
    setStatsScreenReady(false);
    setBibleInitialChapter({ bookId, chapterNumber });
    setScreen("bible");
    setActiveTab("bible");
  }, []);

  const openBibleHeatmap = useCallback(() => {
    if (readerTabs.length > 0) {
      openBibleTab(book.id, chapterNumber);
    } else {
      setBibleInitialChapter(null);
      setStatsScreenReady(true);
      setScreen("bible");
    }
  }, [readerTabs.length, book.id, chapterNumber, openBibleTab]);

  const closeHistory = useCallback(() => {
    if (historyReturnScreen.current === "reader") {
      if (activeTabId) {
        setInitialScrollY(tabScrollPositions.current[activeTabId] ?? 0);
      }
      setScreen("reader");
    } else {
      openBibleHeatmap();
    }
  }, [activeTabId, openBibleHeatmap]);

  // Open a book intro tab for the given book. If there's already an intro tab
  // for this book, switch to it. Otherwise open the intro in the active tab
  // (replacing whatever was there), same as how openChapterDirect works.
  const openIntroTab = useCallback((bookObj) => {
    const existingTab = readerTabs.find(
      (t) => t.type === "intro" && t.bookId === bookObj.id
    );
    if (existingTab) {
      setActiveTabId(existingTab.id);
      const idx = BOOKS.findIndex((b) => b.id === bookObj.id);
      setBookIndex(idx >= 0 ? idx : 0);
      setChapterNumber(0);
      setInitialScrollY(0);
      setScreen("reader");
      setActiveTab("bible");
      const activeIdx = readerTabs.findIndex((t) => t.id === existingTab.id);
      setReaderTabs(readerTabs, activeIdx);
      return;
    }
    const idx = BOOKS.findIndex((b) => b.id === bookObj.id);
    if (idx === -1) return;
    setBookIndex(idx);
    setChapterNumber(0);
    setInitialScrollY(0);
    setScreen("reader");
    setActiveTab("bible");
    if (readerTabs.length === 0) {
      const tab = { id: newTabId(), bookId: bookObj.id, chapterNumber: 0, type: "intro" };
      applyTabs([tab], tab.id);
    } else if (activeTabId) {
      const updated = readerTabs.map((t) =>
        t.id === activeTabId
          ? { ...t, bookId: bookObj.id, chapterNumber: 0, type: "intro" }
          : t
      );
      applyTabs(updated, activeTabId);
    }
  }, [readerTabs, activeTabId]);

  const openChapterDirect = useCallback((entryBookId, entryChapterNumber) => {
    const idx = BOOKS.findIndex((b) => b.id === entryBookId);
    if (idx === -1) return;
    setBookIndex(idx);
    setChapterNumber(entryChapterNumber);
    setInitialScrollY(0);
    setScreen("reader");
    setActiveTab("bible");
    setLastPosition(entryBookId, entryChapterNumber);
    if (readerTabs.length === 0) {
      const tab = { id: newTabId(), bookId: entryBookId, chapterNumber: entryChapterNumber };
      applyTabs([tab], tab.id);
    } else if (activeTabId) {
      const updated = readerTabs.map((t) =>
        t.id === activeTabId
          ? { ...t, bookId: entryBookId, chapterNumber: entryChapterNumber, type: undefined }
          : t
      );
      applyTabs(updated, activeTabId);
    }
  }, [readerTabs, activeTabId]);

  const handleSelectTab = useCallback((id) => {
    const tab = readerTabs.find((t) => t.id === id);
    if (!tab || id === activeTabId) return;
    setActiveTabId(id);
    syncReaderFromTab(tab);
    setScreen("reader");
    const activeIdx = readerTabs.findIndex((t) => t.id === id);
    setReaderTabs(readerTabs, activeIdx);
  }, [readerTabs, activeTabId]);

  const handleOpenReference = useCallback(({ bookId, chapterNumber, verseNumber }) => {
    const idx = BOOKS.findIndex((entry) => entry.id === bookId);
    if (idx < 0 || chapterNumber < 1 || chapterNumber > BOOKS[idx].chapterCount) return;
    const tab = { id: newTabId(), bookId, chapterNumber };
    tabScrollPositions.current[tab.id] = 0;
    setReferenceTarget(verseNumber ? { tabId: tab.id, bookId, chapterNumber, verseNumber } : null);
    setBookIndex(idx);
    setChapterNumber(chapterNumber);
    setInitialScrollY(0);
    tabBarScrollToActive.current = true;
    updateChromeVisible(true);
    applyTabs([...readerTabs, tab], tab.id);
    setScreen("reader");
    setActiveTab("bible");
    setLastPosition(bookId, chapterNumber);
  }, [readerTabs, updateChromeVisible]);

  const handleReferenceReached = useCallback((tabId) => {
    setReferenceTarget((target) => target?.tabId === tabId ? null : target);
  }, []);

  const handleScrollPositionChange = useCallback((scrollY) => {
    if (activeTabId) {
      tabScrollPositions.current[activeTabId] = scrollY;
    }
    // setLastScroll is NOT called here — flushed to storage on screen change
    // or app background instead (see effects below). This avoids a storage
    // write on every scroll event.
  }, [activeTabId]);

  const handleCloseTab = useCallback((id) => {
    if (readerTabs.length <= 1) return;
    delete tabScrollPositions.current[id];
    const idx = readerTabs.findIndex((t) => t.id === id);
    const newTabs = readerTabs.filter((t) => t.id !== id);
    let newActiveId = activeTabId;
    if (id === activeTabId) {
      const newIdx = Math.min(idx, newTabs.length - 1);
      newActiveId = newTabs[newIdx].id;
      syncReaderFromTab(newTabs[newIdx]);
    }
    applyTabs(newTabs, newActiveId);
  }, [readerTabs, activeTabId]);

  // True when the active reader tab is a book intro tab.
  // Must be derived before handleAddTab so the callback captures the correct value.
  const activeReaderTab = readerTabs.find((t) => t.id === activeTabId);
  const isIntroTab = activeReaderTab?.type === "intro";

  const handleAddTab = useCallback(() => {
    if (readerTabs.length >= MAX_TABS) return;
    // If the current tab is a book intro, duplicate it as another intro tab.
    const tab = isIntroTab
      ? { id: newTabId(), bookId: book.id, chapterNumber: 0, type: "intro" }
      : { id: newTabId(), bookId: book.id, chapterNumber };
    tabScrollPositions.current[tab.id] = 0;
    const newTabs = [...readerTabs, tab];
    applyTabs(newTabs, tab.id);
    setInitialScrollY(0);
    setScreen("reader");
  }, [readerTabs, isIntroTab, book?.id, chapterNumber]);

  // Intro tab: prev = last chapter of previous book (disabled for first book).
  // Chapter tab: prev always available (chapter 1 goes to same book's intro).
  const hasPrev = isIntroTab ? bookIndex > 0 : true;
  const hasNext = isIntroTab ? true : (bookIndex < BOOKS.length - 1 || chapterNumber < book.chapterCount);

  // Stable callbacks for ReaderScreen props — prevents new references on every render.
  const onOpenBooksForReader = useCallback(() => openBibleTab(book.id, chapterNumber), [openBibleTab, book?.id, chapterNumber]);
  const onOpenHistoryForReader = useCallback(() => openHistory("reader"), [openHistory]);
  const onTabBarScrollX = useCallback((x) => { tabBarScrollX.current = x; }, []);
  const onTabBarScrollToActiveConsumed = useCallback(() => { tabBarScrollToActive.current = false; }, []);

  // Stable callbacks and props for StatsScreen.
  // Dep is the boolean (has tabs?) not the raw length — so adding/closing tabs
  // doesn't recreate this and cause a StatsScreen re-render.
  const hasReaderTabs = readerTabs.length > 0;
  const onStatsBack = useMemo(() => hasReaderTabs ? () => setScreen("reader") : undefined, [hasReaderTabs]);
  // Memoized so StatsScreen never receives a new object reference just because
  // AppContent re-rendered for an unrelated reason (e.g. chrome show/hide).
  // Only recreated when the actual book or chapter changes.
  const statsCurrentChapter = useMemo(
    () => hasReaderTabs
      ? { bookId: book.id, chapterNumber: isIntroTab ? 0 : chapterNumber }
      : null,
    [hasReaderTabs, isIntroTab, book?.id, chapterNumber]
  );
  const onOpenHistoryForBible = useCallback(() => openHistory("bible"), [openHistory]);
  const onStatsReady = useCallback(() => setStatsScreenReady(true), []);

  // From StatsScreen: tapping the first chapter cell (showing book abbreviation)
  // opens the book intro as a tab. Tapping any other chapter opens it directly.
  const openChapterOrIntro = useCallback((entryBookId, entryChapterNumber, isIntroCell) => {
    if (isIntroCell) {
      const bookObj = BOOKS.find((b) => b.id === entryBookId);
      if (bookObj) {
        openIntroTab(bookObj);
        return;
      }
    }
    openChapterDirect(entryBookId, entryChapterNumber);
  }, [openIntroTab, openChapterDirect]);

  // Stable BottomTabBar onChange.
  const onTabBarChange = useCallback((tab) => {
    if (tab === activeTab) {
      if (tab === "bible") {
        if (screen === "history") {
          closeHistory();
        } else if (screen === "bible" && readerTabs.length > 0) {
          // On StatsScreen → go back to the open chapter (like back button).
          setScreen("reader");
        } else if (screen === "reader") {
          // On chapter view → go to StatsScreen.
          openBibleHeatmap();
        }
      }
      return;
    }
    if (tab === "bible") {
      if (lastBibleScreen.current === "reader") {
        tabBarScrollToActive.current = true;
        setScreen("reader");
      } else {
        openBibleHeatmap();
      }
    } else {
      const bibleScreen = screen === "history" ? historyReturnScreen.current : screen;
      lastBibleScreen.current = bibleScreen;
      if (screen === "history") setScreen(bibleScreen);
    }
    setActiveTab(tab);
  }, [activeTab, screen, readerTabs.length, openBibleHeatmap, closeHistory]);

  const goPrev = useCallback(() => {
    setInitialScrollY(0);
    if (isIntroTab) {
      // From intro: go to last chapter of previous book.
      if (bookIndex > 0) {
        const prevBook = BOOKS[bookIndex - 1];
        openChapterDirect(prevBook.id, prevBook.chapterCount);
      }
    } else if (chapterNumber > 1) {
      const newChapter = chapterNumber - 1;
      setChapterNumber(newChapter);
      setLastPosition(book.id, newChapter);
    } else {
      // At chapter 1 — go to this book's own intro.
      openIntroTab(book);
    }
  }, [isIntroTab, chapterNumber, bookIndex, book?.id, openChapterDirect, openIntroTab]);

  const goNext = useCallback(() => {
    setInitialScrollY(0);
    if (isIntroTab) {
      // From intro: go to chapter 1 of this book.
      openChapterDirect(book.id, 1);
    } else if (chapterNumber < book.chapterCount) {
      const newChapter = chapterNumber + 1;
      setChapterNumber(newChapter);
      setLastPosition(book.id, newChapter);
    } else if (bookIndex < BOOKS.length - 1) {
      // At last chapter of a book — go to the next book's intro.
      const nextBook = BOOKS[bookIndex + 1];
      openIntroTab(nextBook);
    }
  }, [isIntroTab, chapterNumber, bookIndex, book?.id, book?.chapterCount, openChapterDirect, openIntroTab]);

  // Android hardware/gesture back. Priority:
  //   1. Any screen that registered its own handler (e.g. Memory's add/drill
  //      sub-views) gets first refusal.
  //   2. Bible tab internal navigation: reader -> chapters, chapters/history
  //      -> books.
  //   3. Non-Bible tabs return to the Bible tab.
  //   4. At the Bible/books root, return false so Android exits the app.
  useEffect(() => {
    if (Platform.OS !== "android") return undefined;

    function onBackPress() {
      // 1. Let deeper screens handle their own internal back first.
      if (backRegistry.runBack()) return true;

      // 2. Internal screen navigation.
      if (screen === "history") {
        closeHistory();
        return true;
      }
      if (screen === "reader") {
        // Back from reader goes to the Bible heat-map.
        openBibleHeatmap();
        return true;
      }
      if (screen === "bible" && activeTab === "bible" && readerTabs.length > 0) {
        // Back from Stats goes to the currently open chapter in the reader.
        setScreen("reader");
        return true;
      }

      // 3. On Memory/Languages, back returns to exactly the bible sub-screen
      // that was active when the user left.
      setActiveTab("bible");
      if (lastBibleScreen.current === "reader") {
        tabBarScrollToActive.current = true;
        setScreen("reader");
      } else {
        openBibleHeatmap();
      }
      return true;
    }

    const subscription = BackHandler.addEventListener("hardwareBackPress", onBackPress);
    return () => subscription.remove();
  }, [activeTab, screen, backRegistry, readerTabs.length, activeTabId, openBibleHeatmap, closeHistory]);

  // Flush scroll position to storage whenever the user leaves the reader —
  // navigating to any other screen (stats, history, memory, bible
  // heatmap) counts as "leaving". We only need the write when screen changes
  // away from "reader"; arriving back at "reader" doesn't need a flush.
  const prevScreenRef = useRef(screen);
  useEffect(() => {
    const prev = prevScreenRef.current;
    prevScreenRef.current = screen;
    if (prev === "reader" && screen !== "reader" && activeTabId) {
      const scrollY = tabScrollPositions.current[activeTabId] ?? 0;
      setLastScroll(scrollY);
    }
  }, [screen, activeTabId]);

  // Also flush when the app goes to the background (home button, switcher, etc.)
  // and sync widget data whenever the app becomes active.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "background" || nextState === "inactive") {
        if (activeTabId) {
          const scrollY = tabScrollPositions.current[activeTabId] ?? 0;
          setLastScroll(scrollY);
        }
        // Push the latest data out as we leave — this is the moment the home
        // screen (and therefore the widgets) becomes visible, so force it
        // rather than let the no-op guard skip a redraw the user is about to
        // be looking at.
        syncWidgetData({ force: true });
      }
      if (nextState === "active") {
        syncWidgetData();
      }
    });
    return () => sub.remove();
  }, [activeTabId]);

  // Sync widget data on first mount (covers the initial launch case).
  useEffect(() => {
    syncWidgetData();
  }, []);

  // Keep widgets current while the app is open. Waiting for a background /
  // foreground transition would leave them showing data the user has already
  // moved past, so sync off the underlying data changes instead.
  useEffect(() => startWidgetAutoSync(), []);

  // Set when the Memory widget asks for a drill: { token, id }. Passed down to
  // MemoryScreen, which owns the drill view.
  const [memoryDrillRequest, setMemoryDrillRequest] = useState(null);

  // Once the Memory tab is released, its widget request must be released too;
  // otherwise remounting the tab would reopen an old drill.
  useEffect(() => {
    if (activeTab !== "memory") setMemoryDrillRequest(null);
  }, [activeTab]);

  // Handle deep links from widget taps: bibleapp://prayer?id=X,
  // bibleapp://reader, bibleapp://memory?drill=1&id=X.
  //
  // The navigation this performs is a batch of state updates on AppContent.
  // Deep links arrive from outside React — a native Linking event — with no
  // guarantee about where in the render cycle that lands, and updating state
  // during another component's render is an error. Scheduling the work breaks
  // it out of the caller's tick so it always runs as a normal update.
  const applyDeepLink = useCallback((url) => {
    try {
      const parsed = new URL(url);
      const host = parsed.hostname; // "prayer", "reader", "memory"
      if (host === "prayer") {
        setActiveTab("prayer");
        // The widget names the point it's advertising, so open its timer
        // directly instead of dropping the user on the list to find it again.
        // A session already in flight is left alone — it holds unlogged time,
        // and opening another would silently discard it.
        const pointId = parsed.searchParams.get("id");
        if (pointId && !prayerSession.isActive) {
          getActivePrayers()
            .then((points) => {
              const point = points.find((p) => p.id === pointId);
              // Gone (deleted, or archived on completing its final prayer):
              // the Prayer tab is already open, which is the sane fallback.
              if (point) prayerSession.openSession(point);
            })
            .catch(() => {});
        }
      } else if (host === "reader") {
        setActiveTab("bible");
        // The Bible widget advertises a specific chapter to continue with, and
        // passes it along so we open that rather than resuming wherever the
        // reader happened to be left.
        const targetBook = parsed.searchParams.get("book");
        const targetChapter = Number(parsed.searchParams.get("chapter"));
        if (targetBook && Number.isInteger(targetChapter) && targetChapter > 0) {
          const activeReaderTab = readerTabs.find((t) => t.id === activeTabId);
          if (activeReaderTab?.bookId === targetBook &&
              activeReaderTab.chapterNumber === targetChapter &&
              activeReaderTab.type !== "intro") {
            // Resume this reader as-is, including its live scroll position.
            setScreen("reader");
            return;
          }
          // If a tab for this exact chapter is already open, switch to it.
          // Otherwise open it in a new tab so existing work is preserved.
          const existingTab = readerTabs.find(
            (t) => t.bookId === targetBook && t.chapterNumber === targetChapter && t.type !== "intro"
          );
          if (existingTab) {
            setActiveTabId(existingTab.id);
            syncReaderFromTab(existingTab);
            setScreen("reader");
            const activeIdx = readerTabs.findIndex((t) => t.id === existingTab.id);
            setReaderTabs(readerTabs, activeIdx);
          } else {
            const idx = BOOKS.findIndex((b) => b.id === targetBook);
            if (idx !== -1) {
              const tab = { id: newTabId(), bookId: targetBook, chapterNumber: targetChapter };
              tabScrollPositions.current[tab.id] = 0;
              const newTabs = [...readerTabs, tab];
              applyTabs(newTabs, tab.id);
              setBookIndex(idx);
              setChapterNumber(targetChapter);
              setInitialScrollY(0);
              setScreen("reader");
              setLastPosition(targetBook, targetChapter);
            }
          }
        } else if (readerTabs.length > 0) {
          // No explicit target: only switch to the reader if there's something
          // to show. On a cold launch the restore effect sets screen="reader"
          // itself once saved tabs have loaded.
          setScreen("reader");
        }
      } else if (host === "memory") {
        setActiveTab("memory");
        // Same idea as the prayer widget: go straight into the drill for the
        // verse on the widget. MemoryScreen owns the drill, so hand it the
        // request and let it resolve the verse against the current queue.
        if (parsed.searchParams.get("drill") === "1") {
          setMemoryDrillRequest({
            token: Date.now(),
            id: parsed.searchParams.get("id") || null,
          });
        }
      } else if (host === "vocabulary") {
        setActiveTab("languages");
      }
    } catch {
      // Malformed URL — ignore.
    }
  }, [readerTabs, activeTabId, prayerSession]);

  const handleDeepLink = useCallback(({ url }) => {
    if (!url) return;
    setTimeout(() => applyDeepLink(url), 0);
  }, [applyDeepLink]);

  // Pending deep link URL from a cold launch — consumed once restore finishes.
  const pendingDeepLinkUrl = useRef(null);

  // Handle deep links when app is already open.
  useEffect(() => {
    const sub = Linking.addEventListener("url", handleDeepLink);
    return () => sub.remove();
  }, [handleDeepLink]);

  // Handle deep link that launched the app cold (widget tap from killed state).
  // Store it so we can apply it after restore completes and tabs are ready.
  useEffect(() => {
    Linking.getInitialURL().then((url) => {
      if (!url) return;
      if (isRestoring) {
        pendingDeepLinkUrl.current = url;
      } else {
        handleDeepLink({ url });
      }
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Once restore finishes, apply any pending cold-launch deep link.
  useEffect(() => {
    if (!isRestoring && pendingDeepLinkUrl.current) {
      handleDeepLink({ url: pendingDeepLinkUrl.current });
      pendingDeepLinkUrl.current = null;
    }
  }, [isRestoring, handleDeepLink]);

  if (isRestoring) {
    return (
      <SafeAreaView style={[styles.container, styles.center, { backgroundColor: colors.background }]}>
        <StatusBar style={mode === "dark" ? "light" : "dark"} />
        <ActivityIndicator size="large" color={colors.accent} />
      </SafeAreaView>
    );
  }

  const isReader = activeTab === "bible" && screen === "reader";

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar style={mode === "dark" ? "light" : "dark"} />

      {/* Only the reader runs full-bleed under the bottom chrome — it reserves
          the space itself in its scroll content, so there is no dead band left
          behind when the chrome slides away. Every other screen keeps the
          chrome's footprint reserved here.
          NB: paddingBottom is stored in a ref and applied via a stable style
          array so chromeState height changes don't re-render this whole tree. */}
      <ScreenContainer isReader={isReader} chromeHeight={chromeState.height}>
        {/* Reader — always mounted once tabs exist so scroll position is
            preserved when switching to Memory/Settings and back. Hidden via
            display:none when not active; the key only changes on actual
            chapter/tab changes, not on tab-bar navigation. */}
        {readerTabs.length > 0 && (
          <View
            style={activeTab === "bible" && screen === "reader" ? styles.screenVisible : styles.screenHidden}
            pointerEvents={activeTab === "bible" && screen === "reader" ? "auto" : "none"}
          >
            <ReaderScreen
              key={activeTabId}
              book={book}
              chapterNumber={chapterNumber}
              initialScrollY={initialScrollY}
              targetVerse={referenceTarget?.tabId === activeTabId && referenceTarget?.bookId === book.id && referenceTarget?.chapterNumber === chapterNumber ? referenceTarget.verseNumber : null}
              onReferenceReached={handleReferenceReached}
              onOpenReference={handleOpenReference}
              onScrollPositionChange={handleScrollPositionChange}
              onPrev={goPrev}
              onNext={goNext}
              onOpenBooks={onOpenBooksForReader}
              onOpenHistory={onOpenHistoryForReader}
              onChromeChange={updateChromeVisible}
              keepReaderHidden={keepReaderHidden}
              hasPrev={hasPrev}
              hasNext={hasNext}
              readerTabs={readerTabs}
              activeTabId={activeTabId}
              onSelectTab={handleSelectTab}
              onCloseTab={handleCloseTab}
              onAddTab={handleAddTab}
              tabBarScrollX={tabBarScrollX.current}
              onTabBarScrollX={onTabBarScrollX}
              tabBarScrollToActive={tabBarScrollToActive.current}
              onTabBarScrollToActiveConsumed={onTabBarScrollToActiveConsumed}
              onPlaySermon={handlePlaySermon}
              activeSermonId={activeSermon?.id}
              bottomChromeHeight={chromeState.height}
              isIntro={isIntroTab}
              onOpenChapterOne={isIntroTab ? () => openChapterDirect(book.id, 1) : undefined}
            />
          </View>
        )}

        {/* StatsScreen — always mounted so state, scroll position, and the
            grid are preserved. Hidden with display:none when not active.
            containerWidth is passed from useWindowDimensions so the grid is
            pre-laid-out before the user ever switches to this tab. */}
        <View
          style={activeTab === "bible" && screen === "bible" ? styles.screenVisible : styles.screenHidden}
          pointerEvents={activeTab === "bible" && screen === "bible" ? "auto" : "none"}
        >
          <StatsScreen
            onOpenChapter={openChapterOrIntro}
            initialChapter={bibleInitialChapter}
            currentChapter={statsCurrentChapter}
            onBack={onStatsBack}
            onOpenHistory={onOpenHistoryForBible}
            onReady={onStatsReady}
            gridVisible={statsScreenReady}
            visible={activeTab === "bible" && screen === "bible"}
            containerWidth={windowWidth}
          />
        </View>

        {/* Release these screens and their view state when their tab closes.
            PrayerSessionProvider above AppContent keeps a running timer alive. */}
        {activeTab === "memory" && <MemoryScreen drillRequest={memoryDrillRequest} />}
        {activeTab === "prayer" && <PrayerScreen />}
        {activeTab === "languages" && (
          <LanguagesScreen onChromeVisible={updateChromeVisible} />
        )}

        {/* History overlays everything — must come last so it renders on top. */}
        {activeTab === "bible" && screen === "history" && (
          <HistoryScreen onSelectEntry={openChapterDirect} onBack={closeHistory} />
        )}

      </ScreenContainer>

      {/* Bottom chrome stack: sermon player above the tab bar. Absolutely
          positioned so the reader can run full-bleed behind it — as a column
          sibling its slot stayed reserved (and empty) once the bars slid away,
          leaving a permanent band of background across the bottom. */}
      <View
        style={styles.bottomChrome}
        pointerEvents="box-none"
        onLayout={(e) => {
          const h = e.nativeEvent.layout.height;
          if (h > 0) updateBottomChromeHeight(h);
        }}
      >
        {/* Sermon playback lives here, above the tab bar, so it keeps playing
            while you turn chapters or move between tabs. ReaderScreen is keyed
            on the chapter and would tear the player down on every page turn. */}
        {activeSermon && (
          <SermonPlayer
            key={`${activeSermon.source}:${activeSermon.id}`}
            sermon={activeSermon}
            onClose={() => {
              setActiveSermon(null);
              // Clear restored state so a fresh sermon chosen later
              // doesn't accidentally inherit the old URL or seek position.
              setRestoredAudioUrl(null);
              setRestoredSeekTo(0);
            }}
            // Tucks away with the rest of the chrome while scrolling down. The
            // component only hides its view — playback is unaffected.
            visible={chromeState.visible}
            // Clear the tab bar below it as well, or the player would stall
            // over the tab bar's vacated space instead of leaving the screen.
            hideDistance={chromeState.height}
            // Session restore — skip page scrape and seek to saved position.
            initialAudioUrl={restoredAudioUrl}
            seekTo={restoredSeekTo}
          />
        )}

        {/* Prayer session strip — only while a session is live AND the user has
            navigated away from the Prayer tab (on that tab the full timer is
            already on screen). Tapping it returns to the timer. */}
        {prayerSession.isActive && activeTab !== "prayer" && (
          <PrayerMiniBar
            onPress={() => onTabBarChange("prayer")}
            visible={chromeState.visible}
            hideDistance={chromeState.height}
          />
        )}

        <BottomTabBar
          active={activeTab}
          onChange={onTabBarChange}
          visible={chromeState.visible}
        />
      </View>
    </View>
  );
});

// ScreenContainer — holds the paddingBottom that shifts all non-reader screens
// up above the chrome. Implemented as a tiny memo'd component so that chrome
// height changes (scroll show/hide) only re-render this wrapper, not the whole
// AppContent tree.
const ScreenContainer = memo(function ScreenContainer({ isReader, chromeHeight, children }) {
  return (
    <View style={[styles.screenContainer, { paddingBottom: isReader ? 0 : chromeHeight }]}>
      {children}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  center: {
    alignItems: "center",
    justifyContent: "center",
  },
  bottomChrome: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
  },
  screenContainer: {
    flex: 1,
  },
  screenVisible: {
    flex: 1,
    display: "flex",
  },
  screenHidden: {
    flex: 1,
    display: "none",
  },
});
