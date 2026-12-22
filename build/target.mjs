const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function oddTarget(target) {
  if (!target.startsWith("/")) {
    const slash = target.indexOf("/");
    return { host: `(?:^|\\.)${escapeRegex(target.slice(0, slash))}$`, path: `^${escapeRegex(target.slice(slash))}` };
  }
  const slash = target.indexOf("\\/");
  if (slash === -1) return { host: target.slice(1, -1) };
  return { host: `${target.slice(1, slash)}$`, path: `^${target.slice(slash, -1)}` };
}
