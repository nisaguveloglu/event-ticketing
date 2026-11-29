from pydantic import BaseModel, Field, PositiveInt, field_validator


class ReservationCreateRequest(BaseModel):
    seat_ids: list[PositiveInt] = Field(
        min_length=1,
        max_length=6
    )

    @field_validator("seat_ids")
    @classmethod
    def validate_unique_seats(cls, seat_ids: list[int]) -> list[int]:
        if len(seat_ids) != len(set(seat_ids)):
            raise ValueError("Duplicate seat IDs are not allowed")

        return seat_ids