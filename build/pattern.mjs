const SPECIAL = /[.+?${}()|[\]\\/]/g;

export function patternToRegex(pattern) {
  let text = pattern;
  let head = "";
  let tail = "";
  if (text.startsWith("||")) {
    head = "^[a-z][a-z0-9.+-]*:\\/\\/(?:[^\\/?#]*\\.)?";
    text = text.slice(2);
    if (text.startsWith(".")) {
      head = "^[a-z][a-z0-9.+-]*:\\/\\/[^\\/?#]*";
    }
  } else if (text.startsWith("|")) {
    head = "^";
    text = text.slice(1);
  }
  if (text.endsWith("|")) {
    tail = "$";
    text = text.slice(0, -1);
  }
  const body = text
    .replace(SPECIAL, "\\$&")
    .replace(/^\*+/, head && !head.endsWith(")?") ? ".*" : "")
    .replace(/\*+$/, tail ? ".*" : "")
    .replace(/\*+/g, ".*")
    .replace(/\^/g, "(?:[^%.0-9a-z_-]|$)");
  return head + body + tail;
}
