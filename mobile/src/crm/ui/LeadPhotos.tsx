import React, { useEffect, useState } from 'react';
import {
  Image,
  Modal,
  PermissionsAndroid,
  Platform,
  Pressable,
  Text,
  View,
  type ImageSourcePropType,
} from 'react-native';
import {
  launchCamera,
  launchImageLibrary,
  type ImagePickerResponse,
} from 'react-native-image-picker';
import { crmApi } from '../../api';
import { getToken } from '../../auth/tokenStorage';
import { AlertCircleIcon, CameraIcon, ChevronLeftIcon, ChevronRightIcon, CloseIcon, EyeIcon, GalleryIcon } from '../../components/icons';
import { API_BASE_URL } from '../../config/env';
import { radii, spacing, typography } from '../../theme';
import { newClientRef } from '../leadHelpers';
import { useCrmStyles, type CrmTheme } from '../theme';
import {
  MAX_LEAD_PHOTOS,
  type LeadPhoto,
  type LocalLeadPhoto,
} from '../types';
import { CrmSkeleton } from './CrmScreen';

const THUMB = 84;

const factory = (t: CrmTheme) => ({
  buttons: { flexDirection: 'row' as const, gap: spacing.sm },
  addButton: {
    flex: 1,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    gap: spacing.xs,
    minHeight: 48,
    borderRadius: radii.lg,
    borderWidth: 1.5,
    borderStyle: 'dashed' as const,
    borderColor: t.primary,
    backgroundColor: t.primarySoftBg,
  },
  addButtonOff: { opacity: 0.45 },
  addText: { ...typography.captionMedium, color: t.primary },
  // No photo yet when one is needed: red buttons and the message in a red box.
  addButtonError: { borderColor: t.danger, backgroundColor: t.dangerBg },
  addTextError: { color: t.dangerText },
  errorBox: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: spacing.xs,
    marginTop: spacing.sm,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    backgroundColor: t.dangerBg,
  },
  errorText: { ...typography.bodyMedium, color: t.dangerText, flex: 1 },
  pressed: { opacity: 0.8 },
  hint: { ...typography.caption, color: t.textMuted, marginTop: spacing.sm },
  grid: {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    gap: spacing.sm,
  },
  gridBelowButtons: { marginTop: spacing.md },
  savedGrid: { marginBottom: spacing.md },
  thumbWrap: { width: THUMB, height: THUMB },
  thumb: {
    width: THUMB,
    height: THUMB,
    borderRadius: radii.md,
    backgroundColor: t.surfaceAlt,
  },
  remove: {
    position: 'absolute' as const,
    top: -6,
    right: -6,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: t.danger,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    borderWidth: 2,
    borderColor: t.surface,
  },
  empty: { ...typography.caption, color: t.textMuted },
  viewer: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.94)',
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  viewerImage: { width: '100%' as const, height: '100%' as const },
  viewerClose: {
    position: 'absolute' as const,
    top: 44,
    right: spacing.lg,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  // Full-screen viewer: previous / next and "2 / 5".
  viewerNav: {
    position: 'absolute' as const,
    top: '50%' as const,
    marginTop: -24,
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  viewerPrev: { left: spacing.md },
  viewerNext: { right: spacing.md },
  viewerCount: {
    position: 'absolute' as const,
    bottom: 48,
    ...typography.bodyMedium,
    color: '#FFFFFF',
  },
  // The eye on each thumbnail, so it is clear a photo can be opened.
  viewBadge: {
    position: 'absolute' as const,
    left: 4,
    bottom: 4,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
});

/** The eye in a thumbnail's corner: the whole thumbnail is the button. */
function ViewBadge() {
  const { styles } = useCrmStyles(factory);
  return (
    <View style={styles.viewBadge} pointerEvents="none">
      <EyeIcon size={14} color="#FFFFFF" />
    </View>
  );
}

/** A photo full screen, with previous / next and a counter when there are more. */
function PhotoViewer({
  sources,
  index,
  onIndex,
  onClose,
}: {
  sources: ImageSourcePropType[];
  index: number | null;
  onIndex: (index: number) => void;
  onClose: () => void;
}) {
  const { styles } = useCrmStyles(factory);
  const count = sources.length;
  const current = index !== null && index < count ? index : null;
  return (
    <Modal visible={current !== null} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.viewer}>
        {current !== null && <Image source={sources[current]} style={styles.viewerImage} resizeMode="contain" />}
        {current !== null && count > 1 && (
          <>
            {current > 0 && (
              <Pressable onPress={() => onIndex(current - 1)} accessibilityRole="button" accessibilityLabel="Previous photo" style={[styles.viewerNav, styles.viewerPrev]}>
                <ChevronLeftIcon size={24} color="#FFFFFF" />
              </Pressable>
            )}
            {current < count - 1 && (
              <Pressable onPress={() => onIndex(current + 1)} accessibilityRole="button" accessibilityLabel="Next photo" style={[styles.viewerNav, styles.viewerNext]}>
                <ChevronRightIcon size={24} color="#FFFFFF" />
              </Pressable>
            )}
            <Text style={styles.viewerCount}>
              {current + 1} / {count}
            </Text>
          </>
        )}
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close photo" style={styles.viewerClose}>
          <CloseIcon size={20} color="#FFFFFF" />
        </Pressable>
      </View>
    </Modal>
  );
}

