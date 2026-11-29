from sqlalchemy.orm import Session
from app.repositories.event_seat_repository import load_event_segments

def find_single_available_seats(statuses: list[str]) -> list[int]:
    single_seats = []

    for i, status in enumerate(statuses):
        if status != "AVAILABLE":
            continue

        left_available = (
            i > 0 and statuses[i - 1] == "AVAILABLE"
        )

        right_available = (
            i < len(statuses) - 1
            and statuses[i + 1] == "AVAILABLE"
        )

        if not left_available and not right_available:
            single_seats.append(i)

    return single_seats

def find_new_orphan_seats(
    statuses: list[str],
    selected_indices: list[int]
) -> list[int]:

    before = set(find_single_available_seats(statuses))

    after = statuses.copy()

    for index in selected_indices:
        if index < 0 or index >= len(after):
            raise ValueError("Invalid seat index")

        if after[index] != "AVAILABLE":
            raise ValueError("Selected seat is not available")

        after[index] = "LOCKED"

    new_orphans = set(find_single_available_seats(after))

    return sorted(new_orphans - before)

def check_segment_orphans(
    statuses: list[str],
    selected_indices: list[int],
    orphan_exempt: bool = False
) -> list[int]:

    if orphan_exempt:
        return []

    return find_new_orphan_seats(
        statuses,
        selected_indices
    )

def check_all_segments(
    segments: dict[int, list[str]],
    selections: dict[int, list[int]],
    exempt_segment_ids: set[int]
) -> dict[int, list[int]]:

    violations = {}

    for segment_id, statuses in segments.items():
        selected_indices = selections.get(segment_id, [])

        if not selected_indices:
            continue

        new_orphans = check_segment_orphans(
            statuses,
            selected_indices,
            orphan_exempt=segment_id in exempt_segment_ids
        )

        if new_orphans:
            violations[segment_id] = new_orphans

    return violations

def map_seat_ids_to_indices(
    seat_ids: dict[int, list[int]],
    selected_seat_ids: list[int],
    released_reservation_id: int | None = None,
) -> dict[int, list[int]]:

    selections = {}

    if len(selected_seat_ids) != len(set(selected_seat_ids)):
        raise ValueError("Duplicate seat IDs")

    for selected_id in selected_seat_ids:
        found = False

        for segment_id, ids in seat_ids.items():
            if selected_id in ids:
                index = ids.index(selected_id)

                selections.setdefault(segment_id, []).append(index)

                found = True
                break

        if not found:
            raise ValueError("Seat not found in event")

    return selections

def find_orphan_violations(
    db: Session,
    event_id: int,
    selected_seat_ids: list[int],
    released_reservation_id: int | None = None,
) -> dict[int, list[int]]:

    segments, seat_ids, exempt_ids = load_event_segments(
        db, event_id
    )

    if released_reservation_id is not None:
        proposed, _, _ = load_event_segments(db, event_id, released_reservation_id)
        selections = map_seat_ids_to_indices(seat_ids, selected_seat_ids)
        violations = {}
        for segment_id, statuses in proposed.items():
            if segment_id in exempt_ids:
                continue
            for index in selections.get(segment_id, []):
                statuses[index] = "LOCKED"
            new_orphans = set(find_single_available_seats(statuses)) - set(
                find_single_available_seats(segments[segment_id])
            )
            if new_orphans:
                violations[segment_id] = [seat_ids[segment_id][index] for index in sorted(new_orphans)]
        return violations

    selections = map_seat_ids_to_indices(
        seat_ids, selected_seat_ids
    )

    for segment_id, indices in selections.items():
        for index in indices:
            if segments[segment_id][index] != "AVAILABLE":
                raise ValueError("Selected seat is not available")

    violations = check_all_segments(
        segments, selections, exempt_ids
    )

    return {
        segment_id: [
            seat_ids[segment_id][index]
            for index in orphan_indices
        ]
        for segment_id, orphan_indices in violations.items()
    }
