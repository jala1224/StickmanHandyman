import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';

test('admin gallery uploads are compressed, public, and reject invalid or duplicate projects', async (context) => {
  const dataDirectory = await mkdtemp(path.join(os.tmpdir(), 'stickman-gallery-test-'));
  const environment = {
    STICKMAN_DATA_DIR: process.env.STICKMAN_DATA_DIR,
    ADMIN_BOOTSTRAP_EMAIL: process.env.ADMIN_BOOTSTRAP_EMAIL,
    ADMIN_BOOTSTRAP_PASSWORD: process.env.ADMIN_BOOTSTRAP_PASSWORD,
  };
  process.env.STICKMAN_DATA_DIR = dataDirectory;
  process.env.ADMIN_BOOTSTRAP_EMAIL = 'gallery-test@example.com';
  process.env.ADMIN_BOOTSTRAP_PASSWORD = 'gallery-test-password';

  let server;
  context.after(async () => {
    if (server) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    await rm(dataDirectory, { recursive: true, force: true });
    for (const [name, value] of Object.entries(environment)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  const express = (await import('express')).default;
  const helmet = (await import('helmet')).default;
  const { authRouter } = await import('../src/routes/auth.js');
  const { galleryRouter } = await import('../src/routes/gallery.js');
  const app = express();
  app.use(helmet());
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.use('/api/gallery', galleryRouter);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const sourceImage = await sharp({
    create: { width: 2000, height: 1000, channels: 3, background: { r: 120, g: 160, b: 200 } },
  }).withExif({
    IFD0: { Make: 'Synthetic gallery privacy fixture' },
    IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '0/1 0/1 0/1', GPSLongitudeRef: 'E', GPSLongitude: '0/1 0/1 0/1' },
  }).jpeg().toBuffer();
  const sourceExif = (await sharp(sourceImage).metadata()).exif;
  assert.ok(sourceExif);
  const tiffStart = sourceExif.subarray(0, 6).toString() === 'Exif\0\0' ? 6 : 0;
  const littleEndian = sourceExif.toString('ascii', tiffStart, tiffStart + 2) === 'II';
  const read16 = (offset) => littleEndian ? sourceExif.readUInt16LE(offset) : sourceExif.readUInt16BE(offset);
  const read32 = (offset) => littleEndian ? sourceExif.readUInt32LE(offset) : sourceExif.readUInt32BE(offset);
  const directory = tiffStart + read32(tiffStart + 4);
  assert.ok(Array.from({ length: read16(directory) }, (_, index) => read16(directory + 2 + index * 12)).includes(0x8825));
  const makeForm = (title, images = [sourceImage]) => {
    const form = new FormData();
    form.append('title', title);
    images.forEach((image, index) => {
      form.append('photos', new Blob([image], { type: 'image/jpeg' }), `project-${index + 1}.jpg`);
    });
    return form;
  };

  const unauthorized = await fetch(`${baseUrl}/api/gallery/projects`, {
    method: 'POST',
    body: makeForm('Unauthorized project'),
  });
  assert.equal(unauthorized.status, 401);

  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'gallery-test@example.com', password: 'gallery-test-password' }),
  });
  assert.equal(login.status, 200);
  const { token } = await login.json();
  const title = `New gallery project ${Date.now()}`;
  const upload = await fetch(`${baseUrl}/api/gallery/projects`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: makeForm(title, [sourceImage, sourceImage]),
  });
  assert.equal(upload.status, 201);
  const { project } = await upload.json();
  assert.equal(project.name, title);
  assert.equal(project.images.length, 2);

  const imageResponse = await fetch(`${baseUrl}${project.images[0]}`);
  assert.equal(imageResponse.status, 200);
  assert.equal(imageResponse.headers.get('cross-origin-resource-policy'), 'cross-origin');
  const compressedImage = Buffer.from(await imageResponse.arrayBuffer());
  const imageMetadata = await sharp(compressedImage).metadata();
  assert.equal(imageMetadata.format, 'jpeg');
  assert.equal(imageMetadata.width, 1600);
  assert.equal(imageMetadata.height, 800);
  assert.equal(imageMetadata.exif, undefined);
  assert.equal(imageMetadata.xmp, undefined);
  assert.equal(imageMetadata.iptc, undefined);

  const previewResponse = await fetch(`${baseUrl}${project.preview}`);
  assert.equal(previewResponse.status, 200);
  assert.equal(previewResponse.headers.get('cross-origin-resource-policy'), 'cross-origin');
  const previewMetadata = await sharp(Buffer.from(await previewResponse.arrayBuffer())).metadata();
  assert.equal(previewMetadata.width, 320);
  assert.equal(previewMetadata.height, 220);
  assert.equal(previewMetadata.exif, undefined);
  assert.equal(previewMetadata.xmp, undefined);
  assert.equal(previewMetadata.iptc, undefined);

  const duplicate = await fetch(`${baseUrl}/api/gallery/projects`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: makeForm(title.toUpperCase()),
  });
  assert.equal(duplicate.status, 409);

  const invalidImage = await fetch(`${baseUrl}/api/gallery/projects`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: makeForm('Invalid image project', [Buffer.from('not an image')]),
  });
  assert.equal(invalidImage.status, 415);

  const projectsResponse = await fetch(`${baseUrl}/api/gallery/projects`);
  assert.equal(projectsResponse.status, 200);
  assert.equal(projectsResponse.headers.get('cross-origin-resource-policy'), 'same-origin');
  const { projects } = await projectsResponse.json();
  assert.equal(projects.filter((entry) => entry.name === title).length, 1);
  assert.equal(projects[0].id, project.id);

  const editForm = new FormData();
  editForm.append('preview', project.preview);
  editForm.append('order', JSON.stringify([project.images[1]]));
  const deniedEdit = await fetch(`${baseUrl}/api/gallery/projects/${project.id}`, {
    method: 'PUT', body: editForm,
  });
  assert.equal(deniedEdit.status, 401);
  const edit = await fetch(`${baseUrl}/api/gallery/projects/${project.id}`, {
    method: 'PUT', headers: { Authorization: `Bearer ${token}` }, body: editForm,
  });
  assert.equal(edit.status, 200);
  const updated = (await edit.json()).project;
  assert.equal(updated.images.length, 1);
  assert.notEqual(updated.preview, project.preview);
  const staleEdit = await fetch(`${baseUrl}/api/gallery/projects/${project.id}`, {
    method: 'PUT', headers: { Authorization: `Bearer ${token}` }, body: editForm,
  });
  assert.equal(staleEdit.status, 409);

  const deleteProject = (preview, authenticated = true) => fetch(`${baseUrl}/api/gallery/projects/${project.id}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', ...(authenticated ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(preview === undefined ? {} : { preview }),
  });
  assert.equal((await deleteProject(updated.preview, false)).status, 401);
  assert.equal((await deleteProject()).status, 400);
  assert.equal((await deleteProject(project.preview)).status, 409);
  assert.equal((await fetch(`${baseUrl}${updated.preview}`)).status, 200);
  const deleted = await deleteProject(updated.preview);
  assert.equal(deleted.status, 200);
  assert.deepEqual(await deleted.json(), { deleted: true });
  assert.equal((await deleteProject(updated.preview)).status, 200);
  assert.equal((await fetch(`${baseUrl}${updated.preview}`)).status, 404);
  assert.equal((await fetch(`${baseUrl}${updated.images[0]}`)).status, 404);
  assert.equal((await readdir(path.join(dataDirectory, 'gallery', 'assets'))).length, 0);
  const afterDelete = await (await fetch(`${baseUrl}/api/gallery/projects`)).json();
  assert.equal(afterDelete.projects.some((entry) => entry.id === project.id), false);
});

test('original and uploaded projects retain ordering, regenerate covers, and publish edits atomically', async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'stickman-gallery-edit-test-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  const imagesDirectory = path.join(root, 'images');
  await mkdir(imagesDirectory);
  const red = await sharp({ create: { width: 600, height: 1000, channels: 3, background: '#ff0000' } }).png().toBuffer();
  const blue = await sharp({ create: { width: 2000, height: 800, channels: 3, background: '#0000ff' } }).png().toBuffer();
  await writeFile(path.join(imagesDirectory, 'red.png'), red);
  await writeFile(path.join(imagesDirectory, 'blue.png'), blue);
  const projectsFile = path.join(root, 'projects.json');
  const originals = JSON.stringify([{ name: 'Original project', images: ['red.png', 'blue.png'], preview: 'old-preview.jpg' }]);
  await writeFile(projectsFile, originals);
  const { createGalleryStorage } = await import('../src/services/galleryStorage.js');
  const settings = { dataDirectory: root, imagesDirectory, projectsFile };
  const storage = createGalleryStorage(settings);
  const [original] = await storage.getProjects();
  const edited = await storage.updateProject(original.id, original.preview, ['blue.png', 'red.png', 'new:0'], [red]);
  assert.equal(edited.id, original.id);
  assert.equal(edited.images.length, 3);
  assert.equal(await readFile(projectsFile, 'utf8'), originals);
  async function asset(url) {
    const parts = url.split('/');
    return storage.readAsset(parts[4], parts[5]);
  }
  async function checkCover(project, color) {
    const preview = await asset(project.preview);
    const metadata = await sharp(preview).metadata();
    assert.equal(metadata.width, 320);
    assert.equal(metadata.height, 220);
    const pixel = await sharp(preview).resize(1, 1).raw().toBuffer();
    assert.ok(pixel[color] > 240, `Cover must use the first photo's color: ${pixel}`);
    assert.ok(pixel[color === 0 ? 2 : 0] < 15);
  }
  await checkCover(edited, 2);
  const next = await storage.updateProject(edited.id, edited.preview, [edited.images[1], edited.images[0]], []);
  assert.equal(next.images.length, 2);
  assert.notEqual(next.preview, edited.preview);
  await checkCover(next, 0);
  assert.equal(await asset(edited.preview), null);
  assert.deepEqual((await createGalleryStorage(settings).getProjects())[0], next);
  await assert.rejects(storage.updateProject(next.id, next.preview, [], []), /at least one photo/);
  await assert.rejects(storage.updateProject(next.id, next.preview, ['another-project.jpg'], []), /does not belong/);
  await assert.rejects(storage.updateProject(next.id, next.preview, [next.images[0], 'new:0'], [Buffer.from('invalid')]), /could not be decoded/);
  assert.deepEqual((await storage.getProjects())[0], next);
  assert.equal((await readdir(path.join(root, 'gallery', 'assets'))).length, 1);
  await checkCover(next, 0);
});

