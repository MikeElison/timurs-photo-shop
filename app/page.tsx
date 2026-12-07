import type { Metadata } from 'next';
import Link from 'next/link';
import { money } from '../lib/photos';
import { galleryPhotos, samplePhotos } from '../lib/catalog';
import { parsePage } from '../lib/pagination';
import Pagination from '../components/Pagination';
import { isStagingRuntime } from '../lib/security';
export const metadata: Metadata = { title: 'The collection | Timurs' };
export const dynamic = 'force-dynamic';
export default async function Gallery({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const page = parsePage((await searchParams).page);
  let photos, hasNext = false, unavailable = false;
  try { const result = await galleryPhotos(page); photos = result.items; hasNext = result.hasNext; }
  catch { photos = samplePhotos; unavailable = true; }
  return <>
    <section className="intro"><p className="eyebrow">THE COLLECTION / 01</p><h1>A moment.<br/><em>A different perspective.</em></h1><div className="intro-bottom"><p>A space for photographs of light, landscape, and the quiet in between. Explore this first sketch of Timurs’s shop.</p><span>{photos.length} studies on this page ↓</span></div></section>
    {unavailable && <p className="catalogue-message" role="status">The photo database is unavailable. Only sample artwork is shown. {isStagingRuntime() ? 'Check the staging database connection.' : <>Run <code>npm run db:start</code> to see published uploads.</>}</p>}
    <section className="gallery" aria-label="Photo gallery">{photos.map((photo, index) => <article key={photo.slug}>
      <Link className="image-link" href={`/photos/${photo.slug}`} aria-label={`View ${photo.title}`}><img src={photo.preview} width={photo.width} height={photo.height} loading={index < 3 ? 'eager' : 'lazy'} decoding="async" alt={`${photo.sample ? 'Sample landscape illustration' : 'Watermarked photograph'}: ${photo.title}`} /><span className="sample-tag">{photo.sample ? 'SAMPLE ARTWORK' : 'WATERMARKED PREVIEW'}</span></Link>
      <div className="caption"><div><p className="eyebrow">{String(index + 1).padStart(2, '0')} / {photo.collection}</p><h2><Link href={`/photos/${photo.slug}`}>{photo.title}</Link></h2></div><span>From {money(photo.prices.GBP.personal, 'GBP')}<small>{photo.sample ? 'Sample personal licence' : 'Personal licence'}</small></span></div>
    </article>)}</section>
    {!photos.length && <p>No photos on this page. <Link href="/">Return to the first page</Link>.</p>}
    <Pagination page={page} hasNext={hasNext} path="/"/>
    <section className="note"><p className="eyebrow">A NOTE ABOUT THIS PREVIEW</p><h2>A beginning, with room to grow.</h2><p>Artwork labelled “Sample” is illustrative and is not photography by Timurs. Uploaded photographs have watermarked previews. Published uploads support test purchases once Stripe test credentials are configured. Licence descriptions remain placeholders.</p></section>
  </>;
}
