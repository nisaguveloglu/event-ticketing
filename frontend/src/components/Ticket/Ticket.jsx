import { useEffect, useRef, useState } from "react";
import { getTicketQrUrl } from "../../services/ticketApi";

const formatPrice = (kurus) =>
  new Intl.NumberFormat("tr-TR", {
    style: "currency",
    currency: "TRY",
  }).format(kurus / 100);

export default function Ticket({
  ticket,
  orderTotal = null,
  ticketNumber = null,
  ticketCount = 1,
  showBackButton = true,
  onClose,
}) {
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef(null);

  useEffect(() => () => window.clearTimeout(copyTimer.current), []);

  const eventDate = new Intl.DateTimeFormat("en", {
    dateStyle: "long",
    timeStyle: "short",
  }).format(new Date(ticket.event_starts_at));

  const priceDisplay =
    orderTotal ||
    (Number.isInteger(ticket.unit_price_kurus) ? formatPrice(ticket.unit_price_kurus) : "Confirmed");

  async function copyCode() {
    try {
      await navigator.clipboard?.writeText(ticket.ticket_code);
      setCopied(true);
      window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  const titleId = `ticket-title-${ticket.id ?? ticket.ticket_code}`;

  return (
    <section className="ticket" aria-labelledby={titleId}>
      <div className="ticket__main">
        <div>
          <div className="ticket__top">
            <p className="eyebrow">
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M3 8.5 6.5 12 13 4.5"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              Purchase complete
            </p>
            {ticketNumber !== null && (
              <span className="ticket__index">
                Ticket {ticketNumber} of {ticketCount}
              </span>
            )}
          </div>
          <h2 id={titleId}>{ticket.event_name}</h2>
        </div>

        <dl>
          <div>
            <dt>Date</dt>
            <dd>{eventDate}</dd>
          </div>
          <div>
            <dt>Hall</dt>
            <dd>{ticket.hall_name}</dd>
          </div>
          <div>
            <dt>Seat</dt>
            <dd className="mono">{ticket.seat_row}{ticket.seat_number}</dd>
          </div>
          <div>
            <dt>Order total</dt>
            <dd className="mono">{priceDisplay}</dd>
          </div>
        </dl>

        <div className="ticket__code-box">
          <div className="ticket__code-group">
            <span className="ticket__code-label">Ticket code</span>
            <span className="ticket__code-value">{ticket.ticket_code}</span>
          </div>
          <button
            type="button"
            className={`copy-btn${copied ? " copy-btn--copied" : ""}`}
            onClick={copyCode}
          >
            {copied ? (
              <>
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path
                    d="M3 8.5 6.5 12 13 4.5"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                Copied
              </>
            ) : (
              <>
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <rect x="5" y="5" width="8" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
                  <path
                    d="M3 10.5V4a1 1 0 0 1 1-1h6.5"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                </svg>
                Copy
              </>
            )}
          </button>
        </div>

        {showBackButton && onClose && (
          <div>
            <button className="button button--secondary" type="button" onClick={onClose}>
              Back to seat map
            </button>
          </div>
        )}
      </div>

      <div className="ticket__divider" aria-hidden="true">
        <span className="ticket__notch ticket__notch--top" />
        <span className="ticket__notch ticket__notch--bottom" />
      </div>

      <div className="ticket__qr">
        <div className="ticket__qr-frame">
          <img
            src={getTicketQrUrl(ticket.ticket_code)}
            alt={`QR code for ticket ${ticket.ticket_code}`}
          />
        </div>
        <span>Present this code at the entrance</span>
      </div>
    </section>
  );
}
