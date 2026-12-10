# Formulas and Rollups

Mindora evaluates formulas with a **safe custom AST interpreter** in `src/shared/formula.ts`. It never uses `new Function`, `eval`, `with`, or dynamic property access.

## Property references

```text
prop("Price")
prop("Status")
prop("Title")
```

Only properties defined on the record are available. `prop("__proto__")`, `prop("constructor")`, and unknown identifiers are rejected.

## Operators

- Arithmetic: `+`, `-`, `*`, `/`, `%`
- Comparison: `==`, `===`, `!=`, `!==`, `>`, `>=`, `<`, `<=`
- Boolean: `&&`, `||`, `!`, `and`, `or`, `not`
- Conditional: `condition ? whenTrue : whenFalse`
- Parentheses

## Functions

`if`, `concat`, `upper`, `lower`, `length`, `round`, `abs`, `min`, `max`, `sqrt`, `pow`, `coalesce`, `contains`, `startswith`, `endswith`, `replace`, `empty`.

Unknown functions are rejected.

## Examples

```text
prop("Status") == "Completed" ? "✅ Done" : "⏳ Pending"
prop("Price") * prop("Quantity")
upper(prop("Title")) + " [" + prop("Status") + "]"
round(sqrt(prop("Points")), 1)
```

Invalid formulas display `Err: message` in the cell instead of breaking the database.

## Rollups

A rollup aggregates values from records reached through a relation property.

Configuration:

- Relation property.
- Target property (or Title).
- Aggregation:
  - `count`
  - `count_unique`
  - `count_checked` / `count_unchecked`
  - `sum`, `avg`, `min`, `max`
  - `percent_checked`
  - `earliest`, `latest` (dates)

Rollups are computed on read from current related records, so deleting or updating a related record updates the rollup immediately.

## Creating them in the UI

In a database view, use **Column**:

- Formula: enter the expression.
- Relation: choose the target database and whether multiple records are allowed.
- Rollup: choose a relation, target property, and aggregation.

The **Manage** panel edits property names, options, visibility, and order. Record inspector cells edit values with type validation.
