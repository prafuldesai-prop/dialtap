// Signed-in user + bearer token, kept in localStorage (client only).
export interface SessionUser {
  id: number;
  name: string;
  username: string;
  role: "admin" | "rep";
  active: number;
  created_at?: number;
}

const TOKEN_KEY = "dialtip.token";
const USER_KEY = "dialtip.user";

const hasStorage = () => typeof window !== "undefined" && !!window.localStorage;

export function getToken(): string | null {
  return hasStorage() ? localStorage.getItem(TOKEN_KEY) : null;
}

export function getUser(): SessionUser | null {
  if (!hasStorage()) return null;
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as SessionUser) : null;
  } catch {
    return null;
  }
}

export function setSession(token: string, user: SessionUser): void {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSession(): void {
  if (!hasStorage()) return;
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

/** Drop the session and go to the sign-in page (used on any 401). */
export function signOutToLogin(): void {
  clearSession();
  if (typeof window !== "undefined" && window.location.pathname !== "/login") {
    window.location.href = "/login";
  }
}
