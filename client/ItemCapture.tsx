import { useEffect, useRef, useState } from "react";
import { Camera, ImagePlus } from "lucide-react";
import type { CodeMode } from "./CodeReader";

function cameraError(error: unknown) {
  const name = (error as Error)?.name;
  if (name === "NotAllowedError" || name === "SecurityError")
    return "Camera access is blocked. Allow camera access for this site in your browser settings, or choose an image.";
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return "No available camera. Choose a photo or enter the code.";
  if (name === "NotReadableError" || name === "AbortError")
    return "Camera is busy. Close other camera apps and try again.";
  return "Could not start the camera. Try again or choose an image.";
}

// Keep capture local. Reading the centre separately helps when a code fills
// only a small part of the frame or other labels are visible nearby.
function frame(
  canvas: HTMLCanvasElement,
  source: CanvasImageSource,
  w: number,
  h: number,
  crop: boolean,
) {
  const side = Math.min(w, h) * 0.76;
  const width = crop ? side : w,
    height = crop ? side : h;
  const scale = Math.min(1, 1280 / Math.max(width, height));
  const cw = Math.round(width * scale),
    ch = Math.round(height * scale);
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
  }
  canvas
    .getContext("2d", { willReadFrequently: true })!
    .drawImage(
      source,
      (w - width) / 2,
      (h - height) / 2,
      width,
      height,
      0,
      0,
      cw,
      ch,
    );
  return canvas;
}

