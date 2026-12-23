import { PermissionsAndroid, Platform } from 'react-native';
import { errorCodes, isErrorWithCode, pick, types as docTypes } from '@react-native-documents/picker';
import { launchCamera, launchImageLibrary, type ImagePickerResponse } from 'react-native-image-picker';
import type { PickedFile } from './types';

export type PickSource = 'camera' | 'gallery' | 'file';

const PHOTO_OPTIONS = { mediaType: 'photo' as const, quality: 0.8 as const, maxWidth: 2000, maxHeight: 2000 };
const MAX_BYTES = 15 * 1024 * 1024;

function fromPhoto(res: ImagePickerResponse): PickedFile | null {
  if (res.didCancel || res.errorCode) return null;
  const a = res.assets?.[0];
  if (!a?.uri) return null;
  if (a.fileSize && a.fileSize > MAX_BYTES) throw new Error('This photo is larger than 15 MB.');
  return { uri: a.uri, name: a.fileName || `photo-${Date.now()}.jpg`, type: a.type || 'image/jpeg' };
}

/**
 * One file for a tender document: a photo taken now, one from the gallery, or a PDF / any file.
 * Returns null when the person cancels; throws a readable Error otherwise.
 */
export async function pickOne(source: PickSource): Promise<PickedFile | null> {
  if (source === 'camera') {
    if (Platform.OS === 'android') {
      const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA, {
        title: 'Camera permission',
        message: 'BestServe needs the camera to photograph tender documents.',
        buttonPositive: 'Allow',
        buttonNegative: 'Deny',
      });
      if (granted !== PermissionsAndroid.RESULTS.GRANTED) throw new Error('Camera permission was denied. Enable it in Settings to take a photo.');
    }
    return fromPhoto(await launchCamera(PHOTO_OPTIONS));
  }
  if (source === 'gallery') return fromPhoto(await launchImageLibrary({ ...PHOTO_OPTIONS, selectionLimit: 1 }));
  try {
    const [r] = await pick({ type: [docTypes.allFiles] });
    if (!r) return null;
    if (r.size && r.size > MAX_BYTES) throw new Error('This file is larger than 15 MB.');
    return { uri: r.uri, name: r.name || `document-${Date.now()}`, type: r.type || 'application/octet-stream' };
  } catch (err) {
    if (isErrorWithCode(err) && err.code === errorCodes.OPERATION_CANCELED) return null;
    throw err instanceof Error && err.message.includes('15 MB') ? err : new Error('Unable to open the file picker. Please try again.');
  }
}
