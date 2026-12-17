import { Fragment, useState } from "react";
import Seat from "../Seat/Seat";

const STATUS_LABELS = {
  AVAILABLE: "Available",
  SELECTED: "Selected by you",
  LOCKED: "Locked",
  SOLD: "Sold",
};

const formatPrice = (kurus) =>
  new Intl.NumberFormat("tr-TR", {
    style: "currency",
    currency: "TRY",
  }).format(kurus / 100);

function groupSeatsByRow(seats) {
  return seats.reduce((rows, seat) => {
    const row = rows.get(seat.row) || [];
    row.push(seat);
    rows.set(seat.row, row);
    return rows;
  }, new Map());
}

export default function SeatMap({
  seats,
  selectedSeatId,
  selectedSeatIds = [],
  busySeatId,
  disabled = false,
  onSelect,
}) {
  const [hovered, setHovered] = useState(null);
  const rows = [...groupSeatsByRow(seats)].sort(
    ([a, left], [b, right]) => (left[0].y ?? 0) - (right[0].y ?? 0) || a.localeCompare(b),
  );
  const positioned = rows.every(
    ([, row]) =>
      row.every((seat) => Number.isInteger(seat.x) && seat.x > 0) &&
      new Set(row.map((seat) => seat.x)).size === row.length,
  );
  const columns = positioned ? Math.max(1, ...seats.map((seat) => seat.x)) : 0;
  const seatSize = columns >= 11 ? "42px" : "46px";
  const hasCategories = seats.some((seat) => Boolean(seat.category_name));

  let previousTierKey = null;

  return (
    <section className="seat-map" aria-labelledby="seat-map-title">
      <div className="seat-map__floor">
        <div className="seat-map__canvas">
          <div className="stage" aria-hidden="true">
            <span>STAGE</span>
          </div>
          <h2 id="seat-map-title" className="visually-hidden">Choose a seat</h2>
          <div className="seat-map__rows">
            {rows.map(([rowName, rowSeats]) => {
              const sortedSeats = [...rowSeats].sort((a, b) =>
                positioned ? a.x - b.x : a.number - b.number,
              );
              const rowCategory = sortedSeats[0]?.category_name || "";
              const rowPrice = sortedSeats[0]?.price_kurus;
              const tierKey = rowCategory ? `${rowCategory}-${rowPrice ?? ""}` : null;
              const showTierDivider = hasCategories && tierKey && tierKey !== previousTierKey;
              if (tierKey) previousTierKey = tierKey;
              const isPremiumTier = rowCategory.toLowerCase() === "premium";

              return (
                <Fragment key={rowName}>
                  {showTierDivider && (
                    <div
                      className={`tier-divider${isPremiumTier ? " tier-divider--premium" : ""}`}
                      aria-hidden="true"
                    >
                      <span className="tier-divider__line" />
                      <span className="tier-divider__label">
                        {rowCategory}
                        {Number.isInteger(rowPrice) ? ` · ${formatPrice(rowPrice)}` : ""}
                      </span>
                      <span className="tier-divider__line" />
                    </div>
                  )}
                  <div className="seat-row">
                    <span className="seat-row__label" aria-hidden="true">{rowName}</span>
                    <div
                      className={positioned ? "seat-row__seats seat-row__seats--positioned" : "seat-row__seats"}
                      style={positioned ? { "--seat-columns": columns, "--seat-size": seatSize } : { "--seat-size": seatSize }}
                    >
                      {sortedSeats.map((seat) => (
                        <Seat
                          key={seat.id}
                          seat={seat}
                          column={positioned ? seat.x : undefined}
                          displayStatus={
                            seat.id === selectedSeatId || selectedSeatIds.includes(seat.id)
                              ? "SELECTED"
                              : seat.status
                          }
                          busy={disabled || seat.id === busySeatId}
                          onSelect={onSelect}
                          onHover={setHovered}
                        />
                      ))}
                    </div>
                    <span className="seat-row__label" aria-hidden="true">{rowName}</span>
                  </div>
                </Fragment>
              );
            })}
          </div>
        </div>
      </div>

      <div className="seat-inspector" aria-hidden="true">
        {hovered ? (
          <div className="seat-inspector__detail">
            <span className="seat-inspector__code">
              {hovered.seat.row}{hovered.seat.number}
            </span>
            {hovered.seat.category_name && (
              <span
                className={
                  hovered.seat.category_name.toLowerCase() === "premium"
                    ? "seat-inspector__tier--premium"
                    : undefined
                }
              >
                {hovered.seat.category_name}
              </span>
            )}
            {Number.isInteger(hovered.seat.price_kurus) && (
              <span className="mono">{formatPrice(hovered.seat.price_kurus)}</span>
            )}
            <span>· {STATUS_LABELS[hovered.displayStatus]}</span>
          </div>
        ) : (
          <span className="seat-inspector__hint">
            Hover or focus a seat to inspect tier and pricing
          </span>
        )}
        <span className="seat-inspector__hint mono">Max 6 seats</span>
      </div>
    </section>
  );
}
