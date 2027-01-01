import React, { useEffect, useRef, useState } from 'react';
import { PermissionsAndroid, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { createSound } from 'react-native-nitro-sound';
import { MicIcon, StopIcon } from '../../components/icons';
import { colors, spacing, typography } from '../../theme';
import { clock } from './leaveFormat';
import { VoicePlayer } from './leaveParts';

export interface Recording {
  uri: string;
  seconds: number;
}

/** Long enough to explain; well under the backend's 10 MB. */
const MAX_SECONDS = 180;

/** Tap to record, tap again to stop; then listen to it, or delete it and record again. */
export function VoiceRecorder({
  value,
  onChange,
  onRecordingChange,
  onError,
  disabled,
}: {
  value: Recording | null;
  onChange: (recording: Recording | null) => void;
  onRecordingChange: (recording: boolean) => void;
  onError: (message: string | null) => void;
  disabled?: boolean;
}) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const recorder = useRef<ReturnType<typeof createSound> | null>(null);
  const busy = useRef(false); // starting or stopping
  const active = useRef(false);
  const ms = useRef(0);

  // Leaving the screen while recording: stop, so the microphone is free again.
  useEffect(
    () => () => {
      if (!active.current) return;
      active.current = false;
      recorder.current?.removeRecordBackListener();
      recorder.current?.stopRecorder().catch(() => {});
    },
    [],
  );

  function show(on: boolean) {
    active.current = on;
    setRecording(on);
    onRecordingChange(on);
  }

  async function start() {
    if (busy.current) return;
    busy.current = true;
    onError(null);
    try {
      if (Platform.OS === 'android') {
        const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO, {
          title: 'Microphone permission',
          message: 'BestServe needs the microphone to record your leave message.',
          buttonPositive: 'Allow',
          buttonNegative: 'Deny',
        });
        if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
          onError('Microphone permission was denied. Allow it in Settings, or write the reason.');
          return;
        }
      }
      if (!recorder.current) recorder.current = createSound();
      ms.current = 0;
      setSeconds(0);
      await recorder.current.startRecorder();
      show(true);
      recorder.current.addRecordBackListener((e) => {
        ms.current = e.currentPosition;
        setSeconds(Math.floor(e.currentPosition / 1000));
        if (e.currentPosition >= MAX_SECONDS * 1000) stop();
      });
    } catch {
      onError('Could not start recording. Please try again, or write the reason.');
    } finally {
      busy.current = false;
    }
  }

  async function stop() {
    if (busy.current || !active.current || !recorder.current) return;
    busy.current = true;
    try {
      recorder.current.removeRecordBackListener();
      const uri = await recorder.current.stopRecorder();
      if (ms.current < 1000) onError('That was too short. Tap to record again.');
      else onChange({ uri, seconds: Math.max(1, Math.round(ms.current / 1000)) });
    } catch {
      onError('Could not save the recording. Please record it again.');
    } finally {
      show(false);
      busy.current = false;
    }
  }

  if (value) {
    return (
      <View>
        <Text style={styles.label}>VOICE MESSAGE</Text>
        <VoicePlayer uri={value.uri} seconds={value.seconds} />
        <View style={styles.under}>
          <Text style={[styles.hint, styles.body]}>Listen before sending</Text>
          <Pressable style={styles.remove} onPress={() => onChange(null)} disabled={disabled} accessibilityRole="button">
            <Text style={styles.removeText}>Delete & record again</Text>
          </Pressable>
        </View>
      </View>
    );
  }
  return (
    <Pressable
      style={({ pressed }) => [styles.box, pressed && styles.pressed]}
      onPress={recording ? stop : start}
      disabled={disabled}
      accessibilityRole="button"
    >
      <View style={[styles.round, recording && styles.roundOn]}>
        {recording ? <StopIcon size={22} color={colors.textOnPrimary} /> : <MicIcon size={26} color={colors.textOnPrimary} />}
      </View>
      <View style={styles.body}>
        <Text style={styles.title}>{recording ? `Recording ${clock(seconds)}` : 'Record a voice message'}</Text>
        <Text style={styles.hint}>{recording ? 'Tap to stop' : 'Tap to start, tap again to stop'}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 64 },
  round: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
  roundOn: { backgroundColor: colors.danger },
  label: { ...typography.captionMedium, color: colors.textMuted },
  under: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  body: { flex: 1 },
  title: { ...typography.bodyMedium, color: colors.textPrimary },
  hint: { ...typography.caption, color: colors.textMuted },
  remove: { minHeight: 44, justifyContent: 'center' },
  removeText: { ...typography.captionMedium, color: colors.dangerText },
  pressed: { opacity: 0.8 },
});
