// The Indic shaper in @pdf-lib/fontkit uses the generator runtime.
import "regenerator-runtime/runtime.js";
import fontkit, { type GlyphRun } from "@pdf-lib/fontkit";
import { unzlibSync } from "fflate";
import {
  PDFHexString,
  PDFOperator,
  PDFOperatorNames,
  PDFName,
  type PDFDocument,
  type PDFFont,
  type PDFPage,
  type Color,
  pushGraphicsState,
  popGraphicsState,
  beginText,
  endText,
  setFontAndSize,
  setTextMatrix,
  showText,
  setFillingColor,
  rgb,
} from "pdf-lib";
import * as tamil from "./noto-tamil";
import * as devanagari from "./noto-devanagari";

const indic = /[\u0900-\u097f\u0b80-\u0bff]/u;
const runs =
  /([\u0900-\u097f][\u0900-\u097f\u200c\u200d]*|[\u0b80-\u0bff][\u0b80-\u0bff\u200c\u200d]*)/u;
type Draw = {
  font: PDFFont;
  x: number;
  y: number;
  size: number;
  color?: Color;
};

async function loadFace(
  pdf: PDFDocument,
  compressed: string,
  segments: Intl.Segmenter,
) {
  const bytes = unzlibSync(Buffer.from(compressed, "base64"));
  const font = fontkit.create(bytes);
  const embedded = await pdf.embedFont(bytes, { subset: true });
  const pages = new WeakMap<PDFPage, PDFName>();
  // Keep shaped runs within this one document.
  const cache = new Map<string, GlyphRun>();
  function shape(text: string) {
    let run = cache.get(text);
    if (!run) {
      run = font.layout(text);
      if (cache.size < 256 && text.length <= 160) cache.set(text, run);
    }
    return run;
  }
  function draw(page: PDFPage, text: string, { x, y, size, color }: Draw) {
    const { positions } = shape(text);
    const encoded = embedded.encodeText(text).asString();
    const scale = size / font.unitsPerEm;
    let key = pages.get(page);
    if (!key) {
      key = page.node.newFontDictionary(embedded.name, embedded.ref);
      pages.set(page, key);
    }
    // Preserve the original character order for copying, including when a
    // vowel moves before a consonant. Mark each grapheme separately so
    // readers do not repeat the unchanged suffix of a reordered word.
    let groups = Array.from(segments.segment(text), ({ segment }) => ({
      value: segment,
      count: shape(segment).glyphs.length,
    }));
    // Contextual ligatures can cross boundaries. Always position glyphs
    // from the full run and mark the whole run if its count differs.
    if (groups.reduce((sum, g) => sum + g.count, 0) !== positions.length)
      groups = [{ value: text, count: positions.length }];
    page.pushOperators(
      pushGraphicsState(),
      beginText(),
      setFillingColor(color ?? rgb(0, 0, 0)),
      setFontAndSize(key, size),
    );
    let i = 0;
    for (const group of groups) {
      page.pushOperators(
        PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [
          PDFName.of("Span"),
          "<< /ActualText " +
            PDFHexString.fromText(group.value).toString() +
            " >>",
        ]),
      );
      const end = i + group.count;
      for (; i < end; i++) {
        const p = positions[i];
        page.pushOperators(
          setTextMatrix(
            1,
            0,
            0,
            1,
            x + p.xOffset * scale,
            y + p.yOffset * scale,
          ),
          showText(PDFHexString.of(encoded.slice(i * 4, i * 4 + 4))),
        );
        x += p.xAdvance * scale;
        y += p.yAdvance * scale;
      }
      page.pushOperators(PDFOperator.of(PDFOperatorNames.EndMarkedContent));
    }
    page.pushOperators(endText(), popGraphicsState());
  }
  return {
    draw,
    chars: new Set(font.characterSet),
    measure: (s: string, size: number) =>
      (shape(s).advanceWidth * size) / font.unitsPerEm,
  };
}

export async function receiptText(
  pdf: PDFDocument,
  regular: PDFFont,
  bold: PDFFont,
  sample: string,
) {
  const supported = new Set(regular.getCharacterSet());
  const segments = indic.test(sample)
    ? new Intl.Segmenter("en", { granularity: "grapheme" })
    : null;
  async function load(source: typeof tamil | typeof devanagari) {
    if (!segments) return;
    const normal = await loadFace(pdf, source.regular, segments);
    const heavy = await loadFace(pdf, source.bold, segments);
    for (const code of normal.chars)
      if (heavy.chars.has(code) && indic.test(String.fromCodePoint(code)))
        supported.add(code);
    return { normal, heavy };
  }
  const ta = /[\u0b80-\u0bff]/u.test(sample) ? await load(tamil) : undefined;
  const hi = /[\u0900-\u097f]/u.test(sample)
    ? await load(devanagari)
    : undefined;
  function clean(value: string) {
    const text = Array.from(String(value).replace(/\s+/g, " "));
    return text
      .map((c, i) =>
        supported.has(c.codePointAt(0)!) ||
        (segments &&
          (c === "\u200d" || c === "\u200c") &&
          indic.test(text[i - 1] ?? ""))
          ? c
          : "?",
      )
      .join("");
  }
  function layout(
    font: PDFFont,
    value: string,
    size: number,
    target?: { page: PDFPage; options: Draw },
  ) {
    let width = 0;
    for (const part of segments && indic.test(value)
      ? value.split(runs)
      : [value]) {
      if (!part) continue;
      const script = /^[\u0b80-\u0bff]/u.test(part)
        ? ta
        : /^[\u0900-\u097f]/u.test(part)
          ? hi
          : undefined;
      const face = font === bold ? script?.heavy : script?.normal;
      if (target) {
        const opts = { ...target.options, x: target.options.x + width };
        if (face) face.draw(target.page, part, opts);
        else target.page.drawText(part, opts);
      }
      width += face
        ? face.measure(part, size)
        : font.widthOfTextAtSize(part, size);
    }
    return width;
  }
  function draw(page: PDFPage, text: string, options: Draw) {
    if (!segments || !indic.test(text)) return page.drawText(text, options);
    layout(options.font, text, options.size, { page, options });
  }
  function fit(
    text: string,
    font: PDFFont,
    size: number,
    width: number,
    limit: number,
  ) {
    if (!segments || !indic.test(text)) {
      let end = Math.min(text.length, limit);
      while (
        end > 1 &&
        font.widthOfTextAtSize(text.slice(0, end), size) > width
      )
        end--;
      return end;
    }
    // Never split an orthographic syllable between printed lines.
    const ends: number[] = [];
    for (const { index, segment } of segments.segment(text)) {
      if (ends.length && index + segment.length > limit) break;
      ends.push(index + segment.length);
    }
    let lo = 0,
      hi = ends.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (layout(font, text.slice(0, ends[mid]), size) <= width) lo = mid;
      else hi = mid;
    }
    return ends[lo];
  }
  return { clean, draw, fit, measure: layout };
}
