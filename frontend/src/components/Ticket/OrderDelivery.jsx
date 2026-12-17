import { useEffect, useState } from "react";
import { getOrderEmailDeliveries, orderPdfUrl, requestOrderEmail } from "../../services/ticketApi";

const statusMessages = {
  PENDING: "Ticket email queued.",
  SENT: "Ticket email sent.",
  FAILED: "Ticket email could not be sent. Check the address and try again.",
};

export default function OrderDelivery({ orderId }) {
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState("");
  const [delivery, setDelivery] = useState(null);
  const [statusError, setStatusError] = useState(false);
  const [retry, setRetry] = useState(0);
  const deliveryId = delivery?.delivery_id;
  const status = delivery?.status;

  useEffect(() => {
    if (status !== "PENDING" || !deliveryId) return undefined;
    const controller = new AbortController();
    let timer;

    async function refreshStatus() {
      try {
        const { items } = await getOrderEmailDeliveries(orderId, controller.signal);
        if (controller.signal.aborted) return;
        const current = items.find((item) => item.delivery_id === deliveryId);
        if (!current || !Object.hasOwn(statusMessages, current.status)) {
          setStatusError(true);
          return;
        }
        if (current.status === "PENDING") timer = window.setTimeout(refreshStatus, 3000);
        else setDelivery(current);
      } catch {
        if (!controller.signal.aborted) setStatusError(true);
      }
    }

    timer = window.setTimeout(refreshStatus, 1000);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [orderId, deliveryId, status, retry]);

  async function submit(event) {
    event.preventDefault();
    setSending(true);
    setMessage("");
    try {
      const queued = await requestOrderEmail(orderId, email);
      setStatusError(false);
      setDelivery(queued);
    } catch (error) {
      setMessage(error.message);
    } finally {
      setSending(false);
    }
  }

  const feedbackTone =
    status === "SENT"
      ? "order-delivery__feedback--sent"
      : status === "FAILED"
        ? "order-delivery__feedback--failed"
        : "order-delivery__feedback--pending";

  return (
    <section className="order-delivery" aria-label="Ticket delivery">
      <div className="order-delivery__grid">
        <div className="order-delivery__pdf">
          <span className="order-delivery__label" aria-hidden="true">Ticket PDF</span>
          <a className="button" href={orderPdfUrl(orderId)} download>
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M8 2.5v7.5m0 0L5.25 7.25M8 10l2.75-2.75M2.75 11.75v1a1 1 0 0 0 1 1h8.5a1 1 0 0 0 1-1v-1"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            Download ticket PDF
          </a>
        </div>

        <form className="order-delivery__form" onSubmit={submit}>
          <label className="order-delivery__label" htmlFor="ticket-email">Email address</label>
          <div className="email-group">
            <input
              id="ticket-email"
              type="email"
              placeholder="name@example.com"
              value={email}
              required
              maxLength={255}
              onChange={(event) => setEmail(event.target.value)}
            />
            <button className="button button--elevated" type="submit" disabled={sending}>
              {sending ? "Sending..." : "Email tickets"}
            </button>
          </div>
        </form>
      </div>

      {delivery && (
        <div className={`order-delivery__feedback ${feedbackTone}`}>
          <p role="status">{statusMessages[status] ?? "Email delivery status is unknown."}</p>
        </div>
      )}

      {message && (
        <div className="order-delivery__feedback order-delivery__feedback--failed">
          <p role="alert">{message}</p>
        </div>
      )}

      {statusError && (
        <div className="order-delivery__feedback order-delivery__feedback--pending">
          <p role="status">Email status could not be checked.</p>
          <button
            className="button button--quiet"
            type="button"
            onClick={() => {
              setStatusError(false);
              setRetry((attempt) => attempt + 1);
            }}
          >
            Retry status check
          </button>
        </div>
      )}
    </section>
  );
}
