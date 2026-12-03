import { StatusBar } from 'expo-status-bar';
import {
  StyleSheet,
  SafeAreaView,
  Platform,
  BackHandler,
  Linking,
  View,
  Text,
  TouchableOpacity,
  ActivityIndicator,
} from 'react-native';
import { WebView } from 'react-native-webview';
import { useCameraPermissions, useMicrophonePermissions } from 'expo-camera';
import { useCallback, useEffect, useRef, useState } from 'react';

const PRODUCTION_URL = 'https://www.coisasdegaragem.com.br';
const APP_SCHEME = 'coisasdegaragem://';

function parseDeepLinkParams(url) {
  if (!url) return {};
  const queryIndex = url.indexOf('?');
  if (queryIndex === -1) return {};
  const query = url.slice(queryIndex + 1).split('#')[0];
  const params = {};
  for (const pair of query.split('&')) {
    if (!pair) continue;
    const [rawKey, ...rest] = pair.split('=');
    try {
      const key = decodeURIComponent(rawKey);
      const value = decodeURIComponent(rest.join('=') || '');
      params[key] = value;
    } catch {
      // Ignora pares malformados
    }
  }
  return params;
}

function getSafeRedirect(raw) {
  if (typeof raw !== 'string') return '/buyer/qr-scanner';
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return '/buyer/qr-scanner';
  }
  return trimmed;
}

