import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  PermissionsAndroid,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { launchCamera, launchImageLibrary, type ImagePickerResponse } from 'react-native-image-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { authApi } from '../api';
import { useAuth } from '../auth/AuthContext';
import { getToken } from '../auth/tokenStorage';
import { API_BASE_URL } from '../config/env';
import { useCrmTheme } from '../crm/theme';
import { initials } from '../tasks/format';
import { ActionSheet } from '../tasks/ui/sheets';
import { CameraIcon, CloseIcon, EyeIcon, GalleryIcon, TrashIcon } from './icons';

/** "Bearer <token>" for loading the protected photo, once the token is read. */
function useAuthHeader(): string | null {
  const [header, setHeader] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    getToken().then((token) => alive && token && setHeader(`Bearer ${token}`));
    return () => {
      alive = false;
    };
  }, []);
  return header;
}

/** The signed-in user's photo source, or null when there is none (yet). Same in every app. */
export function useMyPhoto(): { uri: string; headers: { Authorization: string } } | null {
  const { user } = useAuth();
  const auth = useAuthHeader();
  if (!user?.has_avatar || !auth) return null;
  const v = encodeURIComponent(user.avatar_updated_at || '');
  return { uri: `${API_BASE_URL}/api/auth/me/avatar?v=${v}`, headers: { Authorization: auth } };
}

/**
 * The signed-in user's round avatar: their profile photo when they have one, otherwise `fallback`
 * (initials on `color`). Used on every Home header, the Switch app menu and the profiles, so a new
 * photo shows in Task Management and Leads alike.
 */
export function MyAvatar({
  size,
  color = '#2563EB',
  textColor = '#FFFFFF',
  style,
  fallback,
}: {
  size: number;
  color?: string;
  textColor?: string;
  style?: StyleProp<ViewStyle>;
  fallback?: React.ReactNode;
}) {
  const { user } = useAuth();
  const photo = useMyPhoto();
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [user?.avatar_updated_at]);
  const box = { width: size, height: size, borderRadius: size / 2 };
  if (!photo || failed) {
    return (
      <>
        {fallback ?? (
          <View style={[box, styles.center, { backgroundColor: color }, style]}>
            <Text style={[styles.initials, { fontSize: size * 0.36, color: textColor }]}>{initials(user?.name || '?')}</Text>
          </View>
        )}
      </>
    );
  }
  return <Image source={photo} style={[box, styles.photoBg, style as object]} onError={() => setFailed(true)} accessibilityIgnoresInvertColors />;
}

const PHOTO_OPTIONS = { mediaType: 'photo' as const, maxWidth: 800, maxHeight: 800, quality: 0.8 as const };

/**
 * The profile's big avatar with a camera badge. Tapping it offers: Take photo (camera), Choose from
 * gallery, View photo and Remove photo. A new photo is uploaded straight away (POST /api/auth/me/avatar)
 * and shows everywhere the user's avatar appears.
 */
