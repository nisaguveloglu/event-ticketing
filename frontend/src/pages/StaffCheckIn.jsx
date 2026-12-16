import { useEffect, useRef, useState } from "react";
import ThemeToggle from "../components/ThemeToggle/ThemeToggle";
import { API_BASE_URL } from "../config";
import { getEvents } from "../services/seatApi";

const outcomes = {
  ACCEPTED: "Ticket accepted.",
  TICKET_ALREADY_USED: "This ticket has already been used.",
  WRONG_EVENT: "This ticket is for a different event.",
  TICKET_NOT_FOUND: "No ticket matches this code.",
};

export default function StaffCheckIn() {
  const [events, setEvents] = useState(null);
  const [result, setResult] = useState("");
  const [resultTone, setResultTone] = useState("");
  const [busy, setBusy] = useState(false);
  const [ticketCode, setTicketCode] = useState("");
  const [scanning, setScanning] = useState(false);
  const [cameraMessage, setCameraMessage] = useState("");
  const video = useRef(null);
  const processing = useRef(false);

  useEffect(() => {
    let active = true;
    getEvents().then((items) => { if (active) setEvents(items); })
      .catch(() => { if (active) setEvents([]); });
    return () => { active = false; };
  }, []);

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
    const submittedCode = form.get("ticketCode").trim();
    if (!token || !submittedCode) {
      setResult("Enter the staff credential and ticket code.");
      setResultTone("warning");
      return;
    }

    processing.current = true;
    setBusy(true);
    setResult("");
    setResultTone("");
    try {
      const response = await fetch(`${API_BASE_URL}/check-ins`, {
        method: "POST",
        credentials: "omit",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ event_id: Number(form.get("eventId")), ticket_code: submittedCode }),
      });
      const data = await response.json().catch(() => null);
      const code = response.ok ? data?.result : data?.error?.code;
      setResult(Object.hasOwn(outcomes, code) ? outcomes[code] :
        response.status === 401 ? "The staff credential was rejected." :
          response.status === 503 ? "Staff check-in is unavailable." :
            "Check-in could not be confirmed. Review the ticket before retrying.");
      setResultTone(
        code === "ACCEPTED"
          ? "accepted"
          : code === "WRONG_EVENT"
            ? "warning"
            : "rejected",
      );
    } catch {
      setResult("Connection interrupted. Check-in could not be confirmed.");
      setResultTone("rejected");
    } finally {
      processing.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <header className="topbar">
        <div className="topbar__inner">
          <div className="topbar__left">
            <a className="app-title" href="/">Event Ticketing</a>
          </div>
          <div className="topbar__right">
            <a className="nav-link" href="/">Back to seat map</a>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="checkin-shell">
        <div className="checkin-header">
          <h1>Staff check-in</h1>
          <p>Verify single-use admission by scanning a ticket QR code or entering the code manually.</p>
        </div>

        <form className="check-in-form" onSubmit={submit} autoComplete="off">
          <div className="check-in-panel">
            <div className="check-in-panel__heading">
              <h2>Manual verification</h2>
              <p>Select the active event, enter your staff credential, and validate the ticket code.</p>
            </div>
            {events?.length === 0 ? (
              <>
                <label>Event ID<input name="eventId" type="number" min="1" step="1" required
                  aria-describedby="event-help" /></label>
                <p id="event-help" className="checkin-hint">The event list is unavailable. Ask the event operator for the event ID.</p>
              </>
            ) : (
              <label>Event
                <span className="select-wrap select-wrap--full">
                  <select name="eventId" defaultValue="" required disabled={!events}>
                    <option value="" disabled>{events ? "Select the ticket’s event" : "Loading events…"}</option>
                    {events?.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                  </select>
                  <svg className="select-wrap__chevron" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="M4.25 6.25 8 10l3.75-3.75" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </span>
              </label>
            )}
            <label>Staff credential<input name="staffToken" type="password" placeholder="Enter operator credential" autoComplete="off" required
              aria-describedby="staff-credential-help" /></label>
            <p id="staff-credential-help" className="checkin-hint">
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.4" />
                <path d="M8 7v4M8 5.2v.3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
              <span>Enter the credential provided by the event operator. For local rehearsal, use the test credential shown in PowerShell.</span>
            </p>
            <label>Ticket code<input name="ticketCode" type="text" placeholder="Enter or scan ticket code" value={ticketCode}
              onChange={(event) => setTicketCode(event.target.value)} required /></label>
            <button className="button" type="submit" disabled={busy || scanning || !events}>
              {busy ? "Checking ticket…" : "Check ticket"}
            </button>
            {result && (
              <p className={`checkin-status${resultTone ? ` checkin-status--${resultTone}` : ""}`} role="status">
                {result}
              </p>
            )}
          </div>

          <section className="check-in-panel" aria-labelledby="qr-scanner">
            <div className="check-in-panel__heading">
              <h2 id="qr-scanner">QR scanner</h2>
              <p>Show the ticket’s QR code to the camera, or enter the printed code in the form.</p>
            </div>

            <div className="scanner-viewfinder">
              <div className="scanner-viewfinder__corners" aria-hidden="true">
                <span className="scanner-viewfinder__corner scanner-viewfinder__corner--tl" />
                <span className="scanner-viewfinder__corner scanner-viewfinder__corner--tr" />
                <span className="scanner-viewfinder__corner scanner-viewfinder__corner--bl" />
                <span className="scanner-viewfinder__corner scanner-viewfinder__corner--br" />
              </div>

              {scanning ? (
                <video ref={video} aria-label="QR camera preview" muted playsInline />
              ) : (
                <div className="scanner-viewfinder__placeholder" aria-hidden="true">
                  <span className="scanner-viewfinder__icon">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
                      <rect x="3" y="3" width="7" height="7" rx="1.5" stroke="currentColor" strokeWidth="1.7" />
                      <rect x="14" y="3" width="7" height="7" rx="1.5" stroke="currentColor" strokeWidth="1.7" />
                      <rect x="3" y="14" width="7" height="7" rx="1.5" stroke="currentColor" strokeWidth="1.7" />
                      <path d="M14 14h3v3h-3zM19 14h2v2M14 19h2v2M19 19h2v2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </span>
                  <span className="scanner-viewfinder__title">Camera viewfinder ready</span>
                  <span className="scanner-viewfinder__sub">Scanned codes populate the form for review</span>
                </div>
              )}
            </div>

            {scanning ? (
              <button className="button button--quiet" type="button" onClick={() => setScanning(false)}>
                Stop camera
              </button>
            ) : (
              <button className="button button--quiet" type="button" disabled={busy} onClick={startCamera}>
                Scan QR code
              </button>
            )}
            {cameraMessage && <p className="checkin-status" role="status">{cameraMessage}</p>}
          </section>
        </form>
      </main>
    </>
  );
}
