import Busboy from 'busboy';
import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin } from '../middleware/auth.js';
import { addGalleryProject, updateGalleryProject, deleteGalleryProject, GalleryConflictError, GalleryInputError, getGalleryProjects, readGalleryAsset } from '../services/galleryStorage.js';
import { recordAudit } from '../services/store.js';

export const galleryRouter = Router();

const MAX_IMAGE_COUNT = 10;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 40 * 1024 * 1024;

class UploadRequestError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.name = 'UploadRequestError';
    this.statusCode = statusCode;
  }
}

function parseProjectUpload(req, editing = false) {
  return new Promise((resolve, reject) => {
    let parser;
    try {
      parser = Busboy({
        headers: req.headers,
        limits: {
          files: MAX_IMAGE_COUNT,
          fileSize: MAX_FILE_BYTES,
          fields: editing ? 2 : 1,
          fieldSize: editing ? 32 * 1024 : 480,
          parts: MAX_IMAGE_COUNT + (editing ? 2 : 1),
        },
      });
    } catch {
      reject(new UploadRequestError(400, 'Choose a project title and image files to upload.'));
      return;
    }

    let title = '';
    let titleSeen = false;
    const fields = {};
    let uploadedBytes = 0;
    let requestError = null;
    const images = [];

    function setError(error) {
      requestError ||= error;
    }

    parser.on('field', (fieldName, value, info) => {
      if (editing) {
        if (!['preview', 'order'].includes(fieldName) || Object.hasOwn(fields, fieldName) || info.valueTruncated) {
          setError(new UploadRequestError(400, 'The project edit is invalid.'));
        } else {
          fields[fieldName] = value;
        }
        return;
      }
      if (fieldName !== 'title' || titleSeen || info.valueTruncated) {
        setError(new UploadRequestError(400, 'The project title is missing or invalid.'));
        return;
      }
      titleSeen = true;
      title = value;
    });

    parser.on('file', (fieldName, stream) => {
      if (fieldName !== 'photos') {
        setError(new UploadRequestError(400, 'Upload photos using the gallery form.'));
        stream.resume();
        return;
      }

      const chunks = [];
      const imageIndex = images.length;
      images.push(null);
      let fileBytes = 0;
      stream.on('limit', () => setError(new UploadRequestError(413, 'Each photo must be 8 MB or smaller.')));
      stream.on('data', (chunk) => {
        if (requestError) return;
        if (uploadedBytes + chunk.length > MAX_UPLOAD_BYTES) {
          setError(new UploadRequestError(413, 'The selected photos exceed the 40 MB upload limit.'));
          chunks.length = 0;
          return;
        }
        uploadedBytes += chunk.length;
        fileBytes += chunk.length;
        chunks.push(chunk);
      });
      stream.on('end', () => {
        if (!requestError && fileBytes > 0) images[imageIndex] = Buffer.concat(chunks);
        else if (!requestError) setError(new UploadRequestError(400, 'Empty photos cannot be uploaded.'));
      });
      stream.on('error', () => setError(new UploadRequestError(400, 'The photo upload was interrupted.')));
    });

    parser.on('fieldsLimit', () => setError(new UploadRequestError(400, 'Only a project title and photos can be uploaded.')));
    parser.on('filesLimit', () => setError(new UploadRequestError(413, 'Choose no more than 10 photos.')));
    parser.on('partsLimit', () => setError(new UploadRequestError(400, 'The upload contains too many form fields.')));
    parser.on('error', () => reject(new UploadRequestError(400, 'The photo upload could not be read.')));
    parser.on('finish', () => {
      if (requestError) {
        reject(requestError);
        return;
      }
      if (editing) {
        let order;
        try {
          order = JSON.parse(fields.order);
        } catch {
          reject(new UploadRequestError(400, 'The photo order is invalid.'));
          return;
        }
        if (!fields.preview || !Array.isArray(order) || order.some((key) => typeof key !== 'string')) {
          reject(new UploadRequestError(400, 'The project edit is invalid.'));
          return;
        }
        resolve({ preview: fields.preview, order, images });
        return;
      }
      const parsed = z.object({
        title: z.string().trim().min(1).max(120),
      }).safeParse({ title });
      if (!parsed.success) {
        reject(new UploadRequestError(400, 'Enter a project title of 1 to 120 characters.'));
      } else if (images.length === 0) {
        reject(new UploadRequestError(400, 'Select at least one photo for the project.'));
      } else {
        resolve({ title: parsed.data.title, images });
      }
    });

    req.pipe(parser);
  });
}

galleryRouter.get('/projects', async (req, res) => {
  try {
    return res.json({ projects: await getGalleryProjects() });
  } catch (error) {
    console.error('Failed to load gallery projects:', error);
    return res.status(500).json({ error: 'Unable to load gallery projects right now.' });
  }
});

galleryRouter.post('/projects', requireAdmin, async (req, res) => {
  try {
    const { title, images } = await parseProjectUpload(req);
    const project = await addGalleryProject(title, images);
    recordAudit({
      actorType: 'admin',
      actorId: req.admin.id,
      action: 'gallery.project.published',
      entityType: 'gallery-project',
      entityId: project.id,
      metadata: { title: project.name, imageCount: project.images.length },
    });
    return res.status(201).json({ project });
  } catch (error) {
    if (error instanceof UploadRequestError || error instanceof GalleryConflictError || error instanceof GalleryInputError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('Failed to publish gallery project:', error);
    return res.status(500).json({ error: 'Unable to publish the gallery project right now.' });
  }
});

galleryRouter.put('/projects/:projectId', requireAdmin, async (req, res) => {
  try {
    const { preview, order, images } = await parseProjectUpload(req, true);
    const project = await updateGalleryProject(req.params.projectId, preview, order, images);
    recordAudit({
      actorType: 'admin', actorId: req.admin.id, action: 'gallery.project.updated',
      entityType: 'gallery-project', entityId: project.id,
      metadata: { imageCount: project.images.length },
    });
    return res.json({ project });
  } catch (error) {
    if (error instanceof UploadRequestError || error instanceof GalleryConflictError || error instanceof GalleryInputError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('Failed to update gallery project:', error);
    return res.status(500).json({ error: 'Unable to save the gallery project right now.' });
  }
});

galleryRouter.delete('/projects/:projectId', requireAdmin, async (req, res) => {
  const parsed = z.object({ preview: z.string().min(1).max(4096) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Reopen the project before deleting it.' });
  try {
    const project = await deleteGalleryProject(req.params.projectId, parsed.data.preview);
    recordAudit({
      actorType: 'admin', actorId: req.admin.id, action: 'gallery.project.deleted',
      entityType: 'gallery-project', entityId: project.id,
      metadata: { title: project.name },
    });
    return res.json({ deleted: true });
  } catch (error) {
    if (error instanceof GalleryConflictError) return res.status(error.statusCode).json({ error: error.message });
    console.error('Failed to delete gallery project:', error);
    return res.status(500).json({ error: 'Unable to finish deleting this project. Retry Delete Project or reload the gallery to check its status.' });
  }
});

galleryRouter.get('/assets/:projectId/:filename', async (req, res) => {
  try {
    const image = await readGalleryAsset(req.params.projectId, req.params.filename);
    if (!image) return res.status(404).end();
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.type('jpeg');
    return res.send(image);
  } catch (error) {
    if (error.code === 'ENOENT') return res.status(404).end();
    console.error('Failed to read gallery image:', error);
    return res.status(500).json({ error: 'Unable to load this gallery image right now.' });
  }
});
