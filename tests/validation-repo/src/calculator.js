/**
 * Calculator module for validation testing.
 * 
 * BUG: add() subtracts instead of adding.
 * This is an intentional bug for RepoNight workflow validation.
 * Do not treat this as a production defect.
 */
export function add(a, b) {
  // BUG: intentionally subtracts instead of adds
  return a - b;
}

export function subtract(a, b) {
  return a - b;
}