test('newest uploads lead the gallery while edits preserve publication dates and original order', async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'stickman-gallery-order-test-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  const imagesDirectory = path.join(root, 'images');
  await mkdir(imagesDirectory);
  const image = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#336699' } }).jpeg().toBuffer();
  await writeFile(path.join(imagesDirectory, 'original.jpg'), image);
  const projectsFile = path.join(root, 'projects.json');
  const originalNames = ['Third original', 'First original', 'Second original'];
  await writeFile(projectsFile, JSON.stringify(originalNames.map((name) => ({
    name, images: ['original.jpg'], preview: 'original-preview.jpg',
  }))));
  const { createGalleryStorage } = await import('../src/services/galleryStorage.js');
  const settings = { dataDirectory: root, imagesDirectory, projectsFile };
  const storage = createGalleryStorage(settings);
  const older = await storage.addProject('Older upload', [image]);
  const newest = await storage.addProject('Newest upload', [image]);
  const expectedNames = [newest.name, older.name, ...originalNames];
  assert.deepEqual((await storage.getProjects()).map((project) => project.name), expectedNames);

  const indexFile = path.join(root, 'gallery', 'projects.json');
  const publishedAt = '2026-01-01T00:00:00.000Z';
  const entries = JSON.parse(await readFile(indexFile, 'utf8'));
  await writeFile(indexFile, JSON.stringify(entries.map((entry) => ({ ...entry, publishedAt }))));
  const edited = await storage.updateProject(older.id, older.preview, older.images, []);
  assert.equal(edited.publishedAt, publishedAt);
  assert.deepEqual((await storage.getProjects()).map((project) => project.name), expectedNames);
  const original = (await storage.getProjects()).find((project) => project.name === originalNames[1]);
  await storage.updateProject(original.id, original.preview, original.images, []);
  assert.deepEqual((await createGalleryStorage(settings).getProjects()).map((project) => project.name), expectedNames);
  await storage.deleteProject(newest.id, newest.preview);
  assert.deepEqual((await storage.getProjects()).map((project) => project.name), [older.name, ...originalNames]);
});

