import { useEffect, useRef, useState } from "react";
import SeatMap from "../../components/SeatMap/SeatMap";
import StatusLegend from "../../components/StatusLegend/StatusLegend";
import ThemeToggle from "../../components/ThemeToggle/ThemeToggle";
import OrderDelivery from "../../components/Ticket/OrderDelivery";
import Ticket from "../../components/Ticket/Ticket";
import {
  ensureGuestSession, getEvents, getReservation, getSeats,
  purchaseReservation, saveReservation,
} from "../../services/seatApi";
import { getTicket } from "../../services/ticketApi";
import { connectSeatSocket } from "../../websocket/seatSocket";

const formatPrice = (kurus) => new Intl.NumberFormat("tr-TR", {
  style: "currency", currency: "TRY",
}).format(kurus / 100);
const MAX_RESERVATION_SEATS = 6;

function reservationError(error, seats) {
  const prefix = "Orphan seat violation:";
  if (!error.message.startsWith(prefix)) return error.message;
  const ids = [...error.message.slice(prefix.length).matchAll(/\[([\d,\s]+)\]/g)]
    .flatMap(([, list]) => list.split(",").map(Number));
  const names = seats.filter((seat) => ids.includes(seat.id))
    .map((seat) => `${seat.row}${seat.number}`);
  const description = names.length
    ? `This selection would leave these seats isolated: ${names.join(", ")}.`
    : "This selection would leave an empty seat on its own.";
  return `${description} Include the isolated seat or choose another group.`;
}

function AppTitle() {
  return (
    <a className="app-title" href="/">
      Event Ticketing
    </a>
  );
}

export default function EventPage() {
  const [events, setEvents] = useState([]);
  const [eventId, setEventId] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    getEvents().then((items) => {
      if (!active) return;
      setEvents(items);
      setEventId(items.find((item) => item.sales_open)?.id ?? items[0]?.id ?? null);
      if (!items.length) setError("No events are available.");
    }).catch((err) => {
      if (active) setError(err.message);
    });
    return () => { active = false; };
  }, []);

  if (eventId === null) {
    return (
      <>
        <header className="topbar">
          <div className="topbar__inner">
            <div className="topbar__left"><AppTitle /></div>
            <div className="topbar__right"><ThemeToggle /></div>
          </div>
        </header>
        <main className="app-shell">
          <div className={error ? "alert" : "loading"} role={error ? "alert" : undefined}>
            {error || "Loading events..."}
          </div>
        </main>
      </>
    );
  }
  return <EventInventory key={eventId} {...{ events, eventId, setEventId }} />;
}

