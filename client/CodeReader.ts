import { BrowserMultiFormatReader } from "@zxing/browser";
import { BarcodeFormat, Result } from "@zxing/library";
import jsQR from "jsqr";

// QR codes sometimes defeat one detector even on a clear frame.
// Decode the same frame locally before asking the camera for another one.
export class CodeReader extends BrowserMultiFormatReader {
  override decodeFromCanvas(canvas: HTMLCanvasElement) {
    try {
      return super.decodeFromCanvas(canvas);
    } catch (error) {
      const { width, height } = canvas;
      const ctx = canvas.getContext("2d");
      if (!ctx || !width || !height) throw error;
      const code = jsQR(
        ctx.getImageData(0, 0, width, height).data,
        width,
        height,
        { inversionAttempts: "dontInvert" },
      );
      if (!code) throw error;
      return new Result(
        code.data,
        Uint8Array.from(code.binaryData),
        code.binaryData.length * 8,
        [],
        BarcodeFormat.QR_CODE,
      );
    }
  }
}

export type CodeMode = "Auto" | "Barcode" | "QR";
export function productReader(mode: CodeMode) {
  const reader =
    mode === "Barcode"
      ? new BrowserMultiFormatReader(new Map())
      : new CodeReader(new Map());
  if (mode === "QR") reader.possibleFormats = [BarcodeFormat.QR_CODE];
  if (mode === "Barcode")
    reader.possibleFormats = [
      BarcodeFormat.EAN_13,
      BarcodeFormat.EAN_8,
      BarcodeFormat.UPC_A,
      BarcodeFormat.UPC_E,
      BarcodeFormat.CODE_128,
      BarcodeFormat.CODE_39,
      BarcodeFormat.CODE_93,
      BarcodeFormat.ITF,
      BarcodeFormat.CODABAR,
    ];
  return reader;
}
