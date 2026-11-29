import Seat from "../Seat/Seat";

function groupSeatsByRow(seats) {
  return seats.reduce((rows, seat) => {
    const row = rows.get(seat.row) || [];
    row.push(seat);
    rows.set(seat.row, row);
    return rows;
  }, new Map());
}

export default function SeatMap({ seats, selectedSeatId, selectedSeatIds = [], busySeatId, disabled = false, onSelect }) {
  const rows = [...groupSeatsByRow(seats)].sort(([a, left], [b, right]) =>
    (left[0].y ?? 0) - (right[0].y ?? 0) || a.localeCompare(b),
  );
  const positioned = rows.every(([, row]) =>
    row.every((seat) => Number.isInteger(seat.x) && seat.x > 0) &&
    new Set(row.map((seat) => seat.x)).size === row.length,
  );
  const columns = positioned ? Math.max(1, ...seats.map((seat) => seat.x)) : 0;

  return (
    <section className="seat-map" aria-labelledby="seat-map-title">
      <div className="screen" aria-hidden="true">
        <span>STAGE</span>
      </div>
      <h2 id="seat-map-title" className="visually-hidden">Choose a seat</h2>
      <div className="seat-map__rows">
        {rows.map(([rowName, rowSeats]) => (
          <div className="seat-row" key={rowName}>
            <span className="seat-row__label">{rowName}</span>
            <div className={positioned ? "seat-row__seats seat-row__seats--positioned" : "seat-row__seats"}
              style={positioned ? { "--seat-columns": columns } : undefined}>
              {rowSeats
                .sort((a, b) => positioned ? a.x - b.x : a.number - b.number)
                .map((seat) => (
                  <Seat
                    key={seat.id}
                    seat={seat}
                    column={positioned ? seat.x : undefined}
                    displayStatus={(seat.id === selectedSeatId || selectedSeatIds.includes(seat.id)) ? "SELECTED" : seat.status}
                    busy={disabled || seat.id === busySeatId}
                    onSelect={onSelect}
                  />
                ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
