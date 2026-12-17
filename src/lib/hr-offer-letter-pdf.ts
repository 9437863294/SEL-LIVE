/**
 * An issued letter (offer or appointment) as a PDF, drawn with pdf-lib — no browser — so the server
 * can attach it to the offer email. It follows the letter's own page setup (paper, margins, text
 * size, whether the letterhead prints) and lays out the same blocks as the printed letter: reference
 * and date, the To-block, the underlined title, salutation, opening, numbered terms, closing,
 * signatory and acceptance.
 *
 * Text is set in Helvetica (the PDF standard font), which covers the Latin letters, quotes and dashes
 * a letter uses; anything outside it is swapped for a near equivalent (₹ → Rs.) rather than failing.
 */

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from 'pdf-lib';
import { DEFAULT_LETTER_PAGE, LETTER_PAPER_SIZES, type LetterRun, type RenderedOfferLetter } from './hr-offer-letter';

const MM = 72 / 25.4;
/** CSS px → PDF points, so a 13 px letter on screen is 9.75 pt on paper, as when printed. */
const PX = 0.75;

export interface PdfLetterhead {
  name: string;
  /** #rrggbb — the company name and the divider. */
  accentColor?: string;
  headerNote?: string | null;
  tagline?: string | null;
  /** Address, tax line, contact line — one each. */
  details: string[];
  layout: 'left' | 'center' | 'split';
  divider: 'none' | 'line' | 'double' | 'bar';
  logo?: { bytes: Uint8Array; type: 'png' | 'jpg' } | null;
}

interface Style {
  bold?: boolean;
  italic?: boolean;
  sup?: boolean;
}
interface Segment {
  text: string;
  style: Style;
}
interface Word {
  segments: Segment[];
  width: number;
  breakAfter: boolean;
}
interface Line {
  words: Word[];
  width: number;
  /** The last line of a paragraph (or before a hard break): never stretched when justifying. */
  last: boolean;
}

const REPLACEMENTS: Record<string, string> = {
  '₹': 'Rs.',
  ' ': ' ',
  ' ': ' ',
  ' ': ' ',
  ' ': ' ',
  '‑': '-',
  '‐': '-',
  '−': '-',
  '′': "'",
  '″': '"',
  '​': '',
  '‌': '',
  '‍': '',
  '﻿': '',
};