export default function App() {
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [microphonePermission, requestMicrophonePermission] = useMicrophonePermissions();
  const [canGoBack, setCanGoBack] = useState(false);
  const [webViewUri, setWebViewUri] = useState(PRODUCTION_URL);
  const webViewRef = useRef(null);
  const lastHandledUrlRef = useRef(null);

  useEffect(() => {
    (async () => {
      if (!cameraPermission?.granted && cameraPermission?.canAskAgain) {
        await requestCameraPermission();
      }
      if (!microphonePermission?.granted && microphonePermission?.canAskAgain) {
        await requestMicrophonePermission();
      }
    })();
  }, [cameraPermission, microphonePermission]);

  const handleDeepLink = useCallback((url) => {
    if (!url || !url.startsWith(APP_SCHEME)) return;
    if (lastHandledUrlRef.current === url) return;
    lastHandledUrlRef.current = url;

    if (url.startsWith(`${APP_SCHEME}auth-callback`)) {
      const { credential, redirect } = parseDeepLinkParams(url);
      if (!credential) return;

      const safeRedirect = getSafeRedirect(redirect);
      const callbackUrl = `${PRODUCTION_URL}/auth/mobile-callback#credential=${encodeURIComponent(
        credential,
      )}&redirect=${encodeURIComponent(safeRedirect)}`;

      if (webViewRef.current) {
        webViewRef.current.injectJavaScript(
          `window.location.replace(${JSON.stringify(callbackUrl)}); true;`,
        );
      } else {
        setWebViewUri(callbackUrl);
      }
    }
  }, []);

  // Escuta retorno do navegador externo via deep link (warm resume e cold start)
  useEffect(() => {
    Linking.getInitialURL()
      .then((initialUrl) => {
        if (initialUrl) handleDeepLink(initialUrl);
      })
      .catch(() => {});

    const subscription = Linking.addEventListener('url', ({ url }) => {
      handleDeepLink(url);
    });

    return () => {
      subscription.remove();
    };
  }, [handleDeepLink]);

  // Trata o botão físico/gesto de "Voltar" no Android para navegar no histórico da WebView
  useEffect(() => {
    if (Platform.OS !== 'android') return;

    const onBackPress = () => {
      if (canGoBack && webViewRef.current) {
        webViewRef.current.goBack();
        return true;
      }
      return false;
    };

    const backHandlerSubscription = BackHandler.addEventListener(
      'hardwareBackPress',
      onBackPress,
    );

    return () => backHandlerSubscription.remove();
  }, [canGoBack]);

  const handleWebViewMessage = useCallback((event) => {
    try {
      const payload = JSON.parse(event.nativeEvent.data);
      if (payload?.type === 'GOOGLE_LOGIN_START') {
        const safeRedirect = getSafeRedirect(payload.redirect);
        const bridgeUrl = `${PRODUCTION_URL}/auth/mobile-google?redirect=${encodeURIComponent(
          safeRedirect,
        )}`;
        Linking.openURL(bridgeUrl).catch(() => {});
      }
    } catch {
      // Ignora mensagens que não são JSON da ponte
    }
  }, []);

  const handleShouldStartLoad = useCallback(
    (request) => {
      const url = request?.url || '';
      if (!url) return true;

      if (url.startsWith(APP_SCHEME)) {
        handleDeepLink(url);
        return false;
      }

      if (
        url.startsWith('mailto:') ||
        url.startsWith('tel:') ||
        url.startsWith('whatsapp:')
      ) {
        Linking.openURL(url).catch(() => {});
        return false;
      }

      return true;
    },
    [handleDeepLink],
  );

  const handleRetry = () => {
    if (webViewRef.current) {
      webViewRef.current.reload();
    }
  };

  const renderError = (errorDomain, errorCode, errorDesc) => {
    return (
      <View style={styles.errorContainer}>
        <View style={styles.errorCard}>
          <Text style={styles.errorTitle}>Não foi possível carregar</Text>
          <Text style={styles.errorMessage}>
            Verifique sua conexão com a internet ou tente novamente em alguns instantes.
          </Text>
          {__DEV__ && (
            <Text style={styles.errorDebug}>
              {errorDomain} ({errorCode}): {errorDesc}
            </Text>
          )}
          <TouchableOpacity style={styles.retryButton} onPress={handleRetry} activeOpacity={0.8}>
            <Text style={styles.retryButtonText}>Tentar Novamente</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  const renderLoading = () => (
    <View style={styles.loadingContainer}>
      <ActivityIndicator size="large" color="#5B61F4" />
      <Text style={styles.loadingText}>Carregando Coisas de Garagem...</Text>
    </View>
  );

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style="dark" backgroundColor="#ffffff" />
      <WebView
        ref={webViewRef}
        source={{ uri: webViewUri }}
        style={{ flex: 1 }}
        injectedJavaScriptBeforeContentLoaded="window.__CDG_MOBILE_APP__ = true; true;"
        onMessage={handleWebViewMessage}
        onShouldStartLoadWithRequest={handleShouldStartLoad}
        allowsInlineMediaPlayback={true}
        mediaPlaybackRequiresUserAction={false}
        javaScriptEnabled={true}
        domStorageEnabled={true}
        thirdPartyCookiesEnabled={true}
        sharedCookiesEnabled={true}
        pullToRefreshEnabled={true}
        startInLoadingState={true}
        renderLoading={renderLoading}
        renderError={renderError}
        onNavigationStateChange={(navState) => {
          setCanGoBack(navState.canGoBack);
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#ffffff',
    ...Platform.select({
      android: {
        // Evita sobreposição com a barra de status no Android
        paddingTop: 24,
      },
    }),
  },
  loadingContainer: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#ffffff',
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 1,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 15,
    color: '#64748B',
    fontWeight: '500',
  },
  errorContainer: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#F8FAFC',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    zIndex: 2,
  },
  errorCard: {
    backgroundColor: '#ffffff',
    padding: 24,
    borderRadius: 16,
    width: '100%',
    maxWidth: 360,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 12,
    elevation: 4,
  },
  errorTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 8,
    textAlign: 'center',
  },
  errorMessage: {
    fontSize: 14,
    color: '#64748B',
    textAlign: 'center',
    marginBottom: 20,
    lineHeight: 20,
  },
  errorDebug: {
    fontSize: 11,
    color: '#94A3B8',
    textAlign: 'center',
    marginBottom: 16,
    fontFamily: Platform.select({ ios: 'Courier', android: 'monospace' }),
  },
  retryButton: {
    backgroundColor: '#5B61F4',
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 10,
    width: '100%',
    alignItems: 'center',
  },
  retryButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
});