export function ProfilePhotoEditor({ size = 88, ringColor }: { size?: number; ringColor?: string }) {
  const theme = useCrmTheme();
  const insets = useSafeAreaInsets();
  const { user, refreshUser } = useAuth();
  const photo = useMyPhoto();
  const [menu, setMenu] = useState(false);
  const [viewing, setViewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const has = !!user?.has_avatar;
  // A smaller badge pushed just outside the circle on small avatars, so it never covers the initials.
  const small = size < 80;
  const b = small ? 22 : 30;
  const badgeBox = { width: b, height: b, borderRadius: b / 2, right: small ? -6 : 0, bottom: small ? -4 : 2 };

  const fail = (msg: string) => Alert.alert('Profile photo', msg);

  const send = async (res: ImagePickerResponse) => {
    if (res.didCancel) return;
    if (res.errorCode) return fail(res.errorMessage || 'Could not open the photo.');
    const asset = res.assets?.[0];
    if (!asset?.uri) return;
    setBusy(true);
    try {
      await authApi.uploadAvatar({ uri: asset.uri, type: asset.type || 'image/jpeg', name: asset.fileName || 'photo.jpg' });
      await refreshUser();
    } catch (err) {
      fail((err as Error).message || 'Could not upload the photo.');
    } finally {
      setBusy(false);
    }
  };

  const takePhoto = async () => {
    if (Platform.OS === 'android') {
      const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA, {
        title: 'Camera',
        message: 'BestServe needs the camera to take your profile photo.',
        buttonPositive: 'Allow',
        buttonNegative: 'Not now',
      });
      if (granted !== PermissionsAndroid.RESULTS.GRANTED) return fail('Camera permission is needed to take a photo.');
    }
    send(await launchCamera({ ...PHOTO_OPTIONS, cameraType: 'front', saveToPhotos: false }));
  };
  const pickPhoto = async () => send(await launchImageLibrary({ ...PHOTO_OPTIONS, selectionLimit: 1 }));
  const removePhoto = () =>
    Alert.alert('Remove photo?', 'Your initials will show instead.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await authApi.deleteAvatar();
            await refreshUser();
          } catch (err) {
            fail((err as Error).message || 'Could not remove the photo.');
          } finally {
            setBusy(false);
          }
        },
      },
    ]);

  return (
    <>
      <Pressable
        onPress={() => setMenu(true)}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel={has ? 'Change profile photo' : 'Add a profile photo'}
        style={({ pressed }) => [{ width: size + 8, height: size + 8 }, styles.center, pressed && styles.pressed]}
      >
        <View style={[styles.ring, { width: size + 8, height: size + 8, borderRadius: (size + 8) / 2, borderColor: ringColor ?? theme.surface }]}>
          <MyAvatar size={size} color={theme.primary} />
          {busy && (
            <View style={[StyleSheet.absoluteFill, styles.center, styles.busy, { borderRadius: size / 2 }]}>
              <ActivityIndicator color="#FFFFFF" />
            </View>
          )}
        </View>
        <View style={[styles.badge, badgeBox, { backgroundColor: theme.primary, borderColor: theme.surface }]}>
          <CameraIcon size={small ? 12 : 15} color="#FFFFFF" />
        </View>
      </Pressable>

      <ActionSheet
        visible={menu}
        onClose={() => setMenu(false)}
        title="Profile photo"
        actions={[
          { key: 'camera', label: 'Take photo', icon: <CameraIcon size={18} color={theme.primary} />, onPress: takePhoto },
          { key: 'gallery', label: 'Choose from gallery', icon: <GalleryIcon size={18} color="#7C3AED" />, iconBg: theme.accentBg, onPress: pickPhoto },
          ...(has
            ? [
                { key: 'view', label: 'View photo', icon: <EyeIcon size={18} color="#0891B2" />, iconBg: theme.infoBg, onPress: () => setViewing(true) },
                { key: 'remove', label: 'Remove photo', icon: <TrashIcon size={18} color={theme.danger} />, danger: true, onPress: removePhoto },
              ]
            : []),
        ]}
      />

      {/* View photo: full screen, on black */}
      <Modal visible={viewing} transparent animationType="fade" onRequestClose={() => setViewing(false)} statusBarTranslucent>
        <View style={styles.viewer}>
          {!!photo && <Image source={photo} style={styles.full} resizeMode="contain" accessibilityIgnoresInvertColors />}
          <Pressable
            onPress={() => setViewing(false)}
            accessibilityRole="button"
            accessibilityLabel="Close"
            hitSlop={10}
            style={[styles.close, { top: insets.top + 12 }]}
          >
            <CloseIcon size={20} color="#FFFFFF" />
          </Pressable>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  initials: { fontWeight: '800', letterSpacing: 0.5 },
  photoBg: { backgroundColor: '#E8EDF6' },
  pressed: { opacity: 0.85 },
  ring: { borderWidth: 4, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  busy: { backgroundColor: 'rgba(0,0,0,0.35)' },
  badge: { position: 'absolute', right: 0, borderWidth: 2.5, alignItems: 'center', justifyContent: 'center' },
  viewer: { flex: 1, backgroundColor: '#000000', alignItems: 'center', justifyContent: 'center' },
  full: { width: '100%', height: '80%' },
  close: { position: 'absolute', right: 16, width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' },
});
