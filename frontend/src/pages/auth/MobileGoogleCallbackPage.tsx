import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AuthLayout } from '@/components/auth/AuthLayout';
import { Spinner } from '@/components/common/Spinner';
import { Alert } from '@/components/common/Alert';
import { Button } from '@/components/common/Button';
import { useAuth, getSafeRedirectPath } from '@/hooks/useAuth';

/**
 * Rota aberta dentro da WebView do APK após o retorno do deep link `coisasdegaragem://auth-callback`.
 * Lê a credencial do fragmento `#` (que nunca é enviado ao servidor), autentica via API e redireciona.
 */
export default function MobileGoogleCallbackPage() {
  const { loginWithGoogle } = useAuth({ redirect: false });
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const processedRef = useRef(false);

  useEffect(() => {
    if (processedRef.current) return;
    processedRef.current = true;

    const rawHash = window.location.hash.replace(/^#/, '');
    const hashParams = new URLSearchParams(rawHash);
    const searchParams = new URLSearchParams(window.location.search);

    const credential = hashParams.get('credential') || searchParams.get('credential');
    const targetRedirect =
      getSafeRedirectPath(hashParams.get('redirect') || searchParams.get('redirect')) ||
      '/buyer/qr-scanner';

    // Remove o token da URL imediatamente para não ficar no histórico
    window.history.replaceState(null, '', '/auth/mobile-callback');

    if (!credential) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setError('Credencial do Google ausente ou expirada. Tente entrar novamente.');
      return;
    }

    const completeLogin = async () => {
      try {
        await loginWithGoogle(credential);
        navigate(targetRedirect, { replace: true });
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Não foi possível concluir o login com o Google.',
        );
      }
    };

    void completeLogin();
  }, [loginWithGoogle, navigate]);

  return (
    <AuthLayout
      title={error ? 'Erro ao entrar' : 'Finalizando login'}
      subtitle={
        error
          ? 'Não conseguimos autenticar sua conta Google'
          : 'Aguarde um instante enquanto preparamos sua sessão...'
      }
    >
      {error ? (
        <div className="space-y-4">
          <Alert variant="error">{error}</Alert>
          <Button
            variant="primary"
            fullWidth
            onClick={() => navigate('/auth/login', { replace: true })}
          >
            Voltar para o login
          </Button>
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center py-8 gap-3 text-primary">
          <Spinner size="lg" />
          <p className="text-sm text-text-muted">Autenticando com Google...</p>
        </div>
      )}
    </AuthLayout>
  );
}
