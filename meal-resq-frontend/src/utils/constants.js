import { Platform, NativeModules } from 'react-native';
import Constants from 'expo-constants';

const getConfiguredLanIp = () => {
  return (
    Constants.expoConfig?.extra?.lanIp ||
    Constants.manifest?.extra?.lanIp ||
    Constants.manifest2?.extra?.expoClient?.extra?.lanIp ||
    null
  );
};

const getBundlerHostIp = () => {
  const hostUri =
    Constants.expoConfig?.hostUri ||
    Constants.expoGoConfig?.debuggerHost ||
    Constants.manifest?.debuggerHost ||
    Constants.manifest2?.extra?.expoGo?.developer?.tool ||
    null;

  if (hostUri) {
    const ip = hostUri.split(':')[0];
    if (ip && ip !== 'localhost' && ip !== '127.0.0.1' && !ip.includes('exp.direct') && !ip.includes('ngrok')) {
      return ip;
    }
  }

  const scriptURL = NativeModules?.SourceCode?.scriptURL;
  if (scriptURL && typeof scriptURL === 'string') {
    const match = scriptURL.match(/^https?:\/\/([^:/]+)/i);
    const ip = match?.[1];
    if (ip && ip !== 'localhost' && ip !== '127.0.0.1' && !ip.includes('exp.direct') && !ip.includes('ngrok')) {
      return ip;
    }
  }

  return null;
};

const getInitialBaseUrl = () => {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const host = window.location.hostname || 'localhost';
    return `http://${host}:8000`;
  }

  const bundlerIp = getBundlerHostIp();
  if (bundlerIp) {
    return `http://${bundlerIp}:8000`;
  }

  const lanIp = getConfiguredLanIp();
  if (lanIp) {
    return `http://${lanIp}:8000`;
  }

  return 'http://10.232.221.98:8000';
};

const detectedPrimary = getInitialBaseUrl();
const configuredLanIp = getConfiguredLanIp();

export const AppConstants = {
  baseUrl: detectedPrimary,
  fallbackUrls: [
    detectedPrimary,
    ...(configuredLanIp ? [`http://${configuredLanIp}:8000`] : []),
    'http://10.232.221.98:8000',
    'http://localhost:8000',
    'http://127.0.0.1:8000',
    'http://10.0.2.2:8000',
    'http://192.168.1.10:8000',
    'http://192.168.1.5:8000',
  ],
  appName: 'Meal_ResQ',
  tagline: 'Rescuing Food, Enriching Lives',
};




