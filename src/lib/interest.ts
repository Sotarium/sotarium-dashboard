/**
 * Flat 25% interest rate on all loans.
 */
export function getInterestRate(_principal?: number): number {
  return 0.25;
}

export function getTotalDue(principal: number): number {
  return Math.round(principal * (1 + getInterestRate(principal)) * 100) / 100;
}

export function getInterest(principal: number): number {
  return Math.round(principal * getInterestRate(principal) * 100) / 100;
}
