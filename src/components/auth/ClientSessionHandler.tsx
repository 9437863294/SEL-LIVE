
'use client';

import { useEffect } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from './AuthProvider';
import { driverAppModeActive } from '@/lib/driver-app-mode';

// Routes where logged-in users are redirected away (e.g. /login → home)
const AUTH_ONLY_ROUTES = ['/login', '/driver-login', '/print-auth'];

// Routes accessible without authentication; a superset of AUTH_ONLY_ROUTES.
// /auth/action is intentionally NOT in AUTH_ONLY_ROUTES — a logged-in user
// who lands there (e.g. mid-reset Firebase fires an auth event) must not be
// bounced away before confirmPasswordReset resolves.
//
// /auth/agent is the Windows Agent's sign-in landing page and belongs here for the same
// reason. It arrives with no session by definition — that is the point of it — and needs a
// moment to exchange its custom token. Being in the app's (public) route group does not make
// it public: that folder only groups files, while this guard runs on every page and knows
// only the list above. Omitted from AUTH_ONLY_ROUTES too, because the moment the exchange
// succeeds the user *is* logged in and a redirect from here would race the page's own.
//
// /privacy is the privacy policy Google's sign-in screen links to. Google, and anyone deciding
// whether to connect an account, reads it without signing in.
const PUBLIC_ROUTES = [...AUTH_ONLY_ROUTES, '/auth/action', '/auth/agent', '/careers', '/privacy'];

// Whole path families open without a session, matched by prefix because the rest of the path is a
// token. /offer/<token> is the candidate's offer page (HR emails the link): the candidate has no
// account, and the page reads only /api/hr/offer, which answers to the token alone and returns only
// what the letter itself says. /documents/<token> is the candidate's document upload page: the same
// arrangement, through /api/hr/documents/portal and /api/hr/documents/upload. /careers/<slug> is a
// published vacancy and its application form (/api/careers/*), and /screening/<token> the
// candidate's screening questions (/api/hr/screening/portal).
const PUBLIC_PREFIXES = ['/offer/', '/documents/', '/careers/', '/screening/'];

const DRIVER_APP_DEFAULT_REDIRECT = '/driver-management';
const WEB_DEFAULT_REDIRECT = '/';

const normalizePath = (path: string) => {
  if (!path) return '/';
  if (path.length > 1 && path.endsWith('/')) return path.slice(0, -1);
  return path;
};

const isSafeInternalPath = (value: string | null | undefined): value is string =>
  typeof value === 'string' && value.startsWith('/') && !value.startsWith('//');

type SearchParamGetter = { get: (key: string) => string | null } | null;

const isDriverAppClient = (currentPath: string, searchParams: SearchParamGetter) => {
  const appParam = searchParams?.get('app');
  if (appParam === 'driver') return true;

  if (typeof window === 'undefined') return false;
  // The driver sign-in's flag, honoured on a phone only (driver-app-mode.ts).
  if (driverAppModeActive()) return true;

  const maybeCapacitor = (window as any).Capacitor;
  const isNativeCapacitor =
    typeof maybeCapacitor?.isNativePlatform === 'function' && Boolean(maybeCapacitor.isNativePlatform());
  if (isNativeCapacitor) {
    // Only driver-specific routes trigger driver login; the general SEL app starts at '/'. (The old
    // /vehicle-management/driver-mobile paths redirect here before this runs — next.config.ts.)
    return currentPath.startsWith('/driver-management');
  }

  const ua = navigator.userAgent || '';
  const isAndroidWebView = /Android/i.test(ua) && /\bwv\b/i.test(ua);
  return isAndroidWebView && currentPath.startsWith('/driver-management');
};

export function ClientSessionHandler() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => {
    if (loading) return;

    const currentPath = normalizePath(pathname || '/');
    const isPublicRoute =
      PUBLIC_ROUTES.some((route) => normalizePath(route) === currentPath) ||
      PUBLIC_PREFIXES.some((prefix) => currentPath.startsWith(prefix) && currentPath.length > prefix.length);
    const isDriverContext = isDriverAppClient(currentPath, searchParams);
    const redirectParam = searchParams?.get('redirect');
    const requestedLoginFallback =
      isDriverContext || currentPath === '/driver-login' ? DRIVER_APP_DEFAULT_REDIRECT : WEB_DEFAULT_REDIRECT;
    const safeRedirect =
      isSafeInternalPath(redirectParam) &&
      !['/login', '/login/', '/driver-login', '/driver-login/'].includes(normalizePath(redirectParam))
        ? normalizePath(redirectParam)
        : requestedLoginFallback;

    // If user is logged in...
    if (user) {
      // ...and they are on a pure auth page (login / driver-login), redirect them away.
      // /auth/action is deliberately excluded: confirmPasswordReset may briefly trigger
      // an auth event; redirecting mid-reset would cancel the password change.
      const isAuthOnlyRoute = AUTH_ONLY_ROUTES.some((route) => normalizePath(route) === currentPath);
      if (isAuthOnlyRoute && currentPath !== safeRedirect) {
        router.replace(safeRedirect);
        // Fallback for some mobile WebView navigation cases where router replace does not complete.
        window.setTimeout(() => {
          const livePath = normalizePath(window.location.pathname || '/');
          if (livePath === currentPath || AUTH_ONLY_ROUTES.some((route) => normalizePath(route) === livePath)) {
            window.location.replace(safeRedirect);
          }
        }, 250);
      }
    } 
    // If user is not logged in...
    else {
      // ...and they are on a protected page, redirect them to login. The app and phones use the
      // main sign-in too (the separate driver sign-in was retired); `app=driver` only tells it to
      // land on Fleet & Travel afterwards.
      if (!isPublicRoute) {
        const redirectTarget = isSafeInternalPath(currentPath) ? currentPath : '/';
        const appQuery = isDriverContext ? '&app=driver' : '';
        router.replace(`/login?redirect=${encodeURIComponent(redirectTarget)}${appQuery}`);
      }
    }
  }, [user, loading, pathname, router, searchParams]);

  return null; // This component does not render anything.
}
