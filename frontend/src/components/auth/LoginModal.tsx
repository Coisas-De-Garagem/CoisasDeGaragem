import { useCallback, useState } from 'react';
import { Modal } from '@/components/common/Modal';
import { LoginForm } from '@/components/auth/LoginForm';
import { Alert } from '@/components/common/Alert';
import { GoogleSignInButton } from '@/components/auth/GoogleSignInButton';
import { useAuth } from '@/hooks/useAuth';
import type { LoginFormData } from '@/utils/validationSchemas';
import { Link } from 'react-router-dom';

interface LoginModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

export function LoginModal({ isOpen, onClose, onSuccess }: LoginModalProps) {
  // Use useAuth with redirect disabled since we want to stay on the same page
  const { login, loginWithGoogle } = useAuth({ redirect: false });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleGoogleCredential = useCallback(
    async (credential: string) => {
      setError('');
      setLoading(true);
      try {
        await loginWithGoogle(credential);
        onSuccess?.();
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erro ao fazer login com o Google');
      } finally {
        setLoading(false);
      }
    },
    [loginWithGoogle, onClose, onSuccess],
  );

  const handleMockGoogleLogin = useCallback(async () => {
    setError('');
    setLoading(true);
    try {
      await loginWithGoogle('mock-google-token');
      onSuccess?.();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao fazer login simulado');
    } finally {
      setLoading(false);
    }
  }, [loginWithGoogle, onClose, onSuccess]);

  const handleSubmit = async (data: LoginFormData) => {
    setError('');
    setLoading(true);
    try {
      await login(data.email, data.password);
      onSuccess?.();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao fazer login');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Entre na sua conta"
      size="md"
    >
      <div className="space-y-4">
        <p className="text-sm text-text-muted">
          Faça login para continuar.
        </p>

        {error && (
          <Alert variant="error" dismissible onDismiss={() => setError('')}>
            {error}
          </Alert>
        )}

        <LoginForm onSubmit={handleSubmit} isLoading={loading} />

        <GoogleSignInButton
          active={isOpen}
          onCredential={handleGoogleCredential}
          onMockLogin={handleMockGoogleLogin}
          disabled={loading}
          dividerBgClass="bg-surface"
        />

        <div className="mt-4 text-center text-sm text-text-muted">
          Não tem uma conta?{' '}
          <Link to="/auth/register" className="text-primary font-medium hover:underline" onClick={onClose}>
            Cadastre-se
          </Link>
        </div>
      </div>
    </Modal>
  );
}
