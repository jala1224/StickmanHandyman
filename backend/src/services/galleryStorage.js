import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.resolve(currentDir, '..', '..', '..');
const defaultDataDirectory = process.env.STICKMAN_DATA_DIR || path.resolve(currentDir, '..', '..', 'data');
const MAX_IMAGE_PIXELS = 40_000_000;
const MAX_IMAGE_WIDTH = 1600;
const PREVIEW_SIZE = { width: 320, height: 220 };
const SUPPORTED_FORMATS = new Set(['jpeg', 'png', 'webp', 'heif', 'gif']);
let writeQueue = Promise.resolve();

export class GalleryInputError extends Error {
  constructor(message) {
    super(message);
    this.name = 'GalleryInputError';
    this.statusCode = 415;
  }
}

export class GalleryConflictError extends Error {
  constructor(message) {
    super(message);
    this.name = 'GalleryConflictError';
    this.statusCode = 409;
  }
}

async function compressImage(input) {
  try {
    const source = sharp(input, { limitInputPixels: MAX_IMAGE_PIXELS });
    const metadata = await source.metadata();
    if (!SUPPORTED_FORMATS.has(metadata.format) || !metadata.width || !metadata.height) {
      throw new GalleryInputError('Use a valid JPEG, PNG, GIF, WebP, or HEIC image.');
    }

    return await sharp(input, { limitInputPixels: MAX_IMAGE_PIXELS })
      .rotate()
      .resize({ width: MAX_IMAGE_WIDTH, withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 75 })
      .toBuffer();
  } catch (error) {
    if (error instanceof GalleryInputError) throw error;
    throw new GalleryInputError('One of the selected images could not be decoded. Use a valid JPEG, PNG, GIF, WebP, or HEIC image.');
  }
}

function queueWrite(operation) {
  const result = writeQueue.then(operation);
  writeQueue = result.catch(() => {});
  return result;
}