function toLocalPhotos(response: ImagePickerResponse): LocalLeadPhoto[] {
  return (response.assets ?? [])
    .filter(a => !!a.uri)
    .map(a => ({
      ref: newClientRef(),
      uri: a.uri as string,
      name: a.fileName || `photo-${Date.now()}.jpg`,
      type: a.type || 'image/jpeg',
    }));
}

// Resized on the phone before upload: a site photo does not need full camera resolution.
const PICKER_OPTIONS = {
  mediaType: 'photo' as const,
  quality: 0.7 as const,
  maxWidth: 1920,
  maxHeight: 1920,
};

interface LeadPhotoPickerProps {
  photos: LocalLeadPhoto[];
  onChange: (photos: LocalLeadPhoto[]) => void;
  /** Something the rep should know (permission denied, the camera would not open). */
  onProblem: (message: string) => void;
  /** How many may be picked here - fewer than MAX_LEAD_PHOTOS when the lead already has some saved. */
  max?: number;
  /** At least one photo is needed (a new lead): the hint says so instead of "optional". */
  required?: boolean;
  /** What is wrong (no photo added): the buttons turn red and this shows under them. */
  error?: string;
}

/** "Take photo" / "From gallery" plus the photos picked so far, each removable. Up to MAX_LEAD_PHOTOS. */
export function LeadPhotoPicker({
  photos,
  onChange,
  onProblem,
  max = MAX_LEAD_PHOTOS,
  required = false,
  error,
}: LeadPhotoPickerProps) {
  const { styles, theme } = useCrmStyles(factory);
  const remaining = max - photos.length;
  const full = remaining <= 0;
  const [viewing, setViewing] = useState<number | null>(null);

  function add(response: ImagePickerResponse) {
    if (response.didCancel) return;
    if (response.errorCode) {
      onProblem(
        response.errorCode === 'camera_unavailable'
          ? 'No camera is available on this device.'
          : 'Could not get the photo. Please try again.',
      );
      return;
    }
    onChange([...photos, ...toLocalPhotos(response)].slice(0, max));
  }

  async function takePhoto() {
    if (Platform.OS === 'android') {
      const granted = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.CAMERA,
      );
      if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
        onProblem('Camera permission was denied.');
        return;
      }
    }
    try {
      add(await launchCamera(PICKER_OPTIONS));
    } catch {
      onProblem('Could not open the camera.');
    }
  }

  async function pickFromGallery() {
    try {
      add(
        await launchImageLibrary({
          ...PICKER_OPTIONS,
          selectionLimit: remaining,
        }),
      );
    } catch {
      onProblem('Could not open the gallery.');
    }
  }

  return (
    <View>
      <View style={styles.buttons}>
        <Pressable
          onPress={takePhoto}
          disabled={full}
          accessibilityRole="button"
          accessibilityLabel="Take a photo"
          testID="photo-camera"
          style={({ pressed }) => [
            styles.addButton,
            !!error && styles.addButtonError,
            full && styles.addButtonOff,
            pressed && styles.pressed,
          ]}
        >
          <CameraIcon size={18} color={error ? theme.dangerText : theme.primary} />
          <Text style={[styles.addText, !!error && styles.addTextError]}>Take photo</Text>
        </Pressable>
        <Pressable
          onPress={pickFromGallery}
          disabled={full}
          accessibilityRole="button"
          accessibilityLabel="Choose photos from the gallery"
          testID="photo-gallery"
          style={({ pressed }) => [
            styles.addButton,
            !!error && styles.addButtonError,
            full && styles.addButtonOff,
            pressed && styles.pressed,
          ]}
        >
          <GalleryIcon size={18} color={error ? theme.dangerText : theme.primary} />
          <Text style={[styles.addText, !!error && styles.addTextError]}>From gallery</Text>
        </Pressable>
      </View>

      {!!error && (
        <View style={styles.errorBox} accessibilityLiveRegion="polite" testID="photo-error">
          <AlertCircleIcon size={18} color={theme.dangerText} />
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}

      {photos.length > 0 && (
        <View style={[styles.grid, styles.gridBelowButtons]}>
          {photos.map((photo, index) => (
            <View key={photo.ref} style={styles.thumbWrap}>
              <Pressable onPress={() => setViewing(index)} accessibilityRole="imagebutton" accessibilityLabel={`View photo ${index + 1}`}>
                <Image source={{ uri: photo.uri }} style={styles.thumb} />
                <ViewBadge />
              </Pressable>
              <Pressable
                onPress={() => onChange(photos.filter(p => p.ref !== photo.ref))}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={`Remove photo ${index + 1}`}
                style={styles.remove}
              >
                <CloseIcon size={12} color="#FFFFFF" />
              </Pressable>
            </View>
          ))}
        </View>
      )}
      <PhotoViewer sources={photos.map(p => ({ uri: p.uri }))} index={viewing} onIndex={setViewing} onClose={() => setViewing(null)} />

      <Text style={styles.hint}>
        {full
          ? `That is the most a lead can have (${MAX_LEAD_PHOTOS} photos).`
          : max < MAX_LEAD_PHOTOS
          ? `${photos.length} new photo${photos.length === 1 ? '' : 's'} added - room for ${remaining} more.`
          : `${photos.length} of ${MAX_LEAD_PHOTOS} photos added (${required ? 'at least 1 needed' : 'optional'}).`}
      </Text>
    </View>
  );
}

