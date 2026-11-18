import { useState } from 'react';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { TextInputProps } from 'react-native';

export const ui = StyleSheet.create({
  content: { padding: 20, gap: 16, paddingBottom: 40 },
  card: { backgroundColor: '#fff', borderRadius: 14, padding: 16, gap: 10, borderWidth: 1, borderColor: '#e5e7eb' },
  title: { fontSize: 26, fontWeight: '700', color: '#202020', flexShrink: 1 },
  heading: { fontSize: 18, fontWeight: '600', color: '#202020' },
  text: { fontSize: 16, color: '#303030' },
  muted: { fontSize: 14, color: '#666', lineHeight: 21 },
  error: { color: '#a12121', lineHeight: 21 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 12 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  flex: { flex: 1, minWidth: 0 },
  label: { fontSize: 14, fontWeight: '600', color: '#374151' },
  input: { borderWidth: 1, borderColor: '#d7d7d7', borderRadius: 10, paddingVertical: 11, paddingHorizontal: 13, fontSize: 15, color: '#111827', backgroundColor: '#fff', minHeight: 48 },
  focused: { borderColor: '#888', outlineColor: '#e5e5e5', outlineWidth: 2 },
  options: { maxHeight: 260, flexGrow: 0, borderWidth: 1, borderColor: '#d7d7d7', borderRadius: 10, backgroundColor: '#fff' },
  option: { minHeight: 48, paddingVertical: 12, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  selected: { backgroundColor: '#f0f0f0' },
  checkbox: { width: 24, height: 24, borderWidth: 1, borderColor: '#888', borderRadius: 4, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
  button: { minHeight: 44, paddingVertical: 9, paddingHorizontal: 16, borderRadius: 10, backgroundColor: '#1f2937', alignItems: 'center', justifyContent: 'center' },
  smallButton: { paddingVertical: 5, paddingHorizontal: 12, borderRadius: 8 },
  secondary: { backgroundColor: 'transparent', borderWidth: 1, borderColor: '#d7d7d7' },
  danger: { backgroundColor: 'transparent', borderWidth: 1, borderColor: '#eabcbc' },
  buttonText: { color: '#fff', fontSize: 14, fontWeight: '600', textAlign: 'center' },
  smallButtonText: { fontSize: 13 },
  disabled: { opacity: 0.45 },
});
export function Button({ label, onPress, disabled, secondary, danger, small }: { label: string; onPress: () => void; disabled?: boolean; secondary?: boolean; danger?: boolean; small?: boolean }) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={[ui.button, small && ui.smallButton, secondary && ui.secondary, danger && ui.danger, disabled && ui.disabled]}>
    <Text style={[ui.buttonText, small && ui.smallButtonText, secondary && { color: '#1f2937' }, danger && { color: '#b91c1c' }]}>{label}</Text>
  </Pressable>;
}
export function Field({ label, style, onFocus, onBlur, ...props }: TextInputProps & { label: string }) {
  const [focused, setFocused] = useState(false);
  return <View style={{ gap: 6 }}><Text style={ui.label}>{label}</Text><TextInput accessibilityLabel={label} autoCorrect={false}
    selectionColor="#444" cursorColor="#222" selectionHandleColor="#444" placeholderTextColor="#6b7280"
    style={[ui.input, focused && ui.focused, style]} {...props}
    onFocus={event => { setFocused(true); onFocus?.(event); }} onBlur={event => { setFocused(false); onBlur?.(event); }} /></View>;
}
export type Option = { label: string; value: string };
export function Choose({ label, value, options, onChange, disabled, accessibilityLabel }: { label: string; value: string; options: readonly Option[]; onChange: (value: string) => void; disabled?: boolean; accessibilityLabel?: string }) {
  const [expanded, setExpanded] = useState(false);
  const selected = options.find(option => option.value === value);
  const enabled = !disabled && options.length > 0;
  return <View style={{ gap: 6 }}>
    <Text style={ui.label}>{label}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={`${accessibilityLabel || label}: ${selected?.label || 'Select'}`}
      accessibilityHint="Show or hide options" accessibilityState={{ expanded: expanded && enabled, disabled: !enabled }}
      disabled={!enabled} onPress={() => setExpanded(!expanded)} style={[ui.input, ui.row, expanded && enabled && ui.focused, !enabled && ui.disabled]}>
      <Text style={[ui.text, ui.flex]}>{selected?.label || 'Select'}</Text>
      <Text style={ui.text} accessibilityElementsHidden>{expanded && enabled ? '−' : '⌄'}</Text>
    </Pressable>
    {expanded && enabled ? <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" style={ui.options}>
      {options.map(option => <Pressable key={option.value} accessibilityRole="button" accessibilityLabel={option.label}
        accessibilityState={{ selected: option.value === value }} onPress={() => { setExpanded(false); onChange(option.value); }}
        style={[ui.option, option.value === value && ui.selected]}>
        <Text style={[ui.text, ui.flex]}>{option.label}</Text>{option.value === value ? <Text style={ui.text} accessibilityElementsHidden>✓</Text> : null}
      </Pressable>)}
    </ScrollView> : null}
  </View>;
}
export function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  return <Pressable accessibilityRole="checkbox" accessibilityLabel={label} accessibilityState={{ checked: value }} onPress={() => onChange(!value)} style={[ui.row, { justifyContent: 'flex-start', minHeight: 48 }]}>
    <View style={[ui.checkbox, value && { backgroundColor: '#222', borderColor: '#222' }]}>{value ? <Text style={{ color: '#fff' }}>✓</Text> : null}</View>
    <Text style={[ui.text, ui.flex]}>{label}</Text>
  </Pressable>;
}
export function Card({ title, children }: { title?: string; children: ReactNode }) {
  return <View style={ui.card}>{title ? <Text style={ui.heading}>{title}</Text> : null}{children}</View>;
}
export function Pending({ error, busy }: { error: string; busy: boolean }) {
  return <>{error ? <Text accessibilityRole="alert" style={ui.error}>{error}</Text> : null}{busy ? <ActivityIndicator /> : null}</>;
}
