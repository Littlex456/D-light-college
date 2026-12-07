import { ReactNode, createContext, useCallback, useContext, useState } from 'react';
import { signInWithPopup, signOut } from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase';
import { PortalUser, UserRole } from '../types/school';

interface AuthContextValue {
  token: string | null;
  user: PortalUser | null;
  loginWithCredentials: (
    identifier: string,
    password: string,
    preferredRoles?: UserRole[]
  ) => Promise<PortalUser>;
  loginPrincipalWithGoogle: () => Promise<PortalUser>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<PortalUser>;
  logout: () => Promise<void>;
  apiFetch: <T>(url: string, options?: RequestInit) => Promise<T>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  // Token held strictly in React memory (never persisted to localStorage/sessionStorage)
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<PortalUser | null>(null);

  const assertOnline = useCallback(() => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      throw new Error(
        'An active internet connection is required for this action. Nothing was saved or queued offline.'
      );
    }
  }, []);

  const apiFetch = useCallback(
    async <T,>(url: string, options: RequestInit = {}): Promise<T> => {
      assertOnline();
      const headers = new Headers(options.headers);
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      if (options.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }

      let response: Response;
      try {
        response = await fetch(url, {
          ...options,
          headers,
        });
      } catch {
        throw new Error(
          typeof navigator !== 'undefined' && !navigator.onLine
            ? 'You appear to be offline. Connect to the internet and try again; nothing was saved.'
            : 'Unable to reach the school server right now. Please try again.'
        );
      }

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 401) {
          setToken(null);
          setUser(null);
        }
        const message =
          typeof payload?.error === 'string'
            ? payload.error
            : `Request failed with status ${response.status}`;
        const err = new Error(message) as Error & {
          status?: number;
          code?: string;
          details?: unknown;
        };
        err.status = response.status;
        err.code = payload?.code;
        err.details = payload?.details;
        throw err;
      }
      return payload as T;
    },
    [assertOnline, token]
  );

  const loginWithCredentials = useCallback(
    async (identifier: string, password: string, preferredRoles?: UserRole[]) => {
      assertOnline();
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password, preferredRoles }),
      }).catch(() => {
        throw new Error('Cannot sign in while offline. Please connect to the internet.');
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || 'Unable to sign in.');
      }
      setToken(payload.token);
      setUser(payload.user);
      return payload.user as PortalUser;
    },
    [assertOnline]
  );

  const loginPrincipalWithGoogle = useCallback(async () => {
    assertOnline();
    if (!auth || !googleAuthProvider) {
      throw new Error(
        'Google Sign-In is not configured on this deployment. Sign in using your Principal ID (PR-PRINCIPAL) and password.'
      );
    }
    let credential;
    try {
      credential = await signInWithPopup(auth, googleAuthProvider);
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: string }).code || '')
          : '';
      if (code === 'auth/unauthorized-domain') {
        throw new Error(
          'Google Sign-In is not yet authorized for this web address. Add this domain under Firebase Authentication > Settings > Authorized domains, or sign in below using Principal ID PR-PRINCIPAL and your password.'
        );
      }
      if (code === 'auth/popup-blocked') {
        throw new Error(
          'Your browser blocked the Google sign-in pop-up. Allow pop-ups for this site or sign in below using Principal ID PR-PRINCIPAL and your password.'
        );
      }
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        throw new Error(
          'Google sign-in window was closed before completing sign-in. Try again or use Principal ID PR-PRINCIPAL and your password below.'
        );
      }
      if (code === 'auth/operation-not-supported-in-this-environment') {
        throw new Error(
          'Google pop-up sign-in is not supported in this embedded browser view. Open the app in a normal browser tab or sign in below using Principal ID PR-PRINCIPAL and your password.'
        );
      }
      if (code === 'auth/network-request-failed') {
        throw new Error(
          'Network error reaching Google Sign-In. Check your internet connection or use Principal ID PR-PRINCIPAL and your password below.'
        );
      }
      throw new Error(
        'Google Sign-In could not be completed. You can sign in below using Principal ID PR-PRINCIPAL and your password.'
      );
    }
    const idToken = await credential.user.getIdToken();

    const response = await fetch('/api/auth/principal-google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    }).catch(() => {
      throw new Error('Cannot verify Google Principal sign-in while offline.');
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (auth) {
        await signOut(auth).catch(() => {});
      }
      throw new Error(payload?.error || 'Principal verification failed.');
    }
    setToken(payload.token);
    setUser(payload.user);
    return payload.user as PortalUser;
  }, [assertOnline]);

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      assertOnline();
      if (!token) {
        throw new Error('Please sign in first.');
      }
      const response = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ currentPassword, newPassword }),
      }).catch(() => {
        throw new Error('Password updates require an active internet connection.');
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || 'Unable to update password.');
      }
      setToken(payload.token);
      setUser(payload.user);
      return payload.user as PortalUser;
    },
    [assertOnline, token]
  );

  const logout = useCallback(async () => {
    if (token) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
    if (auth) {
      await signOut(auth).catch(() => {});
    }
    setToken(null);
    setUser(null);
  }, [token]);

  return (
    <AuthContext.Provider
      value={{
        token,
        user,
        loginWithCredentials,
        loginPrincipalWithGoogle,
        changePassword,
        logout,
        apiFetch,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