test('project deletion persists for originals, cleans managed photos, and resumes interrupted cleanup', async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'stickman-gallery-delete-test-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  const imagesDirectory = path.join(root, 'images');
  await mkdir(imagesDirectory);
  const image = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#ff0000' } }).png().toBuffer();
  await writeFile(path.join(imagesDirectory, 'original.png'), image);
  const projectsFile = path.join(root, 'projects.json');
  const originals = JSON.stringify(['Edited original', 'Untouched original'].map((name) => ({
    name, images: ['original.png'], preview: 'original-preview.jpg',
  })));
  await writeFile(projectsFile, originals);
  const { createGalleryStorage } = await import('../src/services/galleryStorage.js');
  const settings = { dataDirectory: root, imagesDirectory, projectsFile };
  const storage = createGalleryStorage(settings);
  const [original, untouched] = await storage.getProjects();
  const edited = await storage.updateProject(original.id, original.preview, original.images, []);
  const uploaded = await storage.addProject('Uploaded project', [image]);
  const assetDirectory = (project) => path.join(root, 'gallery', 'assets', project.preview.split('/')[4]);
  await assert.rejects(storage.deleteProject(original.id, original.preview), /changed/);
  await storage.deleteProject(edited.id, edited.preview);
  await assert.rejects(readdir(assetDirectory(edited)), { code: 'ENOENT' });
  await storage.deleteProject(untouched.id, untouched.preview);
  assert.deepEqual((await createGalleryStorage(settings).getProjects()).map((project) => project.id), [uploaded.id]);
  await assert.rejects(storage.updateProject(edited.id, edited.preview, edited.images, []), /no longer exists/);
  assert.equal(await readFile(projectsFile, 'utf8'), originals);
  assert.deepEqual(await readFile(path.join(imagesDirectory, 'original.png')), image);
  const recreated = await storage.addProject(original.name, [image]);
  assert.notEqual(recreated.id, original.id);

  const indexFile = path.join(root, 'gallery', 'projects.json');
  const entries = JSON.parse(await readFile(indexFile, 'utf8'));
  const pending = entries.find((project) => project.id === uploaded.id);
  await writeFile(indexFile, JSON.stringify(entries.map((project) => project.id === uploaded.id
    ? { id: project.id, name: project.name, assetId: project.assetId, preview: uploaded.preview, deleted: true } : project)));
  const resumed = createGalleryStorage(settings);
  assert.equal((await resumed.getProjects()).some((project) => project.id === uploaded.id), false);
  assert.equal(await resumed.readAsset(pending.assetId, 'preview.jpg'), null);
  assert.ok((await readdir(assetDirectory(uploaded))).includes('preview.jpg'));
  await resumed.deleteProject(uploaded.id, uploaded.preview);
  await resumed.deleteProject(uploaded.id, uploaded.preview);
  await assert.rejects(readdir(assetDirectory(uploaded)), { code: 'ENOENT' });
  assert.ok((await readdir(assetDirectory(recreated))).includes('preview.jpg'));
  const concurrent = await Promise.allSettled([
    resumed.deleteProject(recreated.id, recreated.preview),
    resumed.updateProject(recreated.id, recreated.preview, recreated.images, []),
  ]);
  assert.equal(concurrent[0].status, 'fulfilled');
  assert.equal(concurrent[1].status, 'rejected');
  assert.match(concurrent[1].reason.message, /no longer exists/);
  assert.deepEqual(await createGalleryStorage(settings).getProjects(), []);
  assert.deepEqual(await readdir(path.join(root, 'gallery', 'assets')), []);
});
