import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { ComponentRef } from 'react';
import { Alert, Animated, FlatList, Pressable, RefreshControl, Text, View } from 'react-native';
import type { GestureResponderEvent } from 'react-native';
import { Button as NativeButton, Host } from '@expo/ui';
import { Image } from 'expo-image';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { File } from 'expo-file-system';
import { Card, Field, Pending, ui } from './admin-controls';
import type { AdminRequest } from './admin-editors';
import { containsGalleryPoint, galleryDropIndex, galleryImageUrl, galleryPhotoOrder, MAX_GALLERY_UPLOAD_PHOTOS, moveGalleryPhoto, readGalleryProjects, validateGalleryUploads } from './gallery-data';
import type { GalleryPhoto, GalleryProject, GalleryRect } from './gallery-data';

type Area = 'new' | 'edit';
type Drag = { area: Area; photo: GalleryPhoto; original: readonly GalleryPhoto[]; x: number; y: number; claimed: boolean };
type Props = { request: AdminRequest; apiOrigin: string; onDirtyChange: (dirty: boolean) => void; onBusyChange: (busy: boolean) => void };
function deleteCachedPhoto(uri: string) {
  return FileSystem.deleteAsync(uri, { idempotent: true })
    .catch(failure => console.error('Unable to remove a cached gallery photo.', failure));
}
async function compressGalleryPhoto(uri: string) {
  const context = ImageManipulator.manipulate(uri, { maxWidth: 1600, maxHeight: 3200 });
  try {
    const image = await context.renderAsync();
    try { return await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.75 }); }
    finally { image.release(); }
  } finally { context.release(); }
}
function Action({ label, onPress, disabled, destructive }: { label: string; onPress: () => void; disabled?: boolean; destructive?: boolean }) {
  return <Host matchContents={{ vertical: true }} ignoreSafeArea="all" style={{ alignSelf: 'stretch', minHeight: 44 }} colorScheme="light" seedColor={destructive ? '#b91c1c' : '#1f2937'}>
    <NativeButton label={label} onPress={onPress} disabled={disabled} />
  </Host>;
}
function Photo({ uri }: { uri: string }) {
  const [failed, setFailed] = useState(false);
  return <View style={{ flex: 1, backgroundColor: '#f0f0f0', borderRadius: 8, overflow: 'hidden' }}>
    <Image source={{ uri }} style={{ width: '100%', height: '100%' }} contentFit="cover" onError={() => setFailed(true)} />
    {failed ? <Text style={{ position: 'absolute', inset: 4, color: '#a12121', fontSize: 12 }}>Photo unavailable</Text> : null}
  </View>;
}
export default function GalleryWorkspace({ request, apiOrigin, onDirtyChange, onBusyChange }: Props) {
  const [projects, setProjects] = useState<GalleryProject[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [feedbackArea, setFeedbackArea] = useState<Area | 'projects'>('new');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [title, setTitle] = useState('');
  const [editing, setEditing] = useState<GalleryProject | null>(null);
  const [newPhotos, setNewPhotos] = useState<readonly GalleryPhoto[]>([]);
  const [editPhotos, setEditPhotos] = useState<readonly GalleryPhoto[]>([]);
  const photos = useRef<Record<Area, readonly GalleryPhoto[]>>({ new: [], edit: [] });
  const gridRefs = useRef<Record<Area, ComponentRef<typeof View> | null>>({ new: null, edit: null });
  const cacheUris = useRef(new Set<string>());
  const mounted = useRef(false);
  const uploadIndex = useRef(0);
  const root = useRef<ComponentRef<typeof View>>(null);
  const trash = useRef<ComponentRef<typeof View>>(null);
  const list = useRef<FlatList<GalleryProject>>(null);
  const rootRect = useRef<GalleryRect>({ x: 0, y: 0, width: 0, height: 0 });
  const trashRect = useRef<GalleryRect>({ x: 0, y: 0, width: 0, height: 0 });
  const offset = useRef(0);
  const listHeight = useRef(0);
  const contentHeight = useRef(0);
  const drag = useRef<Drag | null>(null);
  const frame = useRef<number | null>(null);
  const sequence = useRef(0);
  const [dragged, setDragged] = useState<GalleryPhoto | null>(null);
  const [overTrash, setOverTrash] = useState(false);
  const [position] = useState(() => new Animated.ValueXY());
  const editDirty = Boolean(editing && (editPhotos.length !== editing.images.length || editPhotos.some((photo, index) => photo.key !== editing.images[index])));
  const dirty = Boolean(title.trim() || newPhotos.length || editDirty);
  const loadOnRequest = useEffectEvent(load);

  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => {
    mounted.current = true;
    const uris = cacheUris.current;
    return () => {
      mounted.current = false;
      sequence.current += 1;
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      for (const uri of uris) void deleteCachedPhoto(uri);
      uris.clear();
    };
  }, []);
  useEffect(() => {
    void loadOnRequest();
    return () => { sequence.current += 1; };
  }, [request]);
  async function load() {
    const current = ++sequence.current;
    setLoading(true); setLoadError('');
    try {
      const payload = await request<{ projects: unknown }>('/api/gallery/projects');
      const loaded = readGalleryProjects(payload.projects);
      if (current === sequence.current) setProjects(loaded);
    } catch (failure) {
      if (current === sequence.current) setLoadError(failure instanceof Error ? failure.message : 'Unable to load gallery projects.');
    } finally { if (current === sequence.current) setLoading(false); }
  }
  function changePhotos(area: Area, next: readonly GalleryPhoto[]) {
    photos.current[area] = next;
    if (area === 'new') setNewPhotos(next); else setEditPhotos(next);
  }
  function removePhoto(area: Area, key: string) {
    setFeedbackArea(area);
    const current = photos.current[area];
    if (area === 'edit' && current.length === 1) { setError('Keep at least one photo in the project.'); return; }
    changePhotos(area, current.filter(photo => photo.key !== key));
    setError(''); setMessage('');
  }
  function finishDrag(cancel = false) {
    const current = drag.current;
    drag.current = null;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    if (current) {
      if (cancel) changePhotos(current.area, current.original);
      else if (containsGalleryPoint(trashRect.current, current.x, current.y)) removePhoto(current.area, current.photo.key);
    }
    setDragged(null); setOverTrash(false);
  }
  function moveDrag(x: number, y: number) {
    const current = drag.current;
    if (!current) return;
    current.x = x; current.y = y;
    position.setValue({ x: Math.max(0, Math.min(rootRect.current.width - 128, x - rootRect.current.x - 64)), y: Math.max(0, y - rootRect.current.y - 112) });
    const isTrash = containsGalleryPoint(trashRect.current, x, y);
    setOverTrash(isTrash);
    if (isTrash) return;
    gridRefs.current[current.area]?.measureInWindow((left, top, width, height) => {
      if (drag.current !== current || current.x !== x || current.y !== y) return;
      const items = photos.current[current.area];
      const target = galleryDropIndex({ x: left, y: top, width, height }, 2, items.length, x, y);
      const moved = moveGalleryPhoto(items, current.photo.key, target);
      if (moved !== items) changePhotos(current.area, moved);
    });
  }
  function scrollDrag() {
    const current = drag.current;
    if (!current) return;
    const top = rootRect.current.y;
    const bottom = trashRect.current.y;
    const delta = current.y < top + 70 ? -10 : current.y > bottom - 65 && current.y < bottom ? 10 : 0;
    if (delta) {
      const next = Math.max(0, Math.min(contentHeight.current - listHeight.current, offset.current + delta));
      offset.current = next;
      list.current?.scrollToOffset({ offset: next, animated: false });
      moveDrag(current.x, current.y);
    }
    frame.current = requestAnimationFrame(scrollDrag);
  }
  function startDrag(area: Area, photo: GalleryPhoto, event: GestureResponderEvent) {
    if (running.current || drag.current) return;
    const { pageX, pageY } = event.nativeEvent;
    const current: Drag = { area, photo, original: photos.current[area], x: pageX, y: pageY, claimed: false };
    drag.current = current;
    root.current?.measureInWindow((x, y, width, height) => {
      if (drag.current !== current) return;
      rootRect.current = { x, y, width, height };
      moveDrag(current.x, current.y);
      setDragged(photo);
    });
    trash.current?.measureInWindow((x, y, width, height) => { trashRect.current = { x, y, width, height }; });
    frame.current = requestAnimationFrame(scrollDrag);
  }
  async function pick(area: Area) {
    if (running.current) return;
    setFeedbackArea(area);
    running.current = true; setBusy(true); onBusyChange(true); setError(''); setMessage('');
    const temporaryUris = new Set<string>();
    try {
      const remaining = MAX_GALLERY_UPLOAD_PHOTOS - photos.current[area].filter(photo => photo.upload).length;
      if (remaining <= 0) throw new Error(`Save these photos before adding more than ${MAX_GALLERY_UPLOAD_PHOTOS} new photos.`);
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: remaining, orderedSelection: true,
        quality: 1, exif: false, preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
      });
      if (result.canceled) return;
      const added: GalleryPhoto[] = [];
      for (const { uri } of result.assets) {
        if (FileSystem.cacheDirectory && uri.startsWith(FileSystem.cacheDirectory)) temporaryUris.add(uri);
      }
      for (const [index, asset] of result.assets.entries()) {
        if (!mounted.current) return;
        const compressed = await compressGalleryPhoto(asset.uri).catch((failure: unknown) => {
          throw new Error(`Photo ${index + 1} could not be compressed. Choose it again or try a smaller copy.`, { cause: failure });
        });
        temporaryUris.add(compressed.uri);
        const info = await FileSystem.getInfoAsync(compressed.uri);
        if (!info.exists || info.isDirectory) throw new Error('A compressed photo is unavailable. Select it again.');
        const id = ++uploadIndex.current;
        const upload = { uri: compressed.uri, name: `photo-${id}.jpg`, type: 'image/jpeg', size: info.size };
        added.push({ key: `upload:${id}`, url: compressed.uri, upload });
      }
      const next = [...photos.current[area], ...added];
      validateGalleryUploads(next);
      if (!mounted.current) return;
      for (const { url } of added) {
        cacheUris.current.add(url);
        temporaryUris.delete(url);
      }
      changePhotos(area, next);
    } catch (failure) {
      if (mounted.current) setError(failure instanceof Error ? failure.message : 'Unable to prepare photos.');
    } finally {
      await Promise.all([...temporaryUris].map(deleteCachedPhoto));
      running.current = false;
      if (mounted.current) { setBusy(false); onBusyChange(false); }
    }
  }
  function openProject(project: GalleryProject) {
    if (running.current || drag.current) return;
    const open = () => {
      setError(''); setMessage('');
      if (editing?.id === project.id) { setEditing(null); changePhotos('edit', []); }
      else {
        setEditing(project);
        changePhotos('edit', project.images.map(image => ({ key: image, url: galleryImageUrl(image, apiOrigin) })));
      }
    };
    if (editDirty) Alert.alert('Discard photo changes?', 'Your unsaved changes to this project will be lost.', [
      { text: 'Keep editing', style: 'cancel' }, { text: 'Discard changes', style: 'destructive', onPress: open },
    ]); else open();
  }
  async function save(area: Area) {
    if (running.current || drag.current) return;
    setFeedbackArea(area);
    running.current = true; setBusy(true); onBusyChange(true); setError(''); setMessage('');
    try {
      const items = photos.current[area];
      const order = galleryPhotoOrder(items);
      if (area === 'new' && !title.trim()) throw new Error('Enter a project title.');
      const data = new FormData();
      let path = '/api/gallery/projects';
      if (area === 'new') data.append('title', title.trim());
      else {
        if (!editing) throw new Error('Select a project before saving.');
        path += `/${encodeURIComponent(editing.id)}`;
        data.append('preview', editing.preview);
        data.append('order', JSON.stringify(order));
      }
      for (const photo of items) if (photo.upload) data.append('photos', new File(photo.upload.uri), photo.upload.name);
      const payload = await request<{ project: unknown }>(path,
        { method: area === 'new' ? 'POST' : 'PUT', body: data, timeoutMs: 120000 });
      const [saved] = readGalleryProjects([payload.project]);
      setProjects(previous => [...(previous || []).filter(project => project.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name)));
      if (area === 'new') { setTitle(''); changePhotos('new', []); }
      if (area === 'edit' || !editDirty) {
        setEditing(saved);
        changePhotos('edit', saved.images.map(image => ({ key: image, url: galleryImageUrl(image, apiOrigin) })));
      }
      setMessage(area === 'new' ? 'Project published.' : 'Changes saved.');
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to save. Your photos are still here; try again.'); }
    finally { running.current = false; setBusy(false); onBusyChange(false); }
  }
  function confirmDelete(project: GalleryProject) {
    if (running.current || drag.current) return;
    Alert.alert('Delete project?', `Delete "${project.name}" and remove all its photos from the gallery? This cannot be undone. Unsaved photo changes will be discarded.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete Project', style: 'destructive', onPress: () => { void deleteProject(project); } },
    ]);
  }
  async function deleteProject(project: GalleryProject) {
    if (running.current || drag.current) return;
    sequence.current += 1; setLoading(false);
    setFeedbackArea('edit');
    running.current = true; setBusy(true); onBusyChange(true); setError(''); setMessage('');
    try {
      await request(`/api/gallery/projects/${encodeURIComponent(project.id)}`, { method: 'DELETE', body: { preview: project.preview } });
      setProjects(previous => (previous || []).filter(item => item.id !== project.id));
      setEditing(null); changePhotos('edit', []);
      setFeedbackArea('projects'); setMessage(`${project.name} deleted.`);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to delete the project. Try again.'); }
    finally { running.current = false; setBusy(false); onBusyChange(false); }
  }
  function grid(area: Area, items: readonly GalleryPhoto[]) {
    return <View ref={view => { gridRefs.current[area] = view; }} collapsable={false} style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
      {items.map((photo, index) => <Pressable key={photo.key} disabled={busy} delayLongPress={250}
        onLongPress={event => startDrag(area, photo, event)}
        onPressOut={() => { if (drag.current && !drag.current.claimed) finishDrag(true); }}
        accessibilityLabel={`Photo ${index + 1}${index === 0 ? ', cover' : ''}`}
        accessibilityRole="adjustable" accessibilityValue={{ min: 1, max: items.length, now: index + 1 }}
        accessibilityHint="Hold and drag to rearrange or move to the trash."
        accessibilityActions={[{ name: 'increment', label: 'Move later' }, { name: 'decrement', label: 'Move earlier' }, { name: 'delete', label: 'Remove photo' }]}
        onAccessibilityAction={event => {
          if (busy) return;
          if (event.nativeEvent.actionName === 'delete') removePhoto(area, photo.key);
          else changePhotos(area, moveGalleryPhoto(photos.current[area], photo.key, index + (event.nativeEvent.actionName === 'increment' ? 1 : -1)));
        }}
        style={{ width: '50%', padding: 4, opacity: dragged?.key === photo.key ? 0.35 : 1 }}>
        <View style={{ aspectRatio: 16 / 11 }}><Photo uri={photo.url} />
          <Text style={{ position: 'absolute', bottom: 6, left: 6, backgroundColor: '#1f2937', color: '#fff', fontSize: 12, padding: 4, borderRadius: 4 }}>{index === 0 ? 'Cover' : `Photo ${index + 1}`}</Text>
        </View>
      </Pressable>)}
    </View>;
  }
  return <View ref={root} collapsable={false} style={{ flex: 1 }}
    onMoveShouldSetResponderCapture={() => {
      if (!drag.current) return false;
      drag.current.claimed = true;
      return true;
    }}
    onResponderReject={() => finishDrag(true)}
    onResponderMove={event => moveDrag(event.nativeEvent.pageX, event.nativeEvent.pageY)}
    onResponderRelease={event => {
      if (drag.current) { drag.current.x = event.nativeEvent.pageX; drag.current.y = event.nativeEvent.pageY; }
      finishDrag();
    }}
    onResponderTerminationRequest={() => false} onResponderTerminate={() => finishDrag(true)}>
    <FlatList ref={list} data={projects ?? []} keyExtractor={project => project.id} extraData={{ editing, editPhotos, newPhotos, busy, dragged }}
      removeClippedSubviews={false} scrollEnabled={!dragged} contentInsetAdjustmentBehavior="automatic" automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive"
      contentContainerStyle={[ui.content, { gap: 8, paddingBottom: dragged ? 104 : 40 }]}
      onScroll={event => { offset.current = event.nativeEvent.contentOffset.y; }} scrollEventThrottle={16}
      onLayout={event => { listHeight.current = event.nativeEvent.layout.height; }}
      onContentSizeChange={(_width, height) => { contentHeight.current = height; }}
      refreshControl={<RefreshControl refreshing={loading} enabled={!busy && !dragged} onRefresh={() => { if (!running.current && !drag.current) void load(); }} />}
      ListHeaderComponent={<View style={{ gap: 12 }}>
        <Card title="New project">
          <Field label="Project title" value={title} onChangeText={setTitle} editable={!busy} maxLength={120} />
          {grid('new', newPhotos)}
          {feedbackArea === 'new' ? <>
            <Pending busy={busy} error={error} />
            {message ? <Text selectable accessibilityLiveRegion="polite" style={ui.text}>{message}</Text> : null}
          </> : null}
          <Action label="Add photos" disabled={busy || Boolean(dragged)} onPress={() => { void pick('new'); }} />
          <Action label="Publish project" disabled={busy || Boolean(dragged) || !title.trim() || !newPhotos.length} onPress={() => { void save('new'); }} />
        </Card>
        <Text style={ui.heading}>Current projects</Text>
        {feedbackArea === 'projects' && message ? <Text selectable accessibilityLiveRegion="polite" style={ui.text}>{message}</Text> : null}
        {loadError ? <><Text selectable accessibilityRole="alert" style={ui.error}>{loadError}</Text><Action label="Retry gallery" disabled={busy} onPress={() => { void load(); }} /></> : null}
      </View>}
      ListEmptyComponent={<Text style={ui.muted}>{loading ? 'Loading gallery...' : projects === null ? 'Gallery unavailable.' : 'No projects yet.'}</Text>}
      renderItem={({ item }) => <View style={[ui.card, { padding: 12 }]}>
        <Pressable disabled={busy || Boolean(dragged)} accessibilityRole="button" accessibilityState={{ expanded: editing?.id === item.id }}
          accessibilityLabel={`${item.name}, ${item.images.length} photos`} onPress={() => openProject(item)} style={ui.row}>
          <View style={{ width: 64, height: 44 }}><Photo key={item.preview} uri={galleryImageUrl(item.preview, apiOrigin)} /></View>
          <Text style={[ui.heading, ui.flex]}>{item.name}</Text><Text style={ui.muted}>{item.images.length}</Text>
        </Pressable>
        {editing?.id === item.id ? <>
          {grid('edit', editPhotos)}
          {feedbackArea === 'edit' ? <>
            <Pending busy={busy} error={error} />
            {message ? <Text selectable accessibilityLiveRegion="polite" style={ui.text}>{message}</Text> : null}
          </> : null}
          <Action label="Add photos" disabled={busy || Boolean(dragged)} onPress={() => { void pick('edit'); }} />
          <Action label="Save Changes" disabled={busy || Boolean(dragged) || !editDirty} onPress={() => { void save('edit'); }} />
          <Action destructive label="Delete Project" disabled={busy || Boolean(dragged)} onPress={() => confirmDelete(editing)} />
        </> : null}
      </View>} />
    <View ref={trash} collapsable={false} pointerEvents="none" accessibilityLabel="Trash drop area"
      accessibilityElementsHidden={!dragged} importantForAccessibility={dragged ? 'auto' : 'no-hide-descendants'}
      style={{ position: 'absolute', left: 20, right: 20, bottom: 8, minHeight: 64, padding: 16, opacity: dragged ? 1 : 0,
        justifyContent: 'center', borderWidth: 1, borderStyle: 'dashed', borderRadius: 10,
        borderColor: overTrash ? '#b91c1c' : '#9ca3af', backgroundColor: overTrash ? '#fef2f2' : '#f9fafb' }}>
      <Text style={{ textAlign: 'center', color: overTrash ? '#b91c1c' : '#666' }}>{overTrash ? 'Release to delete photo' : 'Drag a photo here to delete'}</Text>
    </View>
    {dragged ? <Animated.View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, width: 128, height: 88,
      transform: position.getTranslateTransform(), borderRadius: 10, borderWidth: 2, borderColor: '#fff', boxShadow: '0 8px 24px rgba(0,0,0,0.25)' }}>
      <Photo uri={dragged.url} />
    </Animated.View> : null}
  </View>;
}
