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

export function GoogleSignInButton({
  onCredential,
  onMockLogin,
  disabled = false,
  active = true,
  dividerBgClass = 'bg-background',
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
    let rendered = false;
    let pollTimer: number | undefined;
    let timeoutTimer: number | undefined;

    const cleanup = (scriptEl: HTMLScriptElement | null, onLoad: () => void) => {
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

    const tryRender = () => {
      if (cancelled || rendered) {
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

      container.replaceChildren();
      googleId.renderButton(container, {
        theme: 'outline',
        size: 'large',
        text: 'signin_with',
      });

      rendered = true;
      return true;
    };

    if (tryRender()) {
      return;
    }

    const scriptEl = document.querySelector<HTMLScriptElement>(GSI_SCRIPT_SELECTOR);
    const handleLoad = () => {
      if (tryRender()) {
        cleanup(scriptEl, handleLoad);
      }
    };

    if (scriptEl) {
      scriptEl.addEventListener('load', handleLoad);
    }

    pollTimer = window.setInterval(() => {
      if (tryRender()) {
        cleanup(scriptEl, handleLoad);
      }
    }, GSI_POLL_INTERVAL_MS);

    timeoutTimer = window.setTimeout(() => {
      cleanup(scriptEl, handleLoad);
    }, GSI_POLL_TIMEOUT_MS);

    return () => {
      cancelled = true;
      cleanup(scriptEl, handleLoad);
    };
  }, [active, googleClientId]);

  if (!googleClientId && !showMockButton) {
    return null;
  }

  return (
    <>
      <div className="relative my-5">
        <div className="absolute inset-0 flex items-center">
          <div className="w-full border-t border-border" />
        </div>
        <div className="relative flex justify-center">
          <span className={`${dividerBgClass} px-3 text-xs text-text-muted`}>
            ou continue com
          </span>
        </div>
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
        <div ref={containerRef} className="w-full [&>div]:w-full!" />
      )}
    </>
  );
}
