import { FirebaseApp, getApps, initializeApp } from 'firebase/app';
import { Auth, GoogleAuthProvider, getAuth } from 'firebase/auth';

const firebaseApiKey = (import.meta.env.VITE_FIREBASE_API_KEY || '').trim();
const firebaseAuthDomain = (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '').trim();
const firebaseProjectId = (import.meta.env.VITE_FIREBASE_PROJECT_ID || '').trim();

let app: FirebaseApp | null = null;
if (firebaseApiKey && firebaseProjectId) {
  const existing = getApps();
  app =
    existing.length > 0
      ? existing[0]
      : initializeApp({
          apiKey: firebaseApiKey,
          authDomain: firebaseAuthDomain || undefined,
          projectId: firebaseProjectId,
        });
}

export const auth: Auth | null = app ? getAuth(app) : null;
export const googleAuthProvider: GoogleAuthProvider | null = app
  ? new GoogleAuthProvider()
  : null;
