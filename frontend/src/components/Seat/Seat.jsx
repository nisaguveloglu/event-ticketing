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

export default function Seat({ seat, displayStatus, busy, column, onSelect, onHover }) {
  const disabled = busy || displayStatus === "LOCKED" || displayStatus === "SOLD";
  const label = `${seat.row}${seat.number}, ${STATUS_LABELS[displayStatus]}`;
  const isPremium = seat.category_name?.toLowerCase() === "premium";
  const priceText = Number.isInteger(seat.price_kurus) ? formatPrice(seat.price_kurus) : null;
  const tooltip = [
    `${seat.row}${seat.number}`,
    seat.category_name,
    priceText,
    STATUS_LABELS[displayStatus],
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <button
      type="button"
      className={`seat seat--${displayStatus.toLowerCase()}${isPremium ? " seat--premium" : ""}`}
      aria-label={seat.category_name ? `${label}, ${seat.category_name}` : label}
      title={tooltip}
      style={column ? { gridColumn: column, gridRow: 1 } : undefined}
      aria-pressed={displayStatus === "SELECTED"}
      disabled={disabled}
      onClick={() => onSelect(seat)}
      onMouseEnter={() => onHover?.({ seat, displayStatus })}
      onMouseLeave={() => onHover?.(null)}
      onFocus={() => onHover?.({ seat, displayStatus })}
      onBlur={() => onHover?.(null)}
    >
      <span>{seat.row}{seat.number}</span>
    </button>
  );
}
