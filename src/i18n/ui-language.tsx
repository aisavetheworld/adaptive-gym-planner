"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export type UiLanguage = "en" | "zh";

type UiLanguageContextValue = {
  language: UiLanguage;
  setLanguage: (next: UiLanguage) => void;
  ready: boolean;
};

const STORAGE_KEY = "adaptive-gym-planner:ui-language";

const UiLanguageContext = createContext<UiLanguageContextValue | null>(null);

export function UiLanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<UiLanguage>("en");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const stored = readStoredLanguage();
    const initial = stored ?? detectBrowserLanguage();
    setLanguageState(initial);
    setReady(true);
  }, []);

  const setLanguage = (next: UiLanguage) => {
    setLanguageState(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(STORAGE_KEY, next);
    }
  };

  const value = useMemo(
    () => ({
      language,
      setLanguage,
      ready,
    }),
    [language, ready],
  );

  return <UiLanguageContext.Provider value={value}>{children}</UiLanguageContext.Provider>;
}

export function useUiLanguage(): UiLanguageContextValue {
  const ctx = useContext(UiLanguageContext);
  if (!ctx) {
    throw new Error("useUiLanguage must be used inside UiLanguageProvider");
  }
  return ctx;
}

function readStoredLanguage(): UiLanguage | null {
  if (typeof window === "undefined") {
    return null;
  }

  const value = window.localStorage.getItem(STORAGE_KEY);
  return value === "zh" || value === "en" ? value : null;
}

function detectBrowserLanguage(): UiLanguage {
  if (typeof navigator === "undefined") {
    return "en";
  }

  return navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en";
}
