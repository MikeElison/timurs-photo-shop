import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';

const require = createRequire(import.meta.url);
const regular = require.resolve('@expo-google-fonts/noto-sans/400Regular/NotoSans_400Regular.ttf');
const bold = require.resolve('@expo-google-fonts/noto-sans/700Bold/NotoSans_700Bold.ttf');

export type PaidReceipt = {
  id: string;
  photo_title: string;
  photo_collection: string | null;
  licence: string;
  licence_terms: string;
  amount: number;
  currency: string;
  email: string;
  paid_at: Date;
};

export const receiptFilename = (orderId: string) => `timurs-receipt-${orderId}.pdf`;

export async function makeReceiptPdf(order: PaidReceipt): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4', margin: 54, font: regular,
    info: { Title: 'Timurs Photography - Test purchase receipt', Author: 'Timurs Photography', CreationDate: order.paid_at },
  });
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', chunk => chunks.push(chunk));
    doc.once('end', () => resolve(Buffer.concat(chunks)));
    doc.once('error', reject);
    const ink = '#242C29', green = '#293F37', muted = '#53645C';
    const width = doc.page.width - 108;

    try {
      doc.font(bold).fontSize(11).fillColor(green).text('TIMURS PHOTOGRAPHY', { characterSpacing: 1.4 });
      doc.moveDown(1.05).fontSize(27).text('Purchase receipt');
      doc.moveDown(0.35).fontSize(10).text('STRIPE TEST MODE  /  NO REAL PAYMENT', { characterSpacing: 0.7 });
      doc.moveDown(2);
      const y = doc.y;
      doc.moveTo(54, y).lineTo(54 + width, y).strokeColor('#B5C5BB').stroke();
      doc.moveDown(1.5);

      const detail = (label: string, value: string) => {
        doc.font(bold).fontSize(9).fillColor(muted).text(label);
        doc.font(regular).fontSize(11).fillColor(ink).text(value, { lineGap: 2 });
        doc.moveDown(0.75);
      };
      detail('ORDER NUMBER', order.id);
      detail('PURCHASE DATE (UTC)', order.paid_at.toISOString().replace('T', ' ').slice(0, 19));
      detail('BUYER EMAIL', order.email);
      detail('PHOTOGRAPH', order.photo_title);
      if (order.photo_collection) detail('COLLECTION', order.photo_collection);
      detail('LICENCE', order.licence === 'commercial' ? 'Commercial' : 'Personal');

      doc.moveDown(0.45);
      const amountY = doc.y;
      doc.rect(54, amountY, width, 62).fill('#E8EFE9');
      doc.font(bold).fontSize(9).fillColor(green).text('TEST AMOUNT', 69, amountY + 11, { width: width - 30 });
      doc.fontSize(21).text(`${(order.amount / 100).toFixed(2)} ${order.currency}`, 69, amountY + 26, { width: width - 30 });
      doc.x = 54;
      doc.y = amountY + 82;
      const termsHeight = doc.font(regular).fontSize(11).heightOfString(order.licence_terms, { width, lineGap: 2 });
      if (doc.y + termsHeight + 76 > doc.page.maxY()) {
        doc.font(regular).fontSize(9).fillColor(muted).text('Your recorded licence terms follow on the next page.');
        doc.addPage();
        doc.font(bold).fontSize(16).fillColor(green).text('Timurs Photography');
        doc.moveDown(0.8);
        detail('ORDER NUMBER', order.id);
      }
      detail('PURCHASED LICENCE TERMS', order.licence_terms);
      doc.moveDown(0.7).font(regular).fontSize(9).fillColor(muted)
        .text('Keep this receipt for your records. Use the separate link in your purchase email to access the original.');
      doc.end();
    } catch (error) { doc.destroy(); reject(error); }
  });
}
