import { BrowserMultiFormatReader } from "@zxing/browser";
import { BarcodeFormat, Result } from "@zxing/library";
import jsQR from "jsqr";

// Dense entry codes sometimes defeat one detector even on a clear frame.
// Decode the same frame locally before asking the camera for another one.
export class TicketReader extends BrowserMultiFormatReader {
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
