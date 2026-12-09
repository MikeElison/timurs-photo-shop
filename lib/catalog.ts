import 'server-only';
import { db } from './db';
import type { StorageLocation } from './object-storage';
import { photos, prices, type Photo } from './photos';
import { isPhotoId } from './catalog-validation';
import { cache } from 'react';
import { GALLERY_PAGE_SIZE, pageOf, parsePage } from './pagination';
import { isStagingRuntime } from './security';
export type CataloguePhoto = Photo & { id: string; published: boolean; featured: boolean; storage: StorageLocation; revision: number };
type Row = Omit<CataloguePhoto, 'slug' | 'preview' | 'sample' | 'originalDimensions' | 'originalFormat' | 'originalBytes' | 'originalColourProfile' | 'imageDescription' | 'responsivePreview'> & {
  image_description: string | null; responsive_preview: boolean;
  original_width: number | null; original_height: number | null;
  original_format: Photo['originalFormat'] | null; original_bytes: number | null; original_colour_profile: string | null;
};
const photoColumns = `id,title,collection,description,width,height,prices,published,storage,revision,featured,
  original_width,original_height,original_format,original_bytes,original_colour_profile,image_description,responsive_preview`;
function fromRow(row: Row): CataloguePhoto {
  const { original_width: originalWidth, original_height: originalHeight, original_format, original_bytes, original_colour_profile,
    image_description, responsive_preview, ...photo } = row;
  const originalDimensions = originalWidth && originalHeight ? { width: originalWidth, height: originalHeight } : undefined;
  return { ...photo, slug: `photo-${photo.id}`, preview: `/previews/${photo.id}`, sample: false, originalDimensions,
    originalFormat: original_format ?? undefined, originalBytes: original_bytes ?? undefined,
    originalColourProfile: original_colour_profile ?? undefined, imageDescription: image_description ?? undefined,
    responsivePreview: responsive_preview };
}
export const samplePhotos: Photo[] = photos.map(photo => ({ ...photo, preview: `/previews/${photo.slug}.svg`, sample: true, width: 800, height: 1000, prices }));
function catalogueEnabled() {
  return process.env.STAGING_MODE === '1' ? isStagingRuntime() : process.env.LOCAL_CATALOG === '1';
}
export async function listUploaded(publishedOnly = true, requestedPage = 1, size = GALLERY_PAGE_SIZE, filters: { q?: string; visibility?: string } = {}) {
  const page = parsePage(requestedPage);
  if (!catalogueEnabled()) return pageOf<CataloguePhoto>([], page, size);
  const listing = publishedOnly ? 'WHERE published ORDER BY featured DESC, created_at DESC, id' : `
    WHERE retired_at IS NULL AND ($3::text IS NULL OR strpos(lower(title), lower($3)) > 0 OR strpos(lower(collection), lower($3)) > 0)
    AND ($4::boolean IS NULL OR published=$4) ORDER BY created_at DESC, id`;
  const values = [size + 1, (page - 1) * size];
  const published = filters.visibility === 'published' ? true : filters.visibility === 'draft' ? false : null;
  const result = await db.query<Row>(`SELECT ${photoColumns} FROM photos ${listing} LIMIT $1 OFFSET $2`, publishedOnly ? values : [...values, filters.q || null, published]);
  return pageOf(result.rows.map(fromRow), page, size);
}
export async function galleryPhotos(page = 1) {
  const result = await listUploaded(true, page);
  return { ...result, items: [...result.items, ...(!result.hasNext && (result.items.length || result.page === 1) ? samplePhotos : [])] as Photo[] };
}
export async function findUploaded(id: string, publishedOnly = true): Promise<CataloguePhoto | undefined> {
  if (!isPhotoId(id) || !catalogueEnabled()) return undefined;
  const result = await db.query<Row>(`SELECT ${photoColumns} FROM photos WHERE id = $1 AND retired_at IS NULL AND ($2::boolean = false OR published = true)`, [id, publishedOnly]);
  return result.rows[0] ? fromRow(result.rows[0]) : undefined;
}
// Deduplicate metadata/page reads within one render, without caching publication
// status across requests or keeping private data in a shared page cache.
export const findPhoto = cache(async (slug: string) => {
  return samplePhotos.find(photo => photo.slug === slug) ?? (slug.startsWith('photo-') ? findUploaded(slug.slice(6)) : undefined);
});
