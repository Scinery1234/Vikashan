// New Page enrolments are paused (30 December 2026) while the program moves to Do With Life.
// The server (api/newpage/checkout.js), the join page and the quiz all read this. The words on
// newpage/program/index.html were changed at the same time, so to reopen, revert the commit that
// added this file. Members, renewals and the $25 membership aren't affected.
export const ENROLMENTS_OPEN = false
