const TWEET_MAX = 280;
const URL_LEN = 23; // X counts any URL as 23 chars
const SEP = " ";

export function xIntentUrl(text: string, url: string): string {
  return `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
}

// Question plus status, sized so that `text + " " + url` fits in one post. Length counts UTF-16 units, which is conservative.
export function shareText(question: string, status: string): string {
  const suffix = ` · ${status}`;
  const room = TWEET_MAX - URL_LEN - SEP.length - suffix.length;
  if (question.length <= room) return `${question}${suffix}`;
  let q = question.slice(0, Math.max(0, room - 1));
  if (/[\uD800-\uDBFF]$/.test(q)) q = q.slice(0, -1);
  return `${q}…${suffix}`;
}
