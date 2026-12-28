export const maxProjectChats = 20;
export function projectMembers(value: string, invite: boolean): string[] | null {
  const entries = value.split(",");
  const format = invite ? /^[\w-]+\.[\w-]+$/ : /^[\w-]+$/;
  if (
    value.length > 4096 ||
    entries.length > maxProjectChats ||
    entries.some((e) => !format.test(e)) ||
    new Set(entries.map((e) => e.split(".")[0])).size !== entries.length
  )
    return null;
  return entries;
}
export function projectInvite(links: string[]): string | null {
  const base = links[0]?.split("#")[0];
  if (!base || links.some((link) => !link.startsWith(base + "#"))) return null;
  const members = links.map((link) => link.slice(base.length + 1)).join(",");
  return projectMembers(members, true) ? base + "#project=" + members : null;
}
