import { useEffect, useRef, useState } from "react";
import { API_BASE_URL } from "../config";

const outcomes = {
  ACCEPTED: "Ticket accepted.",
  TICKET_ALREADY_USED: "This ticket has already been used.",
  WRONG_EVENT: "This ticket is for a different event.",
  TICKET_NOT_FOUND: "No ticket matches this code.",
};

export default function StaffCheckIn() {
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  const [ticketCode, setTicketCode] = useState("");
  const [scanning, setScanning] = useState(false);
  const [cameraMessage, setCameraMessage] = useState("");
  const video = useRef(null);
  const processing = useRef(false);

  useEffect(() => {
    if (!scanning) return undefined;
    let active = true;
    let stream;
    let timer;
    const preview = video.current;
    const stopTracks = () => stream?.getTracks().forEach((track) => track.stop());

    async function scan() {
      try {
        const { default: decodeQr } = await import("jsqr");
        if (!active) return;
        const canvas = document.createElement("canvas");
        const frame = canvas.getContext("2d", { willReadFrequently: true });
        if (!frame) throw new Error("Camera canvas unavailable");
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        if (!active) {
          stopTracks();
          return;
        }
        preview.srcObject = stream;
        await preview.play();
        function detect() {
          if (!active) return;
          try {
            const { videoWidth, videoHeight } = preview;
            let code;
            if (videoWidth && videoHeight && preview.readyState >= 2) {
              const scale = Math.min(1, 640 / Math.max(videoWidth, videoHeight));
              const width = Math.max(1, Math.round(videoWidth * scale));
              const height = Math.max(1, Math.round(videoHeight * scale));
              if (canvas.width !== width) canvas.width = width;
              if (canvas.height !== height) canvas.height = height;
              frame.drawImage(preview, 0, 0, width, height);
              const pixels = frame.getImageData(0, 0, width, height);
              code = decodeQr(pixels.data, width, height, { inversionAttempts: "dontInvert" })?.data.trim();
            }
            if (code) {
              setTicketCode(code);
              setCameraMessage("Code scanned. Review it and select Check ticket.");
              setScanning(false);
              return;
            }
            timer = window.setTimeout(detect, 200);
          } catch {
            if (active) {
              setCameraMessage("QR scanning failed. Enter the ticket code manually.");
              setScanning(false);
            }
          }
        }
        detect();
      } catch {
        if (active) {
          setCameraMessage("Camera unavailable. Check browser permissions or enter the code manually.");
          setScanning(false);
        }
      }
    }

    void scan();
    return () => {
      active = false;
      window.clearTimeout(timer);
      stopTracks();
      preview.srcObject = null;
    };
  }, [scanning]);

  function startCamera() {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setCameraMessage("Camera access requires HTTPS or localhost. You can enter the code manually.");
      return;
    }
    setCameraMessage("");
    setScanning(true);
  }

  async function submit(event) {
    event.preventDefault();
    if (processing.current) return;
    const form = new FormData(event.currentTarget);
    const token = form.get("staffToken").trim();
    const ticketCode = form.get("ticketCode").trim();
    if (!token || !ticketCode) {
      setResult("Enter the staff credential and ticket code.");
      return;
    }

    processing.current = true;
    setBusy(true);
    setResult("");
    try {
      const response = await fetch(`${API_BASE_URL}/check-ins`, {
        method: "POST",
        credentials: "omit",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ event_id: Number(form.get("eventId")), ticket_code: ticketCode }),
      });
      const data = await response.json().catch(() => null);
      const code = response.ok ? data?.result : data?.error?.code;
      setResult(Object.hasOwn(outcomes, code) ? outcomes[code] :
        response.status === 401 ? "The staff credential was rejected." :
          response.status === 503 ? "Staff check-in is unavailable." :
            "Check-in could not be confirmed. Review the ticket before retrying.");
    } catch {
      setResult("Connection interrupted. Check-in could not be confirmed.");
    } finally {
      processing.current = false;
      setBusy(false);
    }
  }

  return (
    <main className="app-shell">
      <h1>Staff check-in</h1>
      <form className="check-in-form" onSubmit={submit} autoComplete="off">
        <label>Event ID<input name="eventId" type="number" min="1" step="1" required /></label>
        <label>Staff credential<input name="staffToken" type="password" autoComplete="off" required /></label>
        <label>Ticket code<input name="ticketCode" type="text" value={ticketCode}
          onChange={(event) => setTicketCode(event.target.value)} required /></label>
        {scanning ? (
          <>
            <video ref={video} aria-label="QR camera preview" muted playsInline width="320" />
            <button type="button" onClick={() => setScanning(false)}>Stop camera</button>
          </>
        ) : <button type="button" disabled={busy} onClick={startCamera}>Scan QR code</button>}
        {cameraMessage && <p role="status">{cameraMessage}</p>}
        <button className="button" type="submit" disabled={busy || scanning}>
          {busy ? "Checking ticket…" : "Check ticket"}
        </button>
      </form>
      {result && <p role="status">{result}</p>}
    </main>
  );
}
