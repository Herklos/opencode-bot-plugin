// @mention matching for room prompts. Pure functions, no OpenCode types.

// Mentions in order of appearance, lowercased, without the leading @ and without trailing dots.
// Letters are Unicode-aware so a name typed with accents still tokenises as one word.
export function mentionTokens(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(/@([\p{L}\p{N}_./-]+)/gu)) {
    const token = m[1].replace(/\.+$/, "").toLowerCase()
    if (token) out.push(token)
  }
  return out
}

// The last path segment of an agent id: "growth/chief" -> "chief".
export function slugOf(agentID: string): string {
  return agentID.split("/").pop() ?? agentID
}

// Returns the member ids the text mentions, in order of first mention, without duplicates.
// A mention matches a member when it equals the full id ("@growth/chief") or the slug ("@chief"),
// case-insensitively. Unknown mentions are ignored.
export function matchMembers(text: string, members: readonly string[]): string[] {
  const hits: string[] = []
  for (const token of mentionTokens(text)) {
    const member = members.find((id) => id.toLowerCase() === token || slugOf(id).toLowerCase() === token)
    if (member && !hits.includes(member)) hits.push(member)
  }
  return hits
}

export function mentionInstruction(memberIDs: readonly string[]): string {
  const list = memberIDs.join(", ")
  const who = memberIDs.length === 1 ? "that member" : "those members"
  return `The user mentioned ${list} in this room. Delegate the request to ${who} with the subagent tool, and report back what they return.`
}