function EventInventory({ events, eventId, setEventId }) {
  const [snapshot, setSnapshot] = useState(null);
  const [seatError, setSeatError] = useState("");
  const [seatRetry, setSeatRetry] = useState(0);
  const [reservation, setReservation] = useState(null);
  const [draft, setDraft] = useState(null);
  const [remainingSeconds, setRemainingSeconds] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [connection, setConnection] = useState("connecting");
  const [purchaseResult, setPurchaseResult] = useState(null);
  const [nextEventId, setNextEventId] = useState(null);
  const pending = useRef(null);
  const confirmedOrder = useRef(null);
  const selectedIds = draft ?? reservation?.seat_ids ?? [];
  const reservedIds = reservation?.seat_ids ?? [];
  const currentEvent = events.find((item) => item.id === eventId);
  const salesOpen = currentEvent.sales_open;
  const applySnapshot = (next) => {
    setSnapshot((current) => !current || next.version >= current.version ? next : current);
  };

  useEffect(() => {
    let active = true;
    getSeats(eventId).then((next) => {
      if (active) applySnapshot(next);
    }).catch((err) => {
      if (active) setSeatError(err.message);
    });
    ensureGuestSession().then(() => getReservation(eventId)).then((result) => {
      if (active) setReservation(result);
    }).catch((err) => {
      if (active) setError(err.message);
    }).finally(() => {
      if (active) setLoading(false);
    });
    const close = connectSeatSocket({ eventId, onSnapshot: applySnapshot, onConnectionChange: setConnection });
    return () => {
      active = false;
      close();
    };
  }, [eventId, seatRetry]);

  useEffect(() => {
    if (!reservation || busy || pending.current) return undefined;
    const tick = () => setRemainingSeconds(Math.max(0,
      Math.ceil((Date.parse(reservation.expires_at) - Date.now()) / 1000)));
    tick();
    const interval = window.setInterval(tick, 1000);
    const timeout = window.setTimeout(() => {
      setReservation(null);
      setDraft(null);
      setError("Your reservation expired. Select seats again to continue.");
      getSeats(eventId).then(applySnapshot).catch(() => {});
    }, Math.max(0, Date.parse(reservation.expires_at) - Date.now()));
    return () => {
      window.clearInterval(interval);
      window.clearTimeout(timeout);
    };
  }, [eventId, reservation, busy]);

  const chooseSeat = (seat) => {
    if (!selectedIds.includes(seat.id) && selectedIds.length >= MAX_RESERVATION_SEATS) {
      setError(`Choose up to ${MAX_RESERVATION_SEATS} seats per reservation.`);
      return;
    }
    const nextDraft = selectedIds.includes(seat.id)
      ? selectedIds.filter((id) => id !== seat.id)
      : [...selectedIds, seat.id];
    setDraft(!reservation && nextDraft.length === 0 ? null : nextDraft);
    setError("");
  };

  const updateReservation = async (next, eventToOpen = null) => {
    if (!reservation && next.length === 0) {
      setDraft(null);
      setError("");
      if (eventToOpen !== null) setEventId(eventToOpen);
      return;
    }
    setBusy(true);
    setError("");
    try {
      setReservation(await saveReservation(eventId, reservation?.id, next));
      setDraft(null);
      if (eventToOpen !== null) setEventId(eventToOpen);
    } catch (err) {
      setError(reservationError(err, snapshot?.seats ?? []));
      if (err.status === 409 || err.status === 404) {
        await getReservation(eventId).then(setReservation).catch(() => {});
      }
    } finally {
      await getSeats(eventId).then(applySnapshot).catch(() => {});
      setBusy(false);
    }
  };

  const purchase = async () => {
    if (!reservation) return;
    pending.current ??= crypto.randomUUID();
    setBusy(true);
    setError("");
    try {
      const order = confirmedOrder.current ?? await purchaseReservation(eventId, reservation.id, pending.current);
      confirmedOrder.current = order;
      const details = await Promise.all(order.tickets.map((ticket) => getTicket(ticket.ticket_code)));
      setPurchaseResult({ ...order, tickets: details });
      setReservation(null);
      pending.current = null;
      confirmedOrder.current = null;
    } catch (err) {
      if (confirmedOrder.current) {
        setError("Purchase completed. Ticket details could not be loaded. Retry loading tickets.");
      } else {
        setError(reservationError(err, snapshot?.seats ?? []));
      }
      if (!confirmedOrder.current && [401, 403, 404, 409, 422].includes(err.status)) {
        pending.current = null;
        await getReservation(eventId).then(setReservation).catch(() => {});
      }
    } finally {
      await getSeats(eventId).then(applySnapshot).catch(() => {});
      setBusy(false);
    }
  };

  if (purchaseResult) {
    const orderTotalFormatted = Number.isInteger(purchaseResult.total_price_kurus)
      ? formatPrice(purchaseResult.total_price_kurus)
      : null;

    return (
      <>
        <header className="topbar">
          <div className="topbar__inner">
            <div className="topbar__left"><AppTitle /></div>
            <div className="topbar__right">
              <a className="nav-link" href="/staff/check-in">Staff check-in</a>
              <ThemeToggle />
            </div>
          </div>
        </header>
        <main className="purchase-shell">
          <div className="purchase-utility">
            <button
              className="back-link"
              type="button"
              onClick={() => setPurchaseResult(null)}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M10 3.5 5.5 8l4.5 4.5"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              Back to seat map
            </button>
            <span className="purchase-header__badge">
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M3 8.5 6.5 12 13 4.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              Order confirmed
            </span>
          </div>

          <div className="ticket-list">
            {purchaseResult.tickets.map((ticket, index) => (
              <Ticket
                key={ticket.id}
                ticket={ticket}
                orderTotal={orderTotalFormatted}
                ticketNumber={purchaseResult.tickets.length > 1 ? index + 1 : null}
                ticketCount={purchaseResult.tickets.length}
                showBackButton={false}
                onClose={() => setPurchaseResult(null)}
              />
            ))}
          </div>

          {purchaseResult.id && (
            <OrderDelivery orderId={purchaseResult.id} />
          )}
        </main>
      </>
    );
  }

  const seats = snapshot?.seats ?? [];
  const visibleSelectedIds = seats.filter((seat) => selectedIds.includes(seat.id) &&
    (seat.status === "AVAILABLE" || (seat.status === "LOCKED" && reservedIds.includes(seat.id))))
    .map((seat) => seat.id);
  const draftUnavailable = draft !== null && visibleSelectedIds.length !== draft.length;
  const categories = new Map(seats.filter((seat) => seat.category_name).map((seat) => [
    `${seat.category_name} ${seat.price_kurus}`, seat,
  ]));
  const selectedSeats = seats.filter((seat) => visibleSelectedIds.includes(seat.id));
  const draftTotalKurus = selectedSeats.every((seat) => Number.isInteger(seat.price_kurus)) && selectedSeats.length > 0
    ? selectedSeats.reduce((sum, seat) => sum + seat.price_kurus, 0)
    : null;
  const displayTotalKurus = draft === null && Number.isInteger(reservation?.total_price_kurus)
    ? reservation.total_price_kurus
    : draftTotalKurus;
  const canRemoveChip = !busy && !pending.current && nextEventId === null && salesOpen;

  return (
    <>
      <header className="topbar">
        <div className="topbar__inner">
          <div className="topbar__left">
            <AppTitle />
            <span className="topbar__divider" aria-hidden="true" />
            <div className="event-picker">
              <label className="event-label" htmlFor="event">Event</label>
              <div className="select-wrap">
                <select
                  id="event"
                  value={eventId}
                  disabled={loading || busy || Boolean(pending.current) || nextEventId !== null}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    if (reservation || draft?.length) setNextEventId(next);
                    else setEventId(next);
                  }}
                >
                  {events.map((event) => <option key={event.id} value={event.id}>{event.name}</option>)}
                </select>
                <svg className="select-wrap__chevron" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M4.25 6.25 8 10l3.75-3.75" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </div>
            </div>
          </div>

          <div className="topbar__right">
            <a className="nav-link" href="/staff/check-in">Staff check-in</a>
            <span className={`connection connection--${connection}`} aria-live="polite">
              <span className="connection__dot" aria-hidden="true" />
              {connection === "connected" ? "Live updates" : "Reconnecting"}
            </span>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="app-shell">
        <div className="context-header">
          <div className="context-header__titles">
            <h1>{currentEvent?.name || "Select seats"}</h1>
            <p className="context-header__sub">Select seats</p>
          </div>
        </div>

        {(seats.length > 0 || categories.size > 0) && (
          <div className="sub-strip">
            {seats.length > 0 && <StatusLegend />}
            {categories.size > 0 && (
              <ul aria-label="Ticket prices" className="ticket-prices">
                {[...categories].map(([key, seat]) => {
                  const isPremium = seat.category_name.toLowerCase() === "premium";
                  return (
                    <li key={key} className={isPremium ? "tier-pill--premium" : undefined}>
                      <span className="tier-dot" aria-hidden="true" />
                      {seat.category_name} · {formatPrice(seat.price_kurus)}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {nextEventId !== null && (
          <section className="alert alert--confirm" aria-label="Confirm event change">
            <span>{reservation
              ? "Release your reservation before switching events?"
              : "Discard your draft before switching events?"}</span>
            <div className="alert__actions">
              <button className="alert__action" type="button" disabled={busy} onClick={() => {
                const next = nextEventId;
                setNextEventId(null);
                void updateReservation([], next);
              }}>Switch event</button>
              <button className="alert__action" type="button" onClick={() => setNextEventId(null)}>Stay here</button>
            </div>
          </section>
        )}

        {error && <div className="alert" role="alert">{error}</div>}
        {draftUnavailable && (
          <p className="status-banner" role="status">
            A seat in your draft is no longer available. Clear the selection and try again.
          </p>
        )}
        {!snapshot && seatError && (
          <div className="alert" role="alert">
            <span>Could not load seats. {seatError}</span>
            <button className="alert__action" type="button" onClick={() => {
              setSeatError("");
              setLoading(true);
              setSeatRetry((attempt) => attempt + 1);
            }}>Retry seats</button>
          </div>
        )}

        <div className="booking-grid">
          <div>
            {loading || (!snapshot && !seatError) ? (
              <div className="loading">Loading seats...</div>
            ) : !snapshot ? null : seats.length === 0 ? (
              <div className="empty-state">No seats are available for this event.</div>
            ) : (
              <SeatMap
                seats={seats}
                selectedSeatIds={visibleSelectedIds}
                disabled={busy || !salesOpen || Boolean(pending.current) || nextEventId !== null}
                onSelect={chooseSeat}
              />
            )}
          </div>

          {(seats.length > 0 || reservation) && (
            <footer className="selection-bar">
              <div className="stepper" aria-hidden="true">
                <span className={`stepper__item${reservation && draft === null ? " stepper__item--done" : selectedSeats.length > 0 ? " stepper__item--active" : ""}`}>
                  <span className="stepper__num">1</span>
                  <span>Reserve</span>
                </span>
                <span className={`stepper__line${reservation && draft === null ? " stepper__line--done" : ""}`} />
                <span className={`stepper__item${reservation && draft === null ? " stepper__item--active" : ""}`}>
                  <span className="stepper__num">2</span>
                  <span>Purchase</span>
                </span>
              </div>

              <div className="selection-bar__header">
                <span className="selection-bar__eyebrow">
                  {draft !== null && selectedSeats.length > 0 ? "Draft selection" : "Your reservation"}
                </span>
                {reservation && remainingSeconds !== null && (
                  <span
                    className={`timer-pill${remainingSeconds <= 60 ? " timer-pill--urgent" : ""}`}
                    role="timer"
                    aria-label="Reservation time remaining"
                  >
                    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.5" />
                      <path d="M8 4.8V8l2.2 1.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    Hold {Math.floor(remainingSeconds / 60)}:{String(remainingSeconds % 60).padStart(2, "0")}
                  </span>
                )}
              </div>

              {selectedSeats.length > 0 ? (
                <ul className="seat-lines" aria-label="Selected seats">
                  {selectedSeats.map((seat) => {
                    const isPremium = seat.category_name?.toLowerCase() === "premium";
                    return (
                      <li className="seat-line" key={seat.id}>
                        <div className="seat-line__left">
                          <span className={`seat-line__badge${isPremium ? " seat-line__badge--premium" : ""}`}>
                            {seat.row}{seat.number}
                          </span>
                          <span className="seat-line__tier">
                            {seat.category_name || "Seat"}
                          </span>
                        </div>
                        <div className="seat-line__right">
                          {Number.isInteger(seat.price_kurus) && (
                            <span className="seat-line__price">{formatPrice(seat.price_kurus)}</span>
                          )}
                          <button
                            type="button"
                            className="seat-line__remove"
                            aria-label={`Remove seat ${seat.row}${seat.number}`}
                            disabled={!canRemoveChip}
                            onClick={() => chooseSeat(seat)}
                          >
                            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                              <path
                                d="M4.5 4.5 11.5 11.5M11.5 4.5l-7 7"
                                stroke="currentColor"
                                strokeWidth="1.6"
                                strokeLinecap="round"
                              />
                            </svg>
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="selection-bar__empty">
                  <strong>No seat selected</strong>
                  <span>Click available seats on the map to begin</span>
                </div>
              )}

              {Number.isInteger(displayTotalKurus) && (
                <div className="price-summary">
                  <div className="price-summary__row">
                    <span>{selectedSeats.length} {selectedSeats.length === 1 ? "seat" : "seats"}</span>
                    <span className="mono">{formatPrice(displayTotalKurus)}</span>
                  </div>
                  <div className="price-summary__total">
                    <span>Total</span>
                    <strong>{formatPrice(displayTotalKurus)}</strong>
                  </div>
                </div>
              )}

              <div className="selection-bar__actions">
                {draft !== null && selectedSeats.length > 0 ? (
                  <button
                    className="button"
                    type="button"
                    disabled={busy || !salesOpen || draft.length === 0 || draftUnavailable || nextEventId !== null}
                    onClick={() => updateReservation(draft)}
                  >
                    Reserve seats
                  </button>
                ) : reservation && draft === null ? (
                  <button
                    className="button"
                    type="button"
                    disabled={busy || nextEventId !== null}
                    onClick={purchase}
                  >
                    {busy
                      ? "Processing..."
                      : confirmedOrder.current
                        ? "Retry loading tickets"
                        : pending.current
                          ? "Retry purchase"
                          : "Confirm purchase"}
                  </button>
                ) : (
                  <button className="button" type="button" disabled>
                    Select seats to continue
                  </button>
                )}

                {(Boolean(reservation) || selectedSeats.length > 0) && !pending.current && (
                  <button
                    className="button button--ghost"
                    type="button"
                    disabled={busy || nextEventId !== null}
                    onClick={() => updateReservation([])}
                  >
                    Clear selection
                  </button>
                )}
              </div>

              {reservation && (
                <p className="sim-note">
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.4" />
                    <path d="M8 7v3.8M8 5.1v.3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                  <span>Simulated purchase. No payment will be collected.</span>
                </p>
              )}
            </footer>
          )}
        </div>
      </main>
    </>
  );
}