function hexColor(value: string | undefined, fallback: RGB): RGB {
  const match = /^#?([0-9a-f]{6})$/i.exec((value || '').trim());
  if (!match) return fallback;
  const n = parseInt(match[1], 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/** Recognises PNG and JPEG by their first bytes; anything else (SVG, WebP) is not embedded. */
export function letterheadImageType(bytes: Uint8Array): 'png' | 'jpg' | null {
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  return null;
}

export async function renderLetterPdf(
  letter: RenderedOfferLetter,
  options: { letterhead?: PdfLetterhead | null; title?: string; author?: string } = {},
): Promise<Uint8Array> {
  const setup = letter.page || DEFAULT_LETTER_PAGE;
  const paper = LETTER_PAPER_SIZES[setup.paperSize] || LETTER_PAPER_SIZES.A4;
  const pdf = await PDFDocument.create();
  pdf.setTitle(options.title || letter.title || 'Letter');
  if (options.author) pdf.setAuthor(options.author);
  pdf.setCreator('SEL Live');
  pdf.setProducer('SEL Live');

  const fonts = {
    regular: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
    italic: await pdf.embedFont(StandardFonts.HelveticaOblique),
    boldItalic: await pdf.embedFont(StandardFonts.HelveticaBoldOblique),
  };
  const supported = new Set(fonts.regular.getCharacterSet());
  const clean = (text: string) =>
    Array.from((text || '').normalize('NFC'))
      .map(ch => {
        if (ch === '\n') return ch;
        if (REPLACEMENTS[ch] !== undefined) return REPLACEMENTS[ch];
        if (supported.has(ch.codePointAt(0) || 0)) return ch;
        return /\s/.test(ch) ? ' ' : '?';
      })
      .join('');

  const width = paper.widthMm * MM;
  const height = paper.heightMm * MM;
  const margin = {
    top: setup.marginTopMm * MM,
    right: setup.marginRightMm * MM,
    bottom: setup.marginBottomMm * MM,
    left: setup.marginLeftMm * MM,
  };
  const contentWidth = Math.max(72, width - margin.left - margin.right);
  const size = setup.fontSizePx * PX;
  const lineHeight = size * 1.62;
  const ink = rgb(0.06, 0.09, 0.16);
  const muted = rgb(0.28, 0.33, 0.41);
  // Page numbers sit in the bottom margin; keep a little of it clear of text.
  const bottomLimit = Math.max(margin.bottom, 14);

  const fontFor = (style: Style): PDFFont =>
    style.bold && style.italic ? fonts.boldItalic : style.bold ? fonts.bold : style.italic ? fonts.italic : fonts.regular;
  const segmentWidth = (segment: Segment, base: number) =>
    fontFor(segment.style).widthOfTextAtSize(segment.text, segment.style.sup ? base * 0.62 : base);

  const pages: PDFPage[] = [];
  let page: PDFPage = pdf.addPage([width, height]);
  pages.push(page);
  let y = height - margin.top;
  const atTop = () => y >= height - margin.top - 0.5;
  const newPage = () => {
    page = pdf.addPage([width, height]);
    pages.push(page);
    y = height - margin.top;
  };
  const ensure = (needed: number) => {
    if (y - needed < bottomLimit && !atTop()) newPage();
  };
  const gap = (space: number) => {
    if (!atTop()) y -= space;
  };

  /* ── words and lines ── */

  const toWords = (runs: LetterRun[], base: number): Word[] => {
    const words: Word[] = [];
    let segments: Segment[] = [];
    const push = (text: string, style: Style) => {
      if (!text) return;
      const last = segments[segments.length - 1];
      if (last && Boolean(last.style.bold) === Boolean(style.bold) && Boolean(last.style.italic) === Boolean(style.italic) && Boolean(last.style.sup) === Boolean(style.sup)) {
        last.text += text;
      } else {
        segments.push({ text, style });
      }
    };
    const finish = (breakAfter: boolean) => {
      if (segments.length) {
        words.push({ segments, width: segments.reduce((sum, segment) => sum + segmentWidth(segment, base), 0), breakAfter });
        segments = [];
      } else if (breakAfter) {
        if (words.length && !words[words.length - 1].breakAfter) words[words.length - 1].breakAfter = true;
        else words.push({ segments: [], width: 0, breakAfter: true });
      }
    };
    for (const run of runs) {
      const style: Style = { bold: run.bold, italic: run.italic, sup: run.sup };
      let buffer = '';
      for (const ch of clean(run.text)) {
        if (ch === '\n') {
          push(buffer, style);
          buffer = '';
          finish(true);
        } else if (ch === ' ' || ch === '\t') {
          push(buffer, style);
          buffer = '';
          finish(false);
        } else {
          buffer += ch;
        }
      }
      push(buffer, style);
    }
    finish(false);
    return words;
  };

  const toLines = (words: Word[], maxWidth: number, base: number): Line[] => {
    const space = fonts.regular.widthOfTextAtSize(' ', base);
    const lines: Line[] = [];
    let current: Word[] = [];
    let currentWidth = 0;
    for (const word of words) {
      if (current.length && currentWidth + space + word.width > maxWidth) {
        lines.push({ words: current, width: currentWidth, last: false });
        current = [];
        currentWidth = 0;
      }
      currentWidth += (current.length ? space : 0) + word.width;
      current.push(word);
      if (word.breakAfter) {
        lines.push({ words: current, width: currentWidth, last: true });
        current = [];
        currentWidth = 0;
      }
    }
    if (current.length) lines.push({ words: current, width: currentWidth, last: true });
    return lines;
  };

  const drawLine = (
    line: Line,
    x: number,
    maxWidth: number,
    align: 'left' | 'right' | 'center' | 'justify',
    base: number,
    leading: number,
    color: RGB = ink,
  ) => {
    const space = fonts.regular.widthOfTextAtSize(' ', base);
    let spacing = space;
    let cursor = x;
    if (align === 'justify' && !line.last && line.words.length > 1) spacing = space + (maxWidth - line.width) / (line.words.length - 1);
    else if (align === 'right') cursor = x + maxWidth - line.width;
    else if (align === 'center') cursor = x + (maxWidth - line.width) / 2;
    const baseline = y - leading / 2 - base * 0.33;
    line.words.forEach((word, index) => {
      if (index) cursor += spacing;
      for (const segment of word.segments) {
        const segmentSize = segment.style.sup ? base * 0.62 : base;
        page.drawText(segment.text, {
          x: cursor,
          y: baseline + (segment.style.sup ? base * 0.38 : 0),
          size: segmentSize,
          font: fontFor(segment.style),
          color,
        });
        cursor += fontFor(segment.style).widthOfTextAtSize(segment.text, segmentSize);
      }
    });
    return baseline;
  };

  /** A paragraph of runs; `keepTogether` moves it whole to the next page when it would split. */
  const paragraph = (
    runs: LetterRun[],
    opts: { align?: 'left' | 'right' | 'center' | 'justify'; indent?: number; before?: number; base?: number; keepTogether?: boolean; color?: RGB } = {},
  ) => {
    const base = opts.base ?? size;
    const leading = base * 1.62;
    const indent = opts.indent ?? 0;
    const lines = toLines(toWords(runs, base), contentWidth - indent, base);
    if (!lines.length) return [];
    gap(opts.before ?? 0);
    if (opts.keepTogether && lines.length * leading < (height - margin.top - bottomLimit) * 0.5) ensure(lines.length * leading);
    const baselines: number[] = [];
    for (const line of lines) {
      ensure(leading);
      baselines.push(drawLine(line, margin.left + indent, contentWidth - indent, opts.align || 'left', base, leading, opts.color));
      y -= leading;
    }
    return baselines;
  };

  const plain = (text: string, style: Style = {}): LetterRun[] => [{ text, ...style }];

  /* ── letterhead ── */

  const letterhead = options.letterhead;
  if (letterhead) {
    const accent = hexColor(letterhead.accentColor, ink);
    const small = size * 0.85;
    const nameSize = size * 1.75;
    let logo: PDFImage | null = null;
    if (letterhead.logo) {
      try {
        logo = letterhead.logo.type === 'png' ? await pdf.embedPng(letterhead.logo.bytes) : await pdf.embedJpg(letterhead.logo.bytes);
      } catch {
        logo = null;
      }
    }
    const logoHeight = 34;
    const logoWidth = logo ? Math.min(120, (logo.width / logo.height) * logoHeight) : 0;
    const top = y;

    if (letterhead.layout === 'center') {
      if (logo) {
        page.drawImage(logo, { x: margin.left + (contentWidth - logoWidth) / 2, y: y - logoHeight, width: logoWidth, height: logoHeight });
        y -= logoHeight + 4;
      }
      if (letterhead.headerNote) paragraph(plain(letterhead.headerNote.toUpperCase()), { align: 'center', base: small, color: muted });
      paragraph(plain(letterhead.name, { bold: true }), { align: 'center', base: nameSize, color: accent });
      if (letterhead.tagline) paragraph(plain(letterhead.tagline, { bold: true }), { align: 'center', base: small, color: muted });
      for (const line of letterhead.details) paragraph(plain(line), { align: 'center', base: small, color: muted });
    } else {
      // Left, or split: the logo, then the name block; split puts the details on the right.
      const textLeft = logo ? logoWidth + 10 : 0;
      if (logo) page.drawImage(logo, { x: margin.left, y: y - logoHeight, width: logoWidth, height: logoHeight });
      const identityTop = y;
      if (letterhead.headerNote) paragraph(plain(letterhead.headerNote.toUpperCase()), { indent: textLeft, base: small, color: muted });
      paragraph(plain(letterhead.name, { bold: true }), { indent: textLeft, base: nameSize, color: accent });
      if (letterhead.tagline) paragraph(plain(letterhead.tagline, { bold: true }), { indent: textLeft, base: small, color: muted });
      if (letterhead.layout === 'split') {
        const identityBottom = y;
        y = identityTop;
        for (const line of letterhead.details) paragraph(plain(line), { indent: contentWidth * 0.5, align: 'right', base: small, color: muted });
        y = Math.min(y, identityBottom);
      } else {
        for (const line of letterhead.details) paragraph(plain(line), { indent: textLeft, base: small, color: muted });
      }
      y = Math.min(y, top - logoHeight);
    }

    y -= 6;
    if (letterhead.divider !== 'none') {
      const thickness = letterhead.divider === 'bar' ? 2.5 : 0.8;
      page.drawLine({ start: { x: margin.left, y }, end: { x: margin.left + contentWidth, y }, thickness, color: accent });
      if (letterhead.divider === 'double') {
        page.drawLine({ start: { x: margin.left, y: y - 2.2 }, end: { x: margin.left + contentWidth, y: y - 2.2 }, thickness: 0.8, color: accent });
      }
    }
    y -= 10;
  }

  /* ── reference and date, on one line ── */

  {
    const left: LetterRun[] = [{ text: `${letter.referenceLabel} `, bold: true }, ...letter.reference.map(run => ({ ...run, bold: true }))];
    const right: LetterRun[] = [{ text: `${letter.dateLabel} `, bold: true }, ...letter.date.map(run => ({ ...run, bold: true }))];
    const leftLines = toLines(toWords(left, size), contentWidth, size);
    const rightLines = toLines(toWords(right, size), contentWidth, size);
    const fits = leftLines.length === 1 && rightLines.length === 1 && leftLines[0].width + rightLines[0].width + size * 2 <= contentWidth;
    gap(size * 0.6);
    ensure(lineHeight);
    if (fits) {
      drawLine(leftLines[0], margin.left, contentWidth, 'left', size, lineHeight);
      drawLine(rightLines[0], margin.left, contentWidth, 'right', size, lineHeight);
      y -= lineHeight;
    } else {
      paragraph(left);
      paragraph(right, { align: 'right' });
    }
  }

  /* ── To-block ── */

  if (letter.toLabel || letter.addressLines.length) {
    gap(size * 0.9);
    if (letter.toLabel) paragraph(plain(letter.toLabel, { bold: true }));
    const style: Style = letter.addressStyle === 'plain' ? {} : letter.addressStyle === 'bold' ? { bold: true } : { bold: true, italic: true };
    letter.addressLines.forEach((line, index) => paragraph(plain(line, style), { before: index === 0 ? size * 0.5 : 0 }));
  }

  /* ── title ── */

  if (letter.title) {
    const base = size * 1.08;
    gap(size * 0.9);
    const leading = base * 1.62;
    const lines = toLines(toWords(plain(letter.title, { bold: true }), base), contentWidth, base);
    for (const line of lines) {
      ensure(leading);
      const baseline = drawLine(line, margin.left, contentWidth, 'center', base, leading);
      const start = margin.left + (contentWidth - line.width) / 2;
      page.drawLine({ start: { x: start, y: baseline - 1.6 }, end: { x: start + line.width, y: baseline - 1.6 }, thickness: 0.7, color: ink });
      y -= leading;
    }
  }

  /* ── body ── */

  if (letter.salutation.length) paragraph(letter.salutation, { before: size * 0.9 });
  if (letter.opening.length) paragraph(letter.opening, { align: 'justify', before: size * 0.6 });

  if (letter.clauses.length) {
    const indent = size * 2.9;
    gap(size * 0.9);
    letter.clauses.forEach((runs, index) => {
      const lines = toLines(toWords(runs, size), contentWidth - indent, size);
      gap(index ? size * 0.42 : 0);
      // A short term moves whole to the next page rather than leaving one line behind.
      if (lines.length * lineHeight < (height - margin.top - bottomLimit) * 0.4) ensure(lines.length * lineHeight);
      lines.forEach((line, lineIndex) => {
        ensure(lineHeight);
        const baseline = drawLine(line, margin.left + indent, contentWidth - indent, 'justify', size, lineHeight);
        if (lineIndex === 0) {
          const number = `${index + 1}.`;
          const numberWidth = fonts.regular.widthOfTextAtSize(number, size);
          page.drawText(number, { x: margin.left + indent - size * 0.6 - numberWidth, y: baseline, size, font: fonts.regular, color: ink });
        }
        y -= lineHeight;
      });
    });
  }

  letter.closing.forEach((runs, index) => paragraph(runs, { align: 'justify', before: index === 0 ? size * 1.4 : size * 0.6 }));

  /* ── signatory, kept together ── */

  {
    const blockLines = (letter.signOff.length ? 1 : 0) + 3 + (letter.signatoryName ? 1 : 0) + (letter.signatoryTitle ? 1 : 0);
    gap(size * 0.8);
    ensure(blockLines * lineHeight);
    if (letter.signOff.length) paragraph(letter.signOff);
    y -= lineHeight * 2.2;
    if (letter.signatoryName) paragraph(plain(letter.signatoryName, { bold: true }));
    if (letter.signatoryTitle) paragraph(plain(letter.signatoryTitle));
  }

  if (letter.acceptance.length) {
    gap(size * 1.2);
    ensure(letter.acceptance.length * lineHeight * 1.6);
    letter.acceptance.forEach((line, index) => paragraph(plain(line), { align: 'right', before: index ? size * 0.8 : 0 }));
  }

  /* ── page numbers ── */

  if (pages.length > 1) {
    const base = size * 0.78;
    pages.forEach((sheet, index) => {
      const label = `Page ${index + 1} of ${pages.length}`;
      const labelWidth = fonts.regular.widthOfTextAtSize(label, base);
      sheet.drawText(label, {
        x: width - margin.right - labelWidth,
        y: Math.max(8, Math.min(margin.bottom * 0.45, margin.bottom - base - 2)),
        size: base,
        font: fonts.regular,
        color: muted,
      });
    });
  }

  return pdf.save();
}

/** A file name for the letter: "Offer Letter - Name - SEL-2026-27-HR-425.pdf". */
export function letterPdfFileName(title: string, candidateName: string, reference: string): string {
  const safe = (value: string) =>
    (value || '')
      .normalize('NFKD')
      .replace(/[^\w\s.-]+/g, '-')
      .replace(/\s+/g, ' ')
      .replace(/-+/g, '-')
      .trim()
      .replace(/^-|-$/g, '');
  return `${[safe(title) || 'Letter', safe(candidateName), safe(reference)].filter(Boolean).join(' - ').slice(0, 150)}.pdf`;
}
