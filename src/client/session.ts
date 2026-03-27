export const USER_ID_STORAGE_KEY = "agp.userId";
export const USER_EMAIL_STORAGE_KEY = "agp.userEmail";

export type DevSession = {
  userId: string;
  email: string;
};

export function getStoredSession(): DevSession | null {
  if (typeof window === "undefined") {
    return null;
  }

  const userId = window.localStorage.getItem(USER_ID_STORAGE_KEY)?.trim();
  const email = window.localStorage.getItem(USER_EMAIL_STORAGE_KEY)?.trim();

  if (!userId || !email) {
    return null;
  }

  return { userId, email };
}

export function storeSession(session: DevSession): void {
  if (typeof window === "undefined") {
    return;
  }

  window.localStorage.setItem(USER_ID_STORAGE_KEY, session.userId);
  window.localStorage.setItem(USER_EMAIL_STORAGE_KEY, session.email);
}

export function clearSession(): void {
  if (typeof window === "undefined") {
    return;
  }

  window.localStorage.removeItem(USER_ID_STORAGE_KEY);
  window.localStorage.removeItem(USER_EMAIL_STORAGE_KEY);
}