export function createGalleryStorage({
  dataDirectory = defaultDataDirectory,
  projectsFile = path.join(siteRoot, 'projects.json'),
  imagesDirectory = path.join(siteRoot, 'images'),
} = {}) {
  const galleryDirectory = path.join(dataDirectory, 'gallery');
  const indexFile = path.join(galleryDirectory, 'projects.json');
  const assetsDirectory = path.join(galleryDirectory, 'assets');

  async function readStoredProjects() {
    try {
      const contents = await readFile(indexFile, 'utf8');
      const projects = JSON.parse(contents);
      if (!Array.isArray(projects)) throw new Error('Gallery project data must be an array.');
      return projects;
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }

  async function readStaticProjects() {
    let contents;
    try {
      contents = await readFile(projectsFile, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const response = await fetch('https://stickman-handyman.com/projects.json', { signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error(`Unable to read original gallery projects (${response.status}).`);
      contents = await response.text();
    }
    const projects = JSON.parse(contents);
    if (!Array.isArray(projects)) throw new Error('Static gallery project data must be an array.');
    return projects;
  }

  async function writeStoredProjects(projects) {
    await mkdir(galleryDirectory, { recursive: true });
    const temporaryFile = `${indexFile}.tmp-${randomUUID()}`;
    try {
      await writeFile(temporaryFile, JSON.stringify(projects, null, 2), { flag: 'wx' });
      await rename(temporaryFile, indexFile);
    } catch (error) {
      await rm(temporaryFile, { force: true });
      throw error;
    }
  }

  function toPublicProject(project) {
    const basePath = `/api/gallery/assets/${encodeURIComponent(project.assetId || project.id)}`;
    return {
      id: project.id,
      name: project.name,
      description: '',
      images: project.images.map((image) => `${basePath}/${encodeURIComponent(image)}`),
      preview: `${basePath}/${encodeURIComponent(project.preview)}`,
      publishedAt: project.publishedAt,
    };
  }

  async function getProjects() {
    const [staticProjects, storedProjects] = await Promise.all([readStaticProjects(), readStoredProjects()]);
    const originals = staticProjects.map((project) => ({
      ...project,
      id: `static-${createHash('sha256').update(project.name).digest('hex')}`,
    }));
    const deletedIds = new Set(storedProjects.filter((project) => project.deleted).map((project) => project.id));
    return [
      ...storedProjects.filter((project) => !project.deleted && !originals.some((original) => original.id === project.id))
        .reverse()
        .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
        .map(toPublicProject),
      ...originals.filter((project) => !deletedIds.has(project.id)).map((project) => {
        const override = storedProjects.find((entry) => entry.id === project.id);
        return override ? toPublicProject(override) : project;
      }),
    ];
  }

  async function saveProject(name, images, existingId = null, expectedPreview = null, order = null) {
    return queueWrite(async () => {
      if (!name.trim() || !Array.isArray(images) || (!existingId && images.length === 0)) {
        throw new GalleryInputError('Enter a project title and choose at least one photo.');
      }

      const normalizedName = name.trim().toLowerCase();
      const [projects, storedProjects] = await Promise.all([getProjects(), readStoredProjects()]);
      const current = existingId ? projects.find((project) => project.id === existingId) : null;
      if (existingId && !current) throw new GalleryConflictError('This project no longer exists. Reload the gallery.');
      if (current && current.preview !== expectedPreview) {
        throw new GalleryConflictError('This project has changed. Reopen it before saving.');
      }
      if (!existingId && projects.some((project) => project.name.trim().toLowerCase() === normalizedName)) {
        throw new GalleryConflictError('A gallery project with this title already exists.');
      }

      const projectId = existingId || randomUUID();
      const assetId = randomUUID();
      const temporaryDirectory = path.join(assetsDirectory, `.tmp-${assetId}`);
      const projectDirectory = path.join(assetsDirectory, assetId);
      let directoryPublished = false;
      let metadataPublished = false;

      try {
        await mkdir(temporaryDirectory, { recursive: true });
        const imageNames = [];
        const compressedImages = [];
        let orderedImages = images.map((image) => ({ input: image }));
        if (current) {
          if (!Array.isArray(order) || !order.length || order.length > Math.max(10, current.images.length + 10)
            || new Set(order).size !== order.length) {
            throw new GalleryConflictError('Keep at least one photo and use each photo only once.');
          }
          orderedImages = [];
          const usedUploads = new Set();
          for (const key of order) {
            if (/^new:\d+$/.test(key)) {
              const index = Number(key.slice(4));
              if (!images[index]) throw new GalleryConflictError('The selected photo order is invalid.');
              usedUploads.add(index);
              orderedImages.push({ input: images[index] });
            } else {
              if (!current.images.includes(key)) throw new GalleryConflictError('The selected photo does not belong to this project.');
              if (key.startsWith('/api/gallery/assets/')) {
                const [, , , , oldAssetId, filename] = key.split('/');
                orderedImages.push({ compressed: await readAsset(oldAssetId, filename) });
              } else {
                if (path.basename(key) !== key || key.includes('\\')) throw new GalleryConflictError('Invalid gallery image path.');
                let input;
                try {
                  input = await readFile(path.join(imagesDirectory, key));
                } catch (error) {
                  if (error.code !== 'ENOENT') throw error;
                  const response = await fetch(`https://stickman-handyman.com/images/${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(15000) });
                  if (!response.ok) throw new Error(`Unable to read original gallery photo (${response.status}).`);
                  input = Buffer.from(await response.arrayBuffer());
                }
                orderedImages.push({ input });
              }
            }
          }
          if (usedUploads.size !== images.length) throw new GalleryConflictError('Include every newly uploaded photo in the photo order.');
        }
        for (const [index, image] of orderedImages.entries()) {
          const compressed = image.compressed || await compressImage(image.input);
          const filename = `photo-${String(index + 1).padStart(2, '0')}.jpg`;
          await writeFile(path.join(temporaryDirectory, filename), compressed, { flag: 'wx' });
          imageNames.push(filename);
          compressedImages.push(compressed);
        }

        const preview = await sharp(compressedImages[0])
          .resize({ ...PREVIEW_SIZE, fit: 'cover', position: 'centre' })
          .jpeg({ quality: 75 })
          .toBuffer();
        await writeFile(path.join(temporaryDirectory, 'preview.jpg'), preview, { flag: 'wx' });
        await mkdir(assetsDirectory, { recursive: true });
        await rename(temporaryDirectory, projectDirectory);
        directoryPublished = true;

        const previous = storedProjects.find((entry) => entry.id === projectId);
        const project = {
          id: projectId,
          assetId,
          name: current?.name || name.trim(),
          images: imageNames,
          preview: 'preview.jpg',
          publishedAt: current?.publishedAt ?? new Date().toISOString(),
        };
        await writeStoredProjects(previous
          ? storedProjects.map((entry) => entry.id === projectId ? project : entry)
          : [...storedProjects, project]);
        metadataPublished = true;
        if (previous) {
          try {
            await rm(path.join(assetsDirectory, previous.assetId || previous.id), { recursive: true, force: true });
          } catch (error) {
            console.error('Failed to remove superseded gallery photos:', error);
          }
        }
        return toPublicProject(project);
      } catch (error) {
        if (directoryPublished && !metadataPublished) {
          await rm(projectDirectory, { recursive: true, force: true });
        }
        throw error;
      } finally {
        await rm(temporaryDirectory, { recursive: true, force: true });
      }
    });
  }

  async function deleteProject(id, expectedPreview) {
    return queueWrite(async () => {
      const storedProjects = await readStoredProjects();
      const previous = storedProjects.find((project) => project.id === id);
      const current = (await getProjects()).find((project) => project.id === id)
        || (previous?.deleted ? previous : null);
      if (!current) throw new GalleryConflictError('This project no longer exists. Reload the gallery.');
      if (current.preview !== expectedPreview) {
        throw new GalleryConflictError('This project has changed. Reopen it before deleting.');
      }
      const assetId = previous?.assetId || (previous && !previous.deleted ? previous.id : undefined);
      if (assetId && !/^[a-f0-9-]{36}$/i.test(assetId)) throw new Error('Invalid gallery asset identifier.');
      if (!previous?.deleted) {
        await writeStoredProjects([
          ...storedProjects.filter((project) => project.id !== id),
          { id, name: current.name, preview: current.preview, deleted: true, assetId },
        ]);
      }
      // Retain the tombstone so originals stay hidden and interrupted cleanup can be retried.
      if (assetId) await rm(path.join(assetsDirectory, assetId), { recursive: true, force: true });
      return current;
    });
  }

  async function readAsset(projectId, filename) {
    if (!/^[a-f0-9-]{36}$/i.test(projectId) || !/^(?:photo-\d{2,}|preview)\.jpg$/.test(filename)) {
      return null;
    }
    const projects = await readStoredProjects();
    const project = projects.find((entry) => !entry.deleted && (entry.assetId || entry.id) === projectId);
    if (!project || (!project.images.includes(filename) && project.preview !== filename)) {
      return null;
    }
    return readFile(path.join(assetsDirectory, projectId, filename));
  }

  return {
    addProject: (name, images) => saveProject(name, images),
    updateProject: (id, preview, order, images) => saveProject('Existing project', images, id, preview, order),
    deleteProject,
    getProjects,
    readAsset,
  };
}

const galleryStorage = createGalleryStorage();

export const addGalleryProject = galleryStorage.addProject;
export const updateGalleryProject = galleryStorage.updateProject;
export const deleteGalleryProject = galleryStorage.deleteProject;
export const getGalleryProjects = galleryStorage.getProjects;
export const readGalleryAsset = galleryStorage.readAsset;
