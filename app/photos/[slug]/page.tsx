import { previewSrcSet } from '../../../lib/responsive-previews';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import LicencePicker from '../../../components/LicencePicker';
import { findPhoto } from '../../../lib/catalog';
import { currentCustomer } from '../../../lib/customer-context';
import { isShopRuntime } from '../../../lib/security';
import { aspectRatio, downloadSize } from '../../../lib/photos';
import { stripeConfigured } from '../../../lib/stripe';

export const dynamic = 'force-dynamic';
type PhotoPageProps = { params: Promise<{ slug: string }> };
const pixels = new Intl.NumberFormat('en-GB');

export async function generateMetadata({ params }: PhotoPageProps): Promise<Metadata> {
  const { slug } = await params;
  const photo = await findPhoto(slug);
  return { title: `${photo ? photo.title : 'Photo not found'} | Timurs` };
}

export default async function PhotoPage({ params }: PhotoPageProps) {
  const { slug } = await params;
  const photo = await findPhoto(slug);
  if (!photo) notFound();
  const customer = photo.sample ? undefined : await currentCustomer();
  const dimensions = photo.originalDimensions ?? photo;

  return <div className="photo-page">
    <Link className="collection-return" href="/"><span aria-hidden="true">← </span>Back to the collection</Link>
    <section className="photo-detail" aria-labelledby="photo-title">
      <div className="photo-detail-copy">
        <p className="photo-collection">{photo.collection}</p>
        <h1 id="photo-title">{photo.title}</h1>
        <p className="photo-description">{photo.description}</p>
      </div>
      <figure className="photo-detail-figure">
        <div className="photo-detail-image">
          <img width={photo.width} height={photo.height} src={photo.preview} srcSet={previewSrcSet(photo)} sizes="(max-width: 760px) 88vw, (max-width: 1440px) 51vw, 735px" fetchPriority="high"
            alt={photo.imageDescription ?? photo.description} />
        </div>
        <figcaption>{photo.sample ? 'Watermarked sample artwork' : 'Watermarked preview'}</figcaption>
      </figure>
      <div className="photo-sale">
        <dl className="photo-specification">
          <div>
            <dt>{photo.originalDimensions ? 'Original dimensions' : 'Preview dimensions'}</dt>
            <dd>{pixels.format(dimensions.width)} × {pixels.format(dimensions.height)} px</dd>
          </div>
          {!photo.sample && <div><dt>Delivery</dt><dd>Digital download</dd></div>}
          {photo.originalFormat && <div><dt>File format</dt><dd>{photo.originalFormat.toUpperCase()}</dd></div>}
          {photo.originalBytes && <div><dt>Download size</dt><dd>{downloadSize(photo.originalBytes)}</dd></div>}
          {photo.originalDimensions && <div><dt>Aspect ratio</dt><dd>{aspectRatio(photo.originalDimensions)}</dd></div>}
          {photo.originalColourProfile && <div><dt>Colour profile</dt><dd>{photo.originalColourProfile}</dd></div>}
        </dl>
        <LicencePicker verifiedEmail={customer?.email} prices={photo.prices} sample={photo.sample}
          photoId={photo.sample ? undefined : photo.slug.slice(6)} checkoutEnabled={isShopRuntime() && stripeConfigured()} />
      </div>
    </section>
  </div>;
}
