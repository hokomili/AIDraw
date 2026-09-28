export const DEVELOPMENT_SLOT_MARKER: string;
export function assertDevelopmentWorkspace(workspace: string, environment?: Record<string, string | undefined>): Promise<string>;
export function assertDevelopmentBuildLease(): Promise<void>;
export function retireDevelopmentSlot(options: { workspace: string; receiptDirectory: string; processCommands: string[] }): Promise<boolean>;
export function runPackage(mode: string, options?: { workspace?: string; environment?: Record<string, string | undefined>; platform?: string; args?: string[] }): Promise<number>;
