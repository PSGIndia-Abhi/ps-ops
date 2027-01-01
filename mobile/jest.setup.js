/* eslint-env jest */
/**
 * Native modules that don't exist in the Jest (Node) environment. Each
 * library ships either its own official Jest shim (gesture-handler) or is
 * simple enough to hand-mock (keychain) - this is the standard pattern for
 * bare React Native projects, not app-specific test hacks.
 */
import 'react-native-gesture-handler/jestSetup';

jest.mock('react-native-keychain', () => ({
  setGenericPassword: jest.fn(() => Promise.resolve(true)),
  getGenericPassword: jest.fn(() => Promise.resolve(false)),
  resetGenericPassword: jest.fn(() => Promise.resolve(true)),
}));

jest.mock('@react-native-firebase/messaging', () => ({
  getMessaging: jest.fn(() => ({})),
  getToken: jest.fn(() => Promise.resolve('test-token')),
  getInitialNotification: jest.fn(() => Promise.resolve(null)),
  onMessage: jest.fn(() => () => {}),
  onNotificationOpenedApp: jest.fn(() => () => {}),
  onTokenRefresh: jest.fn(() => () => {}),
  setBackgroundMessageHandler: jest.fn(),
}));

jest.mock('@react-native-community/geolocation', () => ({
  getCurrentPosition: jest.fn(),
  watchPosition: jest.fn(),
  clearWatch: jest.fn(),
  setRNConfiguration: jest.fn(),
}));

jest.mock('react-native-image-picker', () => ({
  launchCamera: jest.fn(() => Promise.resolve({ didCancel: true })),
  launchImageLibrary: jest.fn(() => Promise.resolve({ didCancel: true })),
}));

jest.mock('@react-native-documents/picker', () => ({
  pick: jest.fn(() => Promise.resolve([])),
  isErrorWithCode: jest.fn(() => false),
  errorCodes: { OPERATION_CANCELED: 'OPERATION_CANCELED' },
}));

function mockSound() {
  return {
    startRecorder: jest.fn(() => Promise.resolve('')),
    stopRecorder: jest.fn(() => Promise.resolve('')),
    pauseRecorder: jest.fn(() => Promise.resolve('')),
    resumeRecorder: jest.fn(() => Promise.resolve('')),
    addRecordBackListener: jest.fn(),
    removeRecordBackListener: jest.fn(),
    startPlayer: jest.fn(() => Promise.resolve('')),
    stopPlayer: jest.fn(() => Promise.resolve('')),
    pausePlayer: jest.fn(() => Promise.resolve('')),
    resumePlayer: jest.fn(() => Promise.resolve('')),
    addPlayBackListener: jest.fn(),
    removePlayBackListener: jest.fn(),
    addPlaybackEndListener: jest.fn(),
    removePlaybackEndListener: jest.fn(),
  };
}

jest.mock('react-native-nitro-sound', () => ({
  createSound: jest.fn(() => mockSound()),
  Sound: mockSound(),
}));

// This app's own native module (android/.../locationenabler) - not a package, so it's mocked via
// NativeModules directly rather than jest.mock('some-package').
require('react-native').NativeModules.LocationEnabler = {
  promptForEnableLocationIfNeeded: jest.fn(() => Promise.resolve('already-enabled')),
};

jest.mock('react-native-contacts', () => ({
  __esModule: true,
  default: {
    checkPermission: jest.fn(() => Promise.resolve('denied')),
    requestPermission: jest.fn(() => Promise.resolve('denied')),
    getAllWithoutPhotos: jest.fn(() => Promise.resolve([])),
  },
}));

jest.mock('react-native-razorpay', () => ({
  __esModule: true,
  default: { open: jest.fn(() => Promise.reject({ code: 0, description: 'Payment Cancelled' })) },
}));

jest.mock('react-native-blob-util', () => ({
  __esModule: true,
  default: {
    config: jest.fn(() => ({ fetch: jest.fn(() => Promise.reject(new Error('No downloads in tests'))) })),
    fs: {
      dirs: { CacheDir: '/cache' },
      exists: jest.fn(() => Promise.resolve(false)),
      readFile: jest.fn(() => Promise.resolve('')),
      writeFile: jest.fn(() => Promise.resolve(0)),
      unlink: jest.fn(() => Promise.resolve()),
    },
    android: { actionViewIntent: jest.fn(() => Promise.resolve(true)) },
    MediaCollection: { copyToMediaStore: jest.fn(() => Promise.resolve('')) },
  },
}));
