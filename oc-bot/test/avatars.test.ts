import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { AVATAR_MAX_BYTES, agentAvatar, isSafeAgentID } from "../src/features/avatars/avatars.ts"

async function repo(files: Record<string, Buffer | string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "oc-bot-avatars-"))
  for (const [rel, body] of Object.entries(files)) {
    await mkdir(join(root, rel, ".."), { recursive: true })
    await writeFile(join(root, rel), body)
  }
  return root
}

test("returns a PNG avatar as a data URL for a nested agent id", async () => {
  const root = await repo({ "avatars/growth/chief.png": Buffer.from([0x89, 0x50, 0x4e, 0x47]) })
  try {
    const a = await agentAvatar(root, "growth/chief")
    assert.equal(a.mime, "image/png")
    assert.equal(a.dataUrl, `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64")}`)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a missing avatar is null, not an error", async () => {
  const root = await repo({})
  try {
    const a = await agentAvatar(root, "growth/chief")
    assert.deepEqual(a, { id: "growth/chief", mime: null, dataUrl: null })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("an image over the size limit is ignored", async () => {
  const root = await repo({ "avatars/p.jpg": Buffer.alloc(AVATAR_MAX_BYTES + 1) })
  try {
    assert.equal((await agentAvatar(root, "p")).dataUrl, null)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("agent ids that escape the avatars folder are refused", async () => {
  const root = await repo({ "avatars/p.png": "x", "secret.png": "y" })
  try {
    assert.equal((await agentAvatar(root, "../secret")).dataUrl, null)
    assert.equal((await agentAvatar(root, "/etc/passwd")).dataUrl, null)
    assert.equal((await agentAvatar(root, "growth/../../secret")).dataUrl, null)
    assert.equal(isSafeAgentID("growth/chief"), true)
    assert.equal(isSafeAgentID("a\\b"), false)
    assert.equal(isSafeAgentID(""), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("the first matching extension wins and unknown extensions are ignored", async () => {
  const root = await repo({ "avatars/p.webp": "w", "avatars/p.txt": "t" })
  try {
    const a = await agentAvatar(root, "p")
    assert.equal(a.mime, "image/webp")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