export function ItemCapture({
  onRead,
  mode = "Auto",
  startLabel = "Start camera",
  disabled = false,
}: {
  onRead: (value: string) => void;
  mode?: CodeMode;
  startLabel?: string;
  disabled?: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null),
    stream = useRef<MediaStream | null>(null),
    epoch = useRef(0),
    timer = useRef<number | undefined>(undefined),
    read = useRef(onRead);
  read.current = onRead;
  const [active, setActive] = useState(false),
    [ready, setReady] = useState(false),
    [error, setError] = useState(""),
    [devices, setDevices] = useState<MediaDeviceInfo[]>([]),
    [selected, setSelected] = useState(""),
    [loading, setLoading] = useState(false);
  type Controls = {
    torch?: boolean;
    zoom?: { min: number; max: number; step?: number };
  };
  const [controls, setControls] = useState<Controls>({}),
    [light, setLight] = useState(false),
    [zoom, setZoom] = useState(1);
  async function adjust(amount: number, torch: boolean) {
    const track = stream.current?.getVideoTracks()[0],
      id = epoch.current;
    if (!track) return;
    try {
      await track.applyConstraints({
        advanced: [
          {
            ...(controls.torch ? { torch } : {}),
            ...(controls.zoom ? { zoom: amount } : {}),
          } as MediaTrackConstraintSet,
        ],
      });
      if (id === epoch.current) {
        setLight(torch);
        setZoom(amount);
        setError("");
      }
    } catch {
      if (id === epoch.current)
        setError("This camera could not apply that setting. Try another lens.");
    }
  }
  function release() {
    epoch.current++;
    clearTimeout(timer.current);
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
  }
  function stop() {
    release();
    setControls({});
    setLight(false);
    setZoom(1);
    setActive(false);
    setReady(false);
    setLoading(false);
  }
  useEffect(() => {
    const hide = () => {
      if (document.hidden) stop();
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      release();
    };
  }, []);
  async function start(deviceId = "") {
    stop();
    setError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setError(
        "Camera unavailable. Open this page in Safari or Chrome over HTTPS, or choose an image.",
      );
      return;
    }
    setActive(true);
    const id = epoch.current;
    try {
      const camera = await navigator.mediaDevices.getUserMedia({
        video: {
          ...(deviceId
            ? { deviceId: { exact: deviceId } }
            : { facingMode: { ideal: "environment" } }),
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      if (id !== epoch.current) {
        camera.getTracks().forEach((t) => t.stop());
        return;
      }
      stream.current = camera;
      const el = video.current!;
      el.muted = true;
      el.playsInline = true;
      el.srcObject = camera;
      const track = camera.getVideoTracks()[0];
      track.onended = () => {
        if (epoch.current === id) {
          stop();
          setError("Camera disconnected. Start it again or choose an image.");
        }
      };
      setSelected(track.getSettings?.().deviceId || deviceId);
      navigator.mediaDevices
        .enumerateDevices?.()
        .then((devs) => {
          if (id === epoch.current)
            setDevices(devs.filter((d) => d.kind === "videoinput"));
        })
        .catch(() => {});
      const caps = track.getCapabilities?.() as MediaTrackCapabilities & {
        focusMode?: string[];
      };
      if (caps) {
        setControls(caps as Controls);
        setZoom((track.getSettings?.() as { zoom?: number })?.zoom || 1);
      }
      if (caps?.focusMode?.includes("continuous"))
        void track
          .applyConstraints({
            advanced: [{ focusMode: "continuous" }],
          } as unknown as MediaTrackConstraints)
          .catch(() => {});
      const [, { productReader }] = await Promise.all([
        el.play(),
        import("./CodeReader"),
      ]);
      if (id !== epoch.current) return;
      setReady(true);
      const reader = productReader(mode),
        canvas = document.createElement("canvas");
      let n = 0;
      const scan = () => {
        if (id !== epoch.current) return;
        if (el.readyState >= 2 && el.videoWidth && el.videoHeight) {
          let text = "";
          try {
            text = reader
              .decodeFromCanvas(
                frame(canvas, el, el.videoWidth, el.videoHeight, n++ % 3 === 2),
              )
              .getText()
              .trim();
          } catch {
            /* Wait for a clearer frame. */
          }
          if (text) {
            stop();
            read.current(text);
            return;
          }
        }
        timer.current = window.setTimeout(scan, 140);
      };
      scan();
    } catch (e) {
      if (id === epoch.current) {
        stop();
        setError(cameraError(e));
      }
    }
  }
  async function image(file: File) {
    stop();
    setLoading(true);
    setError("");
    const id = epoch.current,
      url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const { productReader } = await import("./CodeReader");
      const reader = productReader(mode),
        canvas = document.createElement("canvas");
      let text = "";
      for (const crop of [false, true]) {
        try {
          text = reader
            .decodeFromCanvas(
              frame(canvas, img, img.naturalWidth, img.naturalHeight, crop),
            )
            .getText()
            .trim();
          if (text) break;
        } catch {}
      }
      if (id !== epoch.current) return;
      if (text) read.current(text);
      else
        setError(
          "No matching code found. Try a closer, sharper photo or change the code type.",
        );
    } catch {
      if (id === epoch.current)
        setError("Could not read this image. Try a PNG or JPEG.");
    } finally {
      URL.revokeObjectURL(url);
      if (id === epoch.current) setLoading(false);
    }
  }
  return (
    <div className="item-capture">
      <video ref={video} hidden={!active} autoPlay playsInline muted />
      {active && (
        <p className="muted" role="status">
          {ready
            ? "Centre one code in the frame and hold steady."
            : "Waiting for camera access…"}
        </p>
      )}
      {ready && controls.zoom && controls.zoom.max > controls.zoom.min && (
        <label>
          Zoom · {zoom.toFixed(1)}×
          <input
            type="range"
            min={controls.zoom.min}
            max={controls.zoom.max}
            step={controls.zoom.step || 0.1}
            value={zoom}
            onChange={(e) => void adjust(e.target.valueAsNumber, light)}
          />
        </label>
      )}
      {ready && controls.torch && (
        <button
          type="button"
          className="btn"
          aria-pressed={light}
          onClick={() => void adjust(zoom, !light)}
        >
          {light ? "Turn off torch" : "Turn on torch"}
        </button>
      )}
      {active && devices.length > 1 && (
        <label>
          Camera
          <select value={selected} onChange={(e) => void start(e.target.value)}>
            {devices.map((d, i) => (
              <option key={d.deviceId || i} value={d.deviceId}>
                {d.label || "Camera " + (i + 1)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="actions wrap">
        <button
          type="button"
          className="btn primary"
          disabled={disabled || loading}
          onClick={() => (active ? stop() : void start())}
        >
          <Camera size={16} />
          {active ? "Stop camera" : startLabel}
        </button>
        <label className="btn image-choice">
          <ImagePlus size={16} />
          {loading ? "Reading…" : "Choose image"}
          <input
            type="file"
            aria-label="Read product code from image"
            accept="image/*"
            disabled={disabled || loading}
            onClick={() => {
              stop();
              setError("");
            }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void image(file);
            }}
          />
        </label>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
