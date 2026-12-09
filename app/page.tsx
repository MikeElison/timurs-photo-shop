import { previewSrcSet } from '../lib/responsive-previews';
import type { Metadata } from 'next';
import Link from 'next/link';
import Pagination from '../components/Pagination';
import { galleryPhotos, samplePhotos } from '../lib/catalog';
import { parsePage } from '../lib/pagination';
import { money, type Photo } from '../lib/photos';
import { isStagingRuntime } from '../lib/security';

export const metadata: Metadata = { title: 'The collection | Timurs' };
export const dynamic = 'force-dynamic';

function PhotoCard({ photo, featured = false, eager = false }: { photo: Photo; featured?: boolean; eager?: boolean }) {
  const href = `/photos/${photo.slug}`;
  const portraitLead = featured && photo.height > photo.width;
  const sizes = portraitLead
    ? '(max-width: 760px) min(88vw, 56svh, 33.6rem), min(56vw, 56svh, 33.6rem)'
    : featured
      ? '(max-width: 760px) 88vw, (max-width: 1440px) 56vw, 810px'
      : '(max-width: 540px) 88vw, (max-width: 980px) 43vw, (max-width: 1440px) 28vw, 400px';
  const Title = featured ? 'h2' : 'h3';
  return <article className={`photo-card${featured ? ' featured-photo' : ''}${portraitLead ? ' featured-photo-portrait' : ''}`}>
    <div className="photo-card-image">
      <img src={photo.preview} srcSet={previewSrcSet(photo)} sizes={sizes} width={photo.width} height={photo.height}
        loading={featured || eager ? 'eager' : 'lazy'} fetchPriority={featured ? 'high' : undefined} decoding="async"
        alt={photo.imageDescription ?? (photo.sample ? photo.description : photo.title)} />
      <span className="photo-preview-label">{photo.sample ? 'Sample artwork' : 'Watermarked preview'}</span>
    </div>
    <div className="photo-card-caption">
      <div>
        <p className="photo-collection">{photo.collection}</p>
        <Title><Link className="photo-card-link" href={href}>{photo.title}</Link></Title>
      </div>
      <p className="photo-card-price">{photo.sample ? 'Sample price' : 'Personal licence'}<strong>{money(photo.prices.GBP.personal, 'GBP')}</strong></p>
    </div>
  </article>;
}

export default async function Gallery({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const page = parsePage((await searchParams).page);
  let photos, hasNext = false, unavailable = false;
  try { const result = await galleryPhotos(page); photos = result.items; hasNext = result.hasNext; }
  catch { photos = samplePhotos; unavailable = true; }
  const featured = page === 1 ? photos[0] : undefined;
  const gallery = featured ? photos.slice(1) : photos;

  return <div className="collection-page">
    <section className={`collection-intro${featured ? ' collection-feature' : ''}`} aria-labelledby="collection-title">
      <div className="collection-intro-copy">
        <h1 id="collection-title">The collection</h1>
        {featured && <>
          <p>{featured.sample ? 'A preview of Timurs’s photography shop, with sample artwork.' : 'Photographs by Timurs, available as digital downloads for personal and commercial use.'}</p>
          {gallery.length > 0 && <a className="collection-jump" href="#gallery-title">Browse the gallery <span aria-hidden="true">↓</span></a>}
        </>}
      </div>
      {featured && <PhotoCard photo={featured} featured />}
    </section>
    {unavailable && <p className="catalogue-message" role="status">The photo database is unavailable. Only sample artwork is shown. {isStagingRuntime() ? 'Check the staging database connection.' : <>Run <code>npm run db:start</code> to see published uploads.</>}</p>}
    {gallery.length > 0 && <section className="collection-gallery" aria-labelledby="gallery-title">
      <h2 id="gallery-title" tabIndex={-1}>{featured ? 'More from the collection' : 'Photographs'}</h2>
      <div className="photo-grid">
        {gallery.map((photo, index) => <PhotoCard key={photo.slug} photo={photo} eager={!featured && index < 3} />)}
      </div>
    </section>}
    {!photos.length && <p>No photos on this page. <Link href="/">Return to the first page</Link>.</p>}
    <Pagination page={page} hasNext={hasNext} path="/" />
  </div>;
}
