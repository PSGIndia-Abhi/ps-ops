import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Modal, PermissionsAndroid, Platform, Pressable, Text, View } from 'react-native';
import { launchCamera, launchImageLibrary, type ImagePickerResponse } from 'react-native-image-picker';
import { getToken } from '../auth/tokenStorage';
import { CameraIcon, CloseIcon, GalleryIcon } from '../components/icons';
import { RepeatIcon } from '../tasks/ui/taskIcons';
import { API_BASE_URL } from '../config/env';
import { newClientRef } from '../crm/leadHelpers';
import { useCrmStyles, type CrmTheme } from '../crm/theme';
import { CrmSkeleton } from '../crm/ui/CrmScreen';
import { CheckIcon } from '../crm/ui/crmIcons';
import { radii, spacing, typography } from '../theme';
import * as api from './api';
import { errorMessage, GradientFill } from './ui';

const THUMB = 76;

const factory = (t: CrmTheme) => ({
  card: {
    backgroundColor: t.surface,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: t.border,
    padding: spacing.lg,
    marginBottom: spacing.md,
    ...t.cardShadow,
  },
  cardMissing: { borderColor: t.danger },
  head: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.md },
  headIcon: { width: 40, height: 40, borderRadius: 13, overflow: 'hidden' as const, alignItems: 'center' as const, justifyContent: 'center' as const },
  headText: { flex: 1 },
  title: { ...typography.bodyMedium, fontWeight: '700' as const, color: t.textPrimary },
  sub: { ...typography.caption, color: t.textMuted, marginTop: 1 },
  count: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 4, paddingHorizontal: spacing.sm + 2, paddingVertical: 4, borderRadius: radii.pill },
  countText: { ...typography.captionMedium, fontWeight: '700' as const },
  error: { ...typography.caption, color: t.danger, marginTop: spacing.sm },

  grid: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: spacing.sm, marginTop: spacing.md },
  thumbWrap: { width: THUMB, height: THUMB },
  thumb: { width: THUMB, height: THUMB, borderRadius: radii.md, backgroundColor: t.surfaceAlt },
  thumbOverlay: {
    position: 'absolute' as const,
    top: 0,
    left: 0,
    width: THUMB,
    height: THUMB,
    borderRadius: radii.md,
    backgroundColor: 'rgba(15,23,42,0.45)',
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  retryText: { ...typography.caption, color: '#FFFFFF', fontWeight: '700' as const, marginTop: 2 },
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

  buttons: { flexDirection: 'row' as const, gap: spacing.sm, marginTop: spacing.md },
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
  pressed: { opacity: 0.8 },

  viewer: { flex: 1, backgroundColor: 'rgba(0,0,0,0.94)', alignItems: 'center' as const, justifyContent: 'center' as const },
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
  empty: { ...typography.caption, color: t.textMuted },
});

// A site photo does not need full camera resolution: resized on the phone before upload.
const PICKER_OPTIONS = { mediaType: 'photo' as const, quality: 0.7 as const, maxWidth: 1920, maxHeight: 1920 };

interface Pending {
  ref: string;
  uri: string;
  name: string;
  type: string;
  failed: boolean;
}

export interface VisitPhotoState {
  saved: number;
  uploading: boolean;
}

