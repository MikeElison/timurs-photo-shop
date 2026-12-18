import 'server-only';
import { db, queryPageWithTotal } from './db';
import type { StorageLocation } from './object-storage';
import { photos, prices, type Photo } from './photos';
import { isPhotoId } from './catalog-validation';
import { rawFilename } from './photo-metadata';
import { cache } from 'react';
import { ADMIN_PHOTO_PAGE_SIZE, GALLERY_PAGE_SIZE, pageOf, parsePage } from './pagination';
import { isStagingRuntime } from './security';
export type CataloguePhoto = Photo & {
  id: string; published: boolean; featured: boolean; storage: StorageLocation; revision: number;
  publishedAt: Date | null; lastEditedAt: Date | null;
};
type Row = Omit<CataloguePhoto, 'slug' | 'preview' | 'sample' | 'originalDimensions' | 'originalFormat' | 'originalBytes' | 'originalColourProfile' | 'imageDescription' | 'responsivePreview' | 'publishedAt' | 'lastEditedAt' | 'captureDetails' | 'hiddenOriginalSpecs'> & {
  published_at: Date | null; last_edited_at: Date | null;
  image_description: string | null; responsive_preview: boolean;
  original_width: number | null; original_height: number | null;
  original_format: Photo['originalFormat'] | null; original_bytes: number | null; original_colour_profile: string | null;
  capture_details: Photo['captureDetails']; hidden_original_specs: Photo['hiddenOriginalSpecs'];
};
const photoColumns = `id,title,collection,description,width,height,prices,published,storage,revision,featured,published_at,last_edited_at,
  original_width,original_height,original_format,original_bytes,original_colour_profile,image_description,responsive_preview`;
function fromRow(row: Row): CataloguePhoto {
  const { original_width: originalWidth, original_height: originalHeight, original_format, original_bytes, original_colour_profile,
    image_description, responsive_preview, published_at, last_edited_at, capture_details, hidden_original_specs, ...photo } = row;
  const originalDimensions = originalWidth && originalHeight ? { width: originalWidth, height: originalHeight } : undefined;
  // Also correct JPEG suffixes on RAW listings saved before automatic naming.
  const name = capture_details?.OriginalFilename;
  if (name && original_format && original_format !== 'jpeg' && original_format !== 'png' && /\.jpe?g$/i.test(name.value)) {
    name.value = rawFilename(name.value, original_format);
  }
  return { ...photo, slug: `photo-${photo.id}`, preview: `/previews/${photo.id}`, sample: false, originalDimensions,
    originalFormat: original_format ?? undefined, originalBytes: original_bytes ?? undefined,
    originalColourProfile: original_colour_profile ?? undefined, imageDescription: image_description ?? undefined,
    responsivePreview: responsive_preview, publishedAt: published_at, lastEditedAt: last_edited_at,
    captureDetails: capture_details, hiddenOriginalSpecs: hidden_original_specs };
}
export const samplePhotos: Photo[] = photos.map(photo => ({ ...photo, preview: `/previews/${photo.slug}.svg`, sample: true, width: 800, height: 1000, prices }));
function catalogueEnabled() {
  return process.env.STAGING_MODE === '1' ? isStagingRuntime() : process.env.LOCAL_CATALOG === '1';
}
const galleryOrder = 'featured DESC, created_at DESC, id';
type CatalogueFilters = { q?: string; visibility?: string; sort?: string; direction?: string };
const adminCatalogueFrom = `photos WHERE retired_at IS NULL
  AND ($1::text IS NULL OR strpos(lower(title), lower($1)) > 0 OR strpos(lower(collection), lower($1)) > 0)
  AND ($2::boolean IS NULL OR published=$2)`;

