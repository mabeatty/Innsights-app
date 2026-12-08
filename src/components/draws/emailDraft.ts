export interface EmailDraft { to: string[]; cc: string[]; subject: string; body: string; note: string }

export const addresses = (list: string) =>
  list.split(/[,;]/).map((s) => s.trim().toLowerCase()).filter((s) => /^\S+@\S+\.\S+$/.test(s));

/** A Gmail compose window with the draft filled in. Nothing is sent until the user presses Send. */
export function gmailLink(d: { to: string; cc: string; subject: string; body: string }, from?: string) {
  const q = new URLSearchParams({ view: "cm", fs: "1", to: d.to, cc: d.cc, su: d.subject, body: d.body });
  if (from) q.set("authuser", from);
  return `https://mail.google.com/mail/?${q}`;
}