/** One authed image source per saved photo. */
function useAuthHeader(): string | null {
  const [header, setHeader] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    getToken().then((token) => {
      if (!cancelled && token) setHeader(`Bearer ${token}`);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return header;
}

function FullScreen({ uri, headers, onClose }: { uri: string | null; headers?: Record<string, string>; onClose: () => void }) {
  const { styles } = useCrmStyles(factory);
  return (
    <Modal visible={uri !== null} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.viewer}>
        {uri !== null && <Image source={{ uri, headers }} style={styles.viewerImage} resizeMode="contain" />}
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close photo" style={styles.viewerClose}>
          <CloseIcon size={20} color="#FFFFFF" />
        </Pressable>
      </View>
    </Modal>
  );
}

/**
 * Site photos while the visit is on: each photo is uploaded the moment it is taken, so nothing is
 * lost if the app closes. At least one is needed before the visit can be ended (the server checks too).
 */
export function VisitPhotosCard({
  meetingId,
  missing,
  onChange,
}: {
  meetingId: string;
  /** End visit was tapped with no photo: the card shows it in red. */
  missing: boolean;
  onChange: (state: VisitPhotoState) => void;
}) {
  const { styles, theme } = useCrmStyles(factory);
  const auth = useAuthHeader();
  const [saved, setSaved] = useState<api.VisitPhoto[] | null>(null);
  const [pending, setPending] = useState<Pending[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    let cancelled = false;
    api
      .listVisitPhotos(meetingId)
      .then((list) => !cancelled && setSaved(list))
      .catch(() => !cancelled && (setSaved([]), setProblem('Saved photos could not be loaded. Pull down to refresh.')));
    return () => {
      cancelled = true;
    };
  }, [meetingId]);

  const savedCount = saved?.length ?? 0;
  const uploading = pending.some((p) => !p.failed);
  useEffect(() => {
    onChangeRef.current({ saved: savedCount, uploading });
  }, [savedCount, uploading]);

  const upload = useCallback(
    async (photo: Pending) => {
      setPending((list) => list.map((p) => (p.ref === photo.ref ? { ...p, failed: false } : p)));
      try {
        const row = await api.uploadVisitPhoto(meetingId, photo);
        setSaved((list) => (list && list.some((s) => s.id === row.id) ? list : [...(list ?? []), row]));
        setPending((list) => list.filter((p) => p.ref !== photo.ref));
      } catch (err) {
        setProblem(errorMessage(err, 'A photo did not upload. Tap it to try again.'));
        setPending((list) => list.map((p) => (p.ref === photo.ref ? { ...p, failed: true } : p)));
      }
    },
    [meetingId],
  );

  const total = savedCount + pending.length;
  const remaining = api.MAX_VISIT_PHOTOS - total;
  const full = remaining <= 0;

  const add = (response: ImagePickerResponse) => {
    if (response.didCancel) return;
    if (response.errorCode) {
      setProblem(response.errorCode === 'camera_unavailable' ? 'No camera is available on this device.' : 'Could not get the photo. Please try again.');
      return;
    }
    setProblem(null);
    const picked: Pending[] = (response.assets ?? [])
      .filter((a) => !!a.uri)
      .slice(0, Math.max(0, remaining))
      .map((a) => ({ ref: newClientRef(), uri: a.uri as string, name: a.fileName || `visit-${Date.now()}.jpg`, type: a.type || 'image/jpeg', failed: false }));
    setPending((list) => [...list, ...picked]);
    picked.forEach((p) => upload(p));
  };

  const takePhoto = async () => {
    if (Platform.OS === 'android') {
      const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA);
      if (granted !== PermissionsAndroid.RESULTS.GRANTED) return setProblem('Camera permission was denied.');
    }
    try {
      add(await launchCamera(PICKER_OPTIONS));
    } catch {
      setProblem('Could not open the camera.');
    }
  };

  const fromGallery = async () => {
    try {
      add(await launchImageLibrary({ ...PICKER_OPTIONS, selectionLimit: remaining }));
    } catch {
      setProblem('Could not open the gallery.');
    }
  };

  const remove = async (photo: api.VisitPhoto) => {
    setSaved((list) => (list ?? []).filter((p) => p.id !== photo.id));
    try {
      await api.deleteVisitPhoto(meetingId, photo.id);
    } catch (err) {
      setSaved((list) => [...(list ?? []), photo]);
      setProblem(errorMessage(err, 'The photo could not be removed.'));
    }
  };

  const done = savedCount > 0;
  const countTone = done ? { bg: theme.successBg, fg: theme.success } : missing ? { bg: theme.dangerBg, fg: theme.danger } : { bg: theme.surfaceAlt, fg: theme.textSecondary };

  return (
    <View style={[styles.card, missing && !done && styles.cardMissing]}>
      <View style={styles.head}>
        <View style={styles.headIcon}>
          <GradientFill from="#60A5FA" to="#2563EB" />
          <CameraIcon size={20} color="#FFFFFF" />
        </View>
        <View style={styles.headText}>
          <Text style={styles.title}>Site photos</Text>
          <Text style={styles.sub}>Required · at least 1, up to {api.MAX_VISIT_PHOTOS}</Text>
        </View>
        <View style={[styles.count, { backgroundColor: countTone.bg }]}>
          {done && <CheckIcon size={12} color={countTone.fg} />}
          <Text style={[styles.countText, { color: countTone.fg }]}>
            {savedCount}/{api.MAX_VISIT_PHOTOS}
          </Text>
        </View>
      </View>

      {saved === null ? (
        <View style={styles.grid}>
          <CrmSkeleton width={THUMB} height={THUMB} radius={radii.md} />
        </View>
      ) : (
        total > 0 && (
          <View style={styles.grid}>
            {saved.map((photo, index) => (
              <View key={photo.id} style={styles.thumbWrap}>
                <Pressable onPress={() => setOpen(photo.id)} accessibilityRole="imagebutton" accessibilityLabel={`Open photo ${index + 1}`}>
                  {auth ? (
                    <Image source={{ uri: `${API_BASE_URL}${api.visitPhotoViewPath(meetingId, photo.id)}`, headers: { Authorization: auth } }} style={styles.thumb} />
                  ) : (
                    <View style={styles.thumb} />
                  )}
                </Pressable>
                <Pressable onPress={() => remove(photo)} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove photo ${index + 1}`} style={styles.remove}>
                  <CloseIcon size={12} color="#FFFFFF" />
                </Pressable>
              </View>
            ))}
            {pending.map((photo) => (
              <Pressable
                key={photo.ref}
                onPress={() => photo.failed && upload(photo)}
                disabled={!photo.failed}
                accessibilityRole="button"
                accessibilityLabel={photo.failed ? 'Upload failed, tap to try again' : 'Uploading photo'}
                style={styles.thumbWrap}
              >
                <Image source={{ uri: photo.uri }} style={styles.thumb} />
                <View style={styles.thumbOverlay}>
                  {photo.failed ? (
                    <>
                      <RepeatIcon size={18} color="#FFFFFF" />
                      <Text style={styles.retryText}>Retry</Text>
                    </>
                  ) : (
                    <ActivityIndicator color="#FFFFFF" />
                  )}
                </View>
                {photo.failed && (
                  <Pressable
                    onPress={() => setPending((list) => list.filter((p) => p.ref !== photo.ref))}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel="Discard this photo"
                    style={styles.remove}
                  >
                    <CloseIcon size={12} color="#FFFFFF" />
                  </Pressable>
                )}
              </Pressable>
            ))}
          </View>
        )
      )}

      {!full && (
        <View style={styles.buttons}>
          <Pressable onPress={takePhoto} accessibilityRole="button" accessibilityLabel="Take a photo" style={({ pressed }) => [styles.addButton, pressed && styles.pressed]}>
            <CameraIcon size={18} color={theme.primary} />
            <Text style={styles.addText}>Take photo</Text>
          </Pressable>
          <Pressable
            onPress={fromGallery}
            accessibilityRole="button"
            accessibilityLabel="Choose photos from the gallery"
            style={({ pressed }) => [styles.addButton, pressed && styles.pressed]}
          >
            <GalleryIcon size={18} color={theme.primary} />
            <Text style={styles.addText}>From gallery</Text>
          </Pressable>
        </View>
      )}

      {missing && !done && <Text style={styles.error}>Add at least one photo from the site to end the visit</Text>}
      {!!problem && <Text style={styles.error}>{problem}</Text>}

      <FullScreen uri={open ? `${API_BASE_URL}${api.visitPhotoViewPath(meetingId, open)}` : null} headers={auth ? { Authorization: auth } : undefined} onClose={() => setOpen(null)} />
    </View>
  );
}

/** A visit's photos, read-only (the visit record). Nothing when it has none. */
export function VisitPhotoStrip({ meetingId }: { meetingId: string }) {
  const { styles } = useCrmStyles(factory);
  const auth = useAuthHeader();
  const [photos, setPhotos] = useState<api.VisitPhoto[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .listVisitPhotos(meetingId)
      .then((list) => !cancelled && setPhotos(list))
      .catch(() => !cancelled && setPhotos([]));
    return () => {
      cancelled = true;
    };
  }, [meetingId]);

  if (photos === null) return <CrmSkeleton width={THUMB} height={THUMB} radius={radii.md} />;
  if (photos.length === 0) return <Text style={styles.empty}>No photos were added.</Text>;
  return (
    <View style={[styles.grid, { marginTop: spacing.xs }]}>
      {photos.map((photo, index) => (
        <Pressable key={photo.id} onPress={() => setOpen(photo.id)} accessibilityRole="imagebutton" accessibilityLabel={`Open photo ${index + 1}`}>
          {auth ? (
            <Image source={{ uri: `${API_BASE_URL}${api.visitPhotoViewPath(meetingId, photo.id)}`, headers: { Authorization: auth } }} style={styles.thumb} />
          ) : (
            <View style={styles.thumb} />
          )}
        </Pressable>
      ))}
      <FullScreen uri={open ? `${API_BASE_URL}${api.visitPhotoViewPath(meetingId, open)}` : null} headers={auth ? { Authorization: auth } : undefined} onClose={() => setOpen(null)} />
    </View>
  );
}
