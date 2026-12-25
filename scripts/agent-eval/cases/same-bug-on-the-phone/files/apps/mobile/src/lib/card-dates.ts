/** Whether a card's date on the phone's list reads as late. */
export function cardIsLate(dueOn: string, today: string): boolean {
  return today >= dueOn;
}
