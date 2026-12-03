import { useCallback, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowUpRightFromSquare, faCircleCheck } from '@fortawesome/free-solid-svg-icons';
import { AuthLayout } from '@/components/auth/AuthLayout';
import { GoogleSignInButton } from '@/components/auth/GoogleSignInButton';
import { Button } from '@/components/common/Button';
import { Alert } from '@/components/common/Alert';
import { getSafeRedirectPath } from '@/hooks/useAuth';

/**
 * Página ponte aberta no navegador padrão do celular pelo APK mobile.
 * Roda no domínio autorizado (www.coisasdegaragem.com.br) para que o popup
 * do Google Identity Services funcione normalmente com `window.opener` intacto,
 * devolvendo a credencial ao aplicativo via deep link `coisasdegaragem://`.
 */
export default function MobileGoogleAuthPage() {
  const location = useLocation();
  const [deepLinkUrl, setDeepLinkUrl] = useState<string | null>(null);
  const [error, setError] = useState('');

  const safeRedirect = useMemo(() => {
    const params = new URLSearchParams(location.search);
    return getSafeRedirectPath(params.get('redirect')) || '/buyer/qr-scanner';
  }, [location.search]);

  const handleGoogleCredential = useCallback(
    (credential: string) => {
      if (!credential) {
        setError('Não recebemos a credencial do Google. Tente novamente.');
        return;
      }
      const deepLink = `coisasdegaragem://auth-callback?credential=${encodeURIComponent(
        credential,
      )}&redirect=${encodeURIComponent(safeRedirect)}`;

      setDeepLinkUrl(deepLink);
      // Redireciona automaticamente de volta para o APK
      window.location.href = deepLink;
    },
    [safeRedirect],
  );

  return (
    <AuthLayout
      title={deepLinkUrl ? 'Conta confirmada!' : 'Entrar com Google'}
      subtitle={
        deepLinkUrl
          ? 'Retornando para o aplicativo Coisas de Garagem...'
          : 'Selecione sua conta Google abaixo para voltar logado ao aplicativo'
      }
    >
      <div className="space-y-5">
        {error && (
          <Alert variant="error" dismissible onDismiss={() => setError('')}>
            {error}
          </Alert>
        )}

        {deepLinkUrl ? (
          <div className="text-center space-y-4 py-2">
            <span className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-success/15 text-success [&_svg]:w-7 [&_svg]:h-7">
              <FontAwesomeIcon icon={faCircleCheck} />
            </span>
            <p className="text-sm text-text-muted">
              Se o aplicativo não abrir automaticamente em alguns segundos, toque no botão abaixo:
            </p>
            <a href={deepLinkUrl} className="block">
              <Button
                type="button"
                variant="primary"
                size="lg"
                fullWidth
                leftIcon={<FontAwesomeIcon icon={faArrowUpRightFromSquare} />}
              >
                Voltar para o aplicativo
              </Button>
            </a>
          </div>
        ) : (
          <div className="space-y-4">
            <Alert variant="info">
              Toque no botão abaixo e escolha sua conta Google. Assim que confirmar, você voltará
              automaticamente para o aplicativo.
            </Alert>
            <div className="py-2">
              <GoogleSignInButton
                forceWebGsi
                hideDivider
                onCredential={handleGoogleCredential}
              />
            </div>
          </div>
        )}
      </div>
    </AuthLayout>
  );
}
