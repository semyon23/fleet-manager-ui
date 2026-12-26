// Цвета объектов карты. Палитра оболочки задаётся в src/assets/main.css.

// === Ноды waypoint по умолчанию ===
export const WAYPOINT = {
  color: 'var(--ui-muted)',
  colorHover: 'var(--ui-link)',
  colorSelect: 'var(--ui-primary)',
  radius: 5,
  strokeWidth: 1.5,
  strokeColor: 'var(--ui-canvas)',
}

// === Edges ===
export const EDGE = {
  color: 'var(--ui-muted)',
  colorHover: 'var(--ui-link)',
  colorSelect: 'var(--ui-primary)',
  width:       2,
  widthHover:  3,
  // Сплошная линия: пунктир начинается заново на каждом ребре,
  // и дорога из коротких рёбер выглядит рваной на вершинах.
  dasharray:   0,
  linecap:     'round',
}

// === Grid ===
export const GRID = {
  line:  { color: 'color-mix(in srgb, var(--ui-border) 54%, var(--ui-canvas))', width: 1, dasharray: 1 },
  thick: { color: 'var(--ui-border)', width: 1, dasharray: 0 },
}
