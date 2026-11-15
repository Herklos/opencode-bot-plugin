// Agent avatars. An avatar is an image file in the agents repo at avatars/<agent-id>.<ext>
// (for example avatars/growth/chief.png). The window cannot read files, so the server
// reads the image and returns it as a data URL. Missing avatars are not an error: the
// window shows the agent's initials instead.
import { readFile, stat } from "node:fs/promises"
import { join, normalize, sep } from "node:path"

export const AVATAR_DIR = "avatars"
export const AVATAR_MAX_BYTES = 512 * 1024

const TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
}

export interface AvatarResult {
  id: string
  mime: string | null
  dataUrl: string | null
}

// Agent ids are "<folder>/<slug>" and must stay inside the avatars folder.
export function isSafeAgentID(id: string): boolean {
  if (!id || id.startsWith("/") || id.includes("\\") || id.includes("\0")) return false
  return !id.split("/").some((part) => part === "" || part === "." || part === "..")
}

export async function agentAvatar(repo: string, agentID: string): Promise<AvatarResult> {
  const none: AvatarResult = { id: agentID, mime: null, dataUrl: null }
  if (!repo || !isSafeAgentID(agentID)) return none
  for (const [ext, mime] of Object.entries(TYPES)) {
    const path = join(repo, AVATAR_DIR, `${agentID}.${ext}`)
    if (!inside(join(repo, AVATAR_DIR), path)) continue
    try {
      const info = await stat(path)
      if (!info.isFile()) continue
      if (info.size > AVATAR_MAX_BYTES) return none
      const bytes = await readFile(path)
      return { id: agentID, mime, dataUrl: `data:${mime};base64,${bytes.toString("base64")}` }
    } catch {
      // Not this extension; try the next one.
    }
  }
  return none
}

// The resolved path must stay under the avatars folder.
function inside(root: string, path: string): boolean {
  return normalize(path).startsWith(normalize(root) + sep)
}
