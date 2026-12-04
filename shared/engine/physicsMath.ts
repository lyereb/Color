// Math.hypot and transcendental results can vary in their last bits across WebViews.
// Use explicit arithmetic for distances and discard that noise before updating world state.
export function distance(dx: number, dy: number) {
  return Math.sqrt(dx * dx + dy * dy);
}

export function roundPhysics(value: number) {
  return Math.round(value * 1e9) / 1e9;
}
