import assert from 'node:assert/strict';
import { test } from 'node:test';
import { containsGalleryPoint, galleryDropIndex, galleryImageUrl, galleryPhotoOrder, moveGalleryPhoto, readGalleryProjects, validateGalleryUploads } from '../src/gallery-data.ts';
import type { GalleryPhoto } from '../src/gallery-data.ts';

const existing: GalleryPhoto = { key: 'original.jpg', url: 'https://example.test/original.jpg' };
const upload = (key: string, size = 1024): GalleryPhoto => ({ key, url: key, upload: { uri: key, name: `${key}.jpg`, type: 'image/jpeg', size } });

test('gallery editing keeps mixed photo order and numbers new uploads in multipart order', () => {
  const photos = [existing, upload('one'), upload('two')];
  const reordered = moveGalleryPhoto(photos, 'two', 0);
  assert.deepEqual(reordered.map(photo => photo.key), ['two', 'original.jpg', 'one']);
  assert.deepEqual(galleryPhotoOrder(reordered), ['new:0', 'original.jpg', 'new:1']);
  assert.equal(photos[0], existing);
  assert.equal(moveGalleryPhoto(photos, 'absent', 0), photos);
  assert.equal(moveGalleryPhoto(photos, 'one', -1), photos);
  assert.throws(() => galleryPhotoOrder([]), /at least one photo/);
});

test('gallery upload limits apply to new files, not retained original photos', () => {
  assert.doesNotThrow(() => validateGalleryUploads([...Array(20).fill(existing), upload('one', 8 * 1024 * 1024)]));
  assert.doesNotThrow(() => validateGalleryUploads(Array.from({ length: 5 }, (_, index) => upload(String(index), 8 * 1024 * 1024))));
  assert.throws(() => validateGalleryUploads([upload('large', 8 * 1024 * 1024 + 1)]), /8 MB after compression/);
  for (const size of [0, NaN]) assert.throws(() => validateGalleryUploads([upload('invalid', size)]), /empty or unavailable/);
  assert.throws(() => validateGalleryUploads(Array.from({ length: 11 }, (_, index) => upload(String(index)))), /10 new photos/);
  assert.throws(() => validateGalleryUploads(Array.from({ length: 6 }, (_, index) => upload(String(index), 8 * 1024 * 1024))), /compressed photos exceed 40 MB/);
});

test('gallery drag targets use window coordinates and ignore gaps beyond the last photo', () => {
  const grid = { x: 20, y: 120, width: 300, height: 220 };
  assert.equal(galleryDropIndex(grid, 2, 3, 80, 150), 0);
  assert.equal(galleryDropIndex(grid, 2, 3, 200, 150), 1);
  assert.equal(galleryDropIndex(grid, 2, 3, 80, 280), 2);
  assert.equal(galleryDropIndex(grid, 2, 3, 200, 280), -1);
  assert.equal(galleryDropIndex(grid, 2, 3, 5, 150), -1);
  assert.equal(containsGalleryPoint({ x: 20, y: 600, width: 300, height: 64 }, 100, 630), true);
  assert.equal(containsGalleryPoint({ x: 20, y: 600, width: 300, height: 64 }, 100, 599), false);
});

test('gallery URLs distinguish original site assets from managed API photos and reject invalid responses', () => {
  assert.equal(galleryImageUrl('Trim & Paint_1.jpg', 'https://api.example.test'), 'https://stickman-handyman.com/images/Trim%20%26%20Paint_1.jpg');
  assert.equal(galleryImageUrl('/api/gallery/assets/new/preview.jpg', 'https://api.example.test'), 'https://api.example.test/api/gallery/assets/new/preview.jpg');
  const projects = [{ id: 'one', name: 'Test', preview: 'preview.jpg', images: ['one.jpg'] }];
  assert.deepEqual(readGalleryProjects(projects), projects);
  for (const value of [null, {}, [{ ...projects[0], images: [] }], [{ ...projects[0], images: [null] }]]) {
    assert.throws(() => readGalleryProjects(value), /invalid gallery/);
  }
});
