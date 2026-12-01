// The Tuesday fuel sheet isn't built. Its page (src/pages/tuesday.astro) asks
// who would use it, and these are the words of that ask: the reply's title,
// its three questions, and where the reply goes. With no backend, a reply is
// an email to CONTACT_EMAIL once the owner sets one, and until then a new
// GitHub issue with the title and the questions filled in.

export const TUESDAY_PATH = "/tuesday/";

/** The one line other pages link to the sheet with. */
export const TUESDAY_ASK = "Want this every Tuesday for your lanes and customers?";

export const TUESDAY_TITLE = "I'd use the Tuesday fuel sheet";

export const TUESDAY_QUESTIONS = [
  "What do you do, and how many trucks? (owner operator, small fleet, dispatcher)",
  "How do you price fuel into your loads today?",
  "What must the sheet show for you to use it?",
] as const;

/**
 * The repo is open source, so anyone can read an issue on it. The page says so
 * beside the GitHub link, and the issue's body says it again above the
 * questions, since the questions ask how a driver prices loads.
 */
export const TUESDAY_PUBLIC = "Issues on GitHub are public, so leave out customer names and rates.";

/**
 * Where a reply goes: a mailto with the title and questions, or a new GitHub
 * issue with them filled in under the line that says the issue is public.
 */
export function tuesdayReply(email: string | null, repo: string): string {
  const title = encodeURIComponent(TUESDAY_TITLE);
  const asks = TUESDAY_QUESTIONS.map((q) => `${q}\n\n`).join("");
  if (email) return `mailto:${email}?subject=${title}&body=${encodeURIComponent(asks)}`;
  return `${repo}/issues/new?title=${title}&body=${encodeURIComponent(`${TUESDAY_PUBLIC}\n\n${asks}`)}`;
}