export async function listAdminPhotos(requestedPage = 1, size = ADMIN_PHOTO_PAGE_SIZE, filters: CatalogueFilters = {}) {
  const page = parsePage(requestedPage);
  if (!catalogueEnabled()) return { ...pageOf<CataloguePhoto>([], page, size), total: 0 };
  const direction = filters.direction === 'oldest' ? 'ASC' : 'DESC';
  const dateColumn = filters.sort === 'published' ? 'published_at' : filters.sort === 'edited' ? 'last_edited_at' : undefined;
  const catalogueOrder = dateColumn ? `${dateColumn} ${direction} NULLS LAST, created_at DESC` : `created_at ${direction}`;
  const orderBy = `is_gallery_lead DESC, ${catalogueOrder}, id`;
  const published = filters.visibility === 'published' ? true : filters.visibility === 'draft' ? false : null;
  const { items, total } = await queryPageWithTotal<Row & { created_at: Date; is_gallery_lead: boolean | null }>({
    filteredFrom: adminCatalogueFrom,
    pageSql: `SELECT ${photoColumns}, created_at, (id=(SELECT id FROM photos WHERE published ORDER BY ${galleryOrder} LIMIT 1)) AS is_gallery_lead
      FROM ${adminCatalogueFrom} ORDER BY ${orderBy} LIMIT $3 OFFSET $4`,
    orderBy,
    values: [filters.q || null, published, size, (page - 1) * size],
  });
  const photos = items.map(({ created_at: _createdAt, is_gallery_lead: _isLead, ...row }) => fromRow(row));
  return { items: photos, page, total, hasNext: page * size < total };
}

export async function listUploaded(publishedOnly = true, requestedPage = 1, size = GALLERY_PAGE_SIZE, filters: CatalogueFilters = {}) {
  if (!publishedOnly) return listAdminPhotos(requestedPage, size, filters);
  const page = parsePage(requestedPage);
  if (!catalogueEnabled()) return pageOf<CataloguePhoto>([], page, size);
  const result = await db.query<Row>(`SELECT ${photoColumns} FROM photos WHERE published ORDER BY ${galleryOrder} LIMIT $1 OFFSET $2`,
    [size + 1, (page - 1) * size]);
  return pageOf(result.rows.map(fromRow), page, size);
}
export async function galleryPhotos(page = 1) {
  const result = await listUploaded(true, page);
  return { ...result, items: [...result.items, ...(!result.hasNext && (result.items.length || result.page === 1) ? samplePhotos : [])] as Photo[] };
}
export async function findUploaded(id: string, publishedOnly = true): Promise<CataloguePhoto | undefined> {
  if (!isPhotoId(id) || !catalogueEnabled()) return undefined;
  const result = await db.query<Row>(`SELECT ${photoColumns},hidden_original_specs,
    CASE WHEN $2 THEN (
      SELECT jsonb_object_agg(key,value) FROM jsonb_each(capture_details) WHERE value->'visible' = 'true'::jsonb
    ) ELSE capture_details END AS capture_details
    FROM photos WHERE id = $1 AND retired_at IS NULL AND ($2::boolean = false OR published = true)`, [id, publishedOnly]);
  return result.rows[0] ? fromRow(result.rows[0]) : undefined;
}
type PreviewPhoto = Pick<CataloguePhoto, 'width' | 'height' | 'published' | 'storage' | 'responsivePreview'>;
export async function findUploadedPreview(id: string): Promise<PreviewPhoto | undefined> {
  if (!isPhotoId(id) || !catalogueEnabled()) return undefined;
  const result = await db.query<PreviewPhoto>(`SELECT width,height,published,storage,responsive_preview AS "responsivePreview"
    FROM photos WHERE id=$1 AND retired_at IS NULL`, [id]);
  return result.rows[0];
}
// Deduplicate metadata/page reads within one render, without caching publication
// status across requests or keeping private data in a shared page cache.
export const findPhoto = cache(async (slug: string) => {
  return samplePhotos.find(photo => photo.slug === slug) ?? (slug.startsWith('photo-') ? findUploaded(slug.slice(6)) : undefined);
});
