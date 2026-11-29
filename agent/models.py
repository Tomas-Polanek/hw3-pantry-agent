"""Structured-output models (Pydantic) used by the agent."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator

Unit = Literal["g", "ml", "pcs"]


class Ingredient(BaseModel):
    name: str = Field(description="Ingredient name, lowercase, e.g. 'canned tomatoes'")
    quantity: float = Field(description="Amount in the given unit (positive)")
    unit: Unit

    # Validated in Python (Gemini's schema subset does not support exclusiveMinimum)
    @field_validator("quantity")
    @classmethod
    def _positive(cls, v: float) -> float:
        if v <= 0:
            raise ValueError("quantity must be > 0")
        return v

    @field_validator("name")
    @classmethod
    def _lower(cls, v: str) -> str:
        return v.strip().lower()


class PlannedDinner(BaseModel):
    day: int = Field(description="Day number in the plan, starting at 1")
    recipe_name: str
    ingredients: list[Ingredient]
    steps: list[str] = Field(description="Short cooking steps")


class MealPlan(BaseModel):
    """Final structured output of the agent."""

    request: str = Field(description="The original user request")
    dietary_constraints: list[str] = Field(
        description="Dietary constraints that were applied, empty if none"
    )
    dinners: list[PlannedDinner]
    shopping_list: list[Ingredient] = Field(
        description="ONLY ingredients that were missing from the pantry (shortfall amounts)"
    )
    updated_inventory: list[Ingredient] = Field(
        description="Pantry contents after shopping and after the week's dinners were cooked"
    )
    notes: str = Field(description="Short notes: replanning, problems encountered, tips")
