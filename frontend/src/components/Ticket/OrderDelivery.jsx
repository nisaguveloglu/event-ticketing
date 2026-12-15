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

  return (
    <section className="order-delivery" aria-label="Ticket delivery">
      <a href={orderPdfUrl(orderId)} download>Download ticket PDF</a>
      <form onSubmit={submit}>
        <label htmlFor="ticket-email">Email address</label>
        <input id="ticket-email" type="email" value={email} required maxLength={255}
          onChange={(event) => setEmail(event.target.value)} />
        <button className="button" type="submit" disabled={sending}>Email tickets</button>
      </form>
      {delivery && <p role="status">{statusMessages[status] ?? "Email delivery status is unknown."}</p>}
      {message && <p role="alert">{message}</p>}
      {statusError && (
        <div>
          <p role="status">Email status could not be checked.</p>
          <button className="button button--quiet" type="button" onClick={() => {
            setStatusError(false);
            setRetry((attempt) => attempt + 1);
          }}>Retry status check</button>
        </div>
      )}
    </section>
  );
}
