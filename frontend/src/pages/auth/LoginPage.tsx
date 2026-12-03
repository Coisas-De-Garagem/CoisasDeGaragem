import { useCallback, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { LoginForm } from '@/components/auth/LoginForm';
import { AuthLayout } from '@/components/auth/AuthLayout';
import { GoogleSignInButton } from '@/components/auth/GoogleSignInButton';
import { useUIStore } from '@/store/uiStore';
import { makeNotifier } from '@/utils/notifications';
import type { LoginFormData } from '@/utils/validationSchemas';

export default function LoginPage() {
  const { login, loginWithGoogle } = useAuth();
  const location = useLocation();
  const [loading, setLoading] = useState(false);
  const { addNotification } = useUIStore();
  const notify = useMemo(() => makeNotifier(addNotification), [addNotification]);
  const registerLink = location.search ? `/auth/register${location.search}` : '/auth/register';

  const handleGoogleCredential = useCallback(
    async (credential: string) => {
      setLoading(true);
      try {
        await loginWithGoogle(credential);
      } catch (err) {
        notify('error', 'Erro', err instanceof Error ? err.message : 'Erro ao fazer login com o Google');
      } finally {
        setLoading(false);
      }
    },
    [loginWithGoogle, notify],
  );

  const handleMockGoogleLogin = useCallback(async () => {
    setLoading(true);
    try {
      await loginWithGoogle('mock-google-token');
    } catch (err) {
      notify('error', 'Erro', err instanceof Error ? err.message : 'Erro ao fazer login simulado');
    } finally {
      setLoading(false);
    }
  }, [loginWithGoogle, notify]);

  const handleSubmit = async (data: LoginFormData) => {
    setLoading(true);
    try {
      await login(data.email, data.password);
    } catch (err) {
      notify('error', 'Erro', err instanceof Error ? err.message : 'Erro ao fazer login');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout
      title="Entrar"
      subtitle="Acesse sua conta para continuar"
      footer={
        <>
          Não tem uma conta?{' '}
          <Link to={registerLink} className="text-primary font-medium hover:underline">
            Cadastre-se
          </Link>
        </>
      }
    >
      <LoginForm onSubmit={handleSubmit} isLoading={loading} />

      <GoogleSignInButton
        onCredential={handleGoogleCredential}
        onMockLogin={handleMockGoogleLogin}
        disabled={loading}
        dividerBgClass="bg-background"
      />
    </AuthLayout>
  );
}
