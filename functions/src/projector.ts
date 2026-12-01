import { MSG, UserError } from "./errors.js";
import { isProjectorMode, type ProjectorMode, type ProjectorState, type Ps4State } from "./store.js";

export const ONLINE_MS = 90_000;

export interface ProjectorView {
  online: boolean;
  status: { mode: ProjectorMode; ps4: Ps4State; idleIn: number; ageSec: number } | null;
  command: { mode: ProjectorMode; seq: number; ageSec: number } | null;
}

export function parseMode(v: unknown): ProjectorMode {
  if (!isProjectorMode(v)) throw new UserError("invalid-argument", MSG.badMode);
  return v;
}

const ageSec = (at: Date, now: Date) => Math.max(0, Math.round((now.getTime() - at.getTime()) / 1000));

export function projectorView({ status, command }: ProjectorState, now: Date): ProjectorView {
  return {
    online: status !== null && now.getTime() - status.at.getTime() < ONLINE_MS,
    status: status && { mode: status.mode, ps4: status.ps4, idleIn: status.idleIn, ageSec: ageSec(status.at, now) },
    command: command && { mode: command.mode, seq: command.seq, ageSec: ageSec(command.at, now) },
  };
}
