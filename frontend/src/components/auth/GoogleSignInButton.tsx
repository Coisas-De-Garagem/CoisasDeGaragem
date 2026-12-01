import { useEffect, useRef } from 'react';
import { Button } from '@/components/common/Button';
import { GoogleIcon } from '@/components/auth/GoogleIcon';

/** Subset da API do Google Identity Services utilizada no login. */
interface GoogleAccountsId {
  initialize(opts: {
    client_id: string;
    callback: (response: { credential: string }) => void;
  }): void;
  renderButton(parent: HTMLElement, opts: Record<string, unknown>): void;
}

interface GoogleWindow extends Window {
  google?: {
    accounts?: {
      id?: GoogleAccountsId;
    };
  };
}

export interface GoogleSignInButtonProps {
  onCredential: (credential: string) => Promise<void> | void;
  onMockLogin?: () => Promise<void> | void;
  disabled?: boolean;
  active?: boolean;
  dividerBgClass?: string;
}

const GSI_SCRIPT_SELECTOR = 'script[src^="https://accounts.google.com/gsi/client"]';
const GSI_POLL_INTERVAL_MS = 150;
const GSI_POLL_TIMEOUT_MS = 5000;
const GSI_MIN_BUTTON_WIDTH = 200;
const GSI_MAX_BUTTON_WIDTH = 400;

function getClampedButtonWidth(container: HTMLElement): number {
  const measured = Math.floor(
    container.getBoundingClientRect().width || container.clientWidth,
  );
  if (measured <= 0) {
    return 320;
  }
  return Math.max(GSI_MIN_BUTTON_WIDTH, Math.min(GSI_MAX_BUTTON_WIDTH, measured));
}

export function GoogleSignInButton({
  onCredential,
  onMockLogin,
  disabled = false,
  active = true,
}: GoogleSignInButtonProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const onCredentialRef = useRef(onCredential);

  const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() || '';
  const enableMockData = import.meta.env.VITE_ENABLE_MOCK_DATA === 'true';
  const showMockButton = !googleClientId && enableMockData;

  useEffect(() => {
    onCredentialRef.current = onCredential;
  }, [onCredential]);

  useEffect(() => {
    if (!active || !googleClientId) {
      return;
    }

    let cancelled = false;
    let initialized = false;
    let lastRenderedWidth: number | null = null;
    let pollTimer: number | undefined;
    let timeoutTimer: number | undefined;
    let resizeObserver: ResizeObserver | undefined;

    const cleanupTimers = (scriptEl: HTMLScriptElement | null, onLoad: () => void) => {
      if (pollTimer !== undefined) {
        window.clearInterval(pollTimer);
        pollTimer = undefined;
      }
      if (timeoutTimer !== undefined) {
        window.clearTimeout(timeoutTimer);
        timeoutTimer = undefined;
      }
      if (scriptEl) {
        scriptEl.removeEventListener('load', onLoad);
      }
    };

    const renderButton = (googleId: GoogleAccountsId, container: HTMLElement) => {
      const width = getClampedButtonWidth(container);
      if (lastRenderedWidth === width) {
        return;
      }

      container.replaceChildren();
      googleId.renderButton(container, {
        theme: 'outline',
        size: 'large',
        shape: 'rectangular',
        text: 'signin_with',
        logo_alignment: 'center',
        width,
      });
      lastRenderedWidth = width;
    };

    const tryInitAndRender = () => {
      if (cancelled || initialized) {
        return true;
      }

      const googleId = (window as GoogleWindow).google?.accounts?.id;
      const container = containerRef.current;
      if (!googleId || !container) {
        return false;
      }

      googleId.initialize({
        client_id: googleClientId,
        callback: (response: { credential: string }) => {
          void onCredentialRef.current(response.credential);
        },
      });

      initialized = true;
      renderButton(googleId, container);

      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          if (!cancelled) {
            renderButton(googleId, container);
          }
        });
        resizeObserver.observe(container);
      }

      return true;
    };

    const scriptEl = document.querySelector<HTMLScriptElement>(GSI_SCRIPT_SELECTOR);
    const handleLoad = () => {
      if (tryInitAndRender()) {
        cleanupTimers(scriptEl, handleLoad);
      }
    };

    if (!tryInitAndRender()) {
      if (scriptEl) {
        scriptEl.addEventListener('load', handleLoad);
      }

      pollTimer = window.setInterval(() => {
        if (tryInitAndRender()) {
          cleanupTimers(scriptEl, handleLoad);
        }
      }, GSI_POLL_INTERVAL_MS);

      timeoutTimer = window.setTimeout(() => {
        cleanupTimers(scriptEl, handleLoad);
      }, GSI_POLL_TIMEOUT_MS);
    }

    return () => {
      cancelled = true;
      cleanupTimers(scriptEl, handleLoad);
      resizeObserver?.disconnect();
    };
  }, [active, googleClientId]);

  if (!googleClientId && !showMockButton) {
    return null;
  }

  return (
    <>
      <div className="my-5 flex items-center gap-3">
        <div className="h-px flex-1 bg-border" />
        <span className="text-xs text-text-muted">ou continue com</span>
        <div className="h-px flex-1 bg-border" />
      </div>

      {showMockButton ? (
        <Button
          variant="outline"
          fullWidth
          size="lg"
          onClick={() => void onMockLogin?.()}
          leftIcon={<GoogleIcon />}
          disabled={disabled}
        >
          Google (simulador dev)
        </Button>
      ) : (
        <div
          ref={containerRef}
          className="w-full min-h-[40px] flex justify-center overflow-hidden"
        />
      )}
    </>
  );
}
