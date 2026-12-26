/** Whether a card is late: `dueOn` and `today` are days, `2027-03-09`. */
export const isLate = (dueOn: string, today: string) => dueOn <= today;
