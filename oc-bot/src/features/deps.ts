// What every feature module receives from the server part. Nothing else.
import type { Plugin } from "@opencode/plugin"
import type { OrgModel } from "../org/load.ts"

export type PluginSetupCtx = Parameters<NonNullable<Parameters<typeof Plugin.define>[0]["setup"]>>[0]

export interface FeatureDeps {
  // Repository the org is read from (the orgRepo option).
  repo: string
  // Current org model (cached; reloaded by the reload RPC).
  org(): Promise<OrgModel>
  // The plugin's setup context: session, agent, permission, event, storage, options.
  ctx: PluginSetupCtx
}