/** Thumbnails that open full-screen on tap. */
function PhotoThumbs({
  sources,
}: {
  sources: { key: string; source: ImageSourcePropType }[];
}) {
  const { styles } = useCrmStyles(factory);
  const [viewing, setViewing] = useState<number | null>(null);

  return (
    <View style={styles.grid}>
      {sources.map((item, index) => (
        <Pressable
          key={item.key}
          onPress={() => setViewing(index)}
          accessibilityRole="imagebutton"
          accessibilityLabel={`View photo ${index + 1}`}
        >
          <Image source={item.source} style={styles.thumb} />
          <ViewBadge />
        </Pressable>
      ))}
      <PhotoViewer sources={sources.map(s => s.source)} index={viewing} onIndex={setViewing} onClose={() => setViewing(null)} />
    </View>
  );
}

/**
 * A saved lead's photos while it is being edited: each one can be marked for removal. Nothing is
 * deleted here - the form removes them from the server when the changes are saved.
 */
export function SavedLeadPhotos({
  leadId,
  photos,
  onRemove,
}: {
  leadId: string;
  photos: LeadPhoto[];
  onRemove: (photoId: string) => void;
}) {
  const { styles } = useCrmStyles(factory);
  const [authHeader, setAuthHeader] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getToken().then(token => {
      if (!cancelled && token) setAuthHeader(`Bearer ${token}`);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const [viewing, setViewing] = useState<number | null>(null);

  if (photos.length === 0) return null;
  const sources = photos.map(photo => ({
    uri: `${API_BASE_URL}${crmApi.leadPhotoViewPath(leadId, photo.id)}`,
    headers: authHeader ? { Authorization: authHeader } : undefined,
  }));
  return (
    <View style={[styles.grid, styles.savedGrid]}>
      {photos.map((photo, index) => (
        <View key={photo.id} style={styles.thumbWrap}>
          {authHeader ? (
            <Pressable onPress={() => setViewing(index)} accessibilityRole="imagebutton" accessibilityLabel={`View saved photo ${index + 1}`}>
              <Image source={sources[index]} style={styles.thumb} />
              <ViewBadge />
            </Pressable>
          ) : (
            <View style={styles.thumb} />
          )}
          <Pressable
            onPress={() => onRemove(photo.id)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={`Remove saved photo ${index + 1}`}
            style={styles.remove}
          >
            <CloseIcon size={12} color="#FFFFFF" />
          </Pressable>
        </View>
      ))}
      <PhotoViewer sources={sources} index={viewing} onIndex={setViewing} onClose={() => setViewing(null)} />
    </View>
  );
}

/** Photos that are still only on this phone (the review step, or a lead waiting to be sent). */
/** A lead's saved photos as thumbnails (read-only: the review page of an edit). */
export function KeptLeadPhotos({ leadId, photos }: { leadId: string; photos: LeadPhoto[] }) {
  const [authHeader, setAuthHeader] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    getToken().then(token => {
      if (!cancelled && token) setAuthHeader(`Bearer ${token}`);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  if (photos.length === 0 || !authHeader) return null;
  return (
    <PhotoThumbs
      sources={photos.map(photo => ({
        key: photo.id,
        source: { uri: `${API_BASE_URL}${crmApi.leadPhotoViewPath(leadId, photo.id)}`, headers: { Authorization: authHeader } },
      }))}
    />
  );
}

export function LocalLeadPhotos({ photos }: { photos: LocalLeadPhoto[] }) {
  return (
    <PhotoThumbs
      sources={photos.map(p => ({ key: p.ref, source: { uri: p.uri } }))}
    />
  );
}

/**
 * A saved lead's photos, loaded from the server. The view URL sits behind the same Bearer auth
 * as every other request, so each <Image> carries the token in its own headers.
 */
export function ServerLeadPhotos({ leadId }: { leadId: string }) {
  const { styles } = useCrmStyles(factory);
  const [photos, setPhotos] = useState<LeadPhoto[] | null>(null);
  const [authHeader, setAuthHeader] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setPhotos(null);
    setFailed(false);
    Promise.all([crmApi.listLeadPhotos(leadId), getToken()])
      .then(([list, token]) => {
        if (cancelled) return;
        setPhotos(list);
        setAuthHeader(token ? `Bearer ${token}` : null);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [leadId]);

  if (failed) {
    return <Text style={styles.empty}>The photos could not be loaded.</Text>;
  }
  if (photos === null) {
    return <CrmSkeleton width={THUMB} height={THUMB} radius={radii.md} />;
  }
  if (photos.length === 0) {
    return <Text style={styles.empty}>No photos were added to this lead.</Text>;
  }

  return (
    <PhotoThumbs
      sources={photos.map(p => ({
        key: p.id,
        source: {
          uri: `${API_BASE_URL}${crmApi.leadPhotoViewPath(leadId, p.id)}`,
          headers: authHeader ? { Authorization: authHeader } : undefined,
        },
      }))}
    />
  );
}
