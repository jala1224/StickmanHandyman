export type GalleryProject = { id: string; name: string; preview: string; images: string[] };
export type GalleryUpload = { uri: string; name: string; type: string; size: number };
export type GalleryPhoto = { key: string; url: string; upload?: GalleryUpload };
export type GalleryRect = { x: number; y: number; width: number; height: number };
export const MAX_GALLERY_UPLOAD_PHOTOS = 10;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_BATCH_BYTES = 40 * 1024 * 1024;

export function readGalleryProjects(value: unknown): GalleryProject[] {
  if (!Array.isArray(value) || !value.every((project): project is GalleryProject =>
    project !== null && typeof project === 'object' && typeof project.id === 'string'
    && typeof project.name === 'string' && typeof project.preview === 'string'
    && Array.isArray(project.images) && project.images.length > 0 && project.images.every((image: unknown) => typeof image === 'string'))) {
    throw new Error('The API returned invalid gallery project data.');
  }
  return value;
}
export function galleryImageUrl(image: string, apiOrigin: string) {
  return image.startsWith('/api/gallery/assets/')
    ? `${apiOrigin}${image}`
    : `https://stickman-handyman.com/images/${encodeURIComponent(image)}`;
}

export function validateGalleryUploads(photos: readonly GalleryPhoto[]) {
  const uploads = photos.flatMap(photo => photo.upload ? [photo.upload] : []);
  if (uploads.length > MAX_GALLERY_UPLOAD_PHOTOS) {
    throw new Error(`Save up to ${MAX_GALLERY_UPLOAD_PHOTOS} new photos at a time.`);
  }
  if (uploads.some(file => !Number.isSafeInteger(file.size) || file.size <= 0)) {
    throw new Error('A prepared photo is empty or unavailable. Select it again.');
  }
  if (uploads.some(file => file.size > MAX_FILE_BYTES)) {
    throw new Error('A photo is still larger than 8 MB after compression. Choose a smaller copy.');
  }
  if (uploads.reduce((total, file) => total + file.size, 0) > MAX_BATCH_BYTES) {
    throw new Error('The compressed photos exceed 40 MB total. Save them in smaller batches.');
  }
}

export function galleryPhotoOrder(photos: readonly GalleryPhoto[]) {
  if (!photos.length) throw new Error('Keep at least one photo in the project.');
  validateGalleryUploads(photos);
  let index = 0;
  return photos.map(photo => photo.upload ? `new:${index++}` : photo.key);
}

export function moveGalleryPhoto(photos: readonly GalleryPhoto[], key: string, target: number) {
  const index = photos.findIndex(photo => photo.key === key);
  if (index < 0 || target < 0 || target >= photos.length || index === target) return photos;
  const result = [...photos];
  const [photo] = result.splice(index, 1);
  result.splice(target, 0, photo);
  return result;
}

export function containsGalleryPoint(rect: GalleryRect, x: number, y: number) {
  return x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;
}

export function galleryDropIndex(rect: GalleryRect, columns: number, count: number, x: number, y: number) {
  if (!count || !containsGalleryPoint(rect, x, y)) return -1;
  const column = Math.floor((x - rect.x) / (rect.width / columns));
  const row = Math.floor((y - rect.y) / (rect.height / Math.ceil(count / columns)));
  const index = row * columns + column;
  return index < count ? index : -1;
}
