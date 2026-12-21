import { MSG, UserError } from "./errors.js";
import { isProjectorAccess, isProjectorMode, liveHolders, type ProjectorAccess, type ProjectorMode, type ProjectorProblem, type ProjectorState, type Ps4State } from "./store.js";

export const ONLINE_MS = 90_000;

export interface ProjectorView {
  online: boolean;
  access: ProjectorAccess;
  pult: number;
  status: { mode: ProjectorMode; ps4: Ps4State; idleIn: number; ageSec: number; problem?: ProjectorProblem } | null;
  command: { mode: ProjectorMode; seq: number; ageSec: number } | null;
}

export function parseMode(v: unknown): ProjectorMode {
  if (!isProjectorMode(v)) throw new UserError("invalid-argument", MSG.badMode);
  return v;
}

export function parseAccess(v: unknown): ProjectorAccess {
  if (!isProjectorAccess(v)) throw new UserError("invalid-argument", MSG.badAccess);
  return v;
}

const ageSec = (at: Date, now: Date) => Math.max(0, Math.round((now.getTime() - at.getTime()) / 1000));

export function projectorView({ status, command, access, pult }: ProjectorState, now: Date): ProjectorView {
  const online = status !== null && now.getTime() - status.at.getTime() < ONLINE_MS;
  return {
    online,
    access,
    pult: Object.keys(liveHolders(pult, now.getTime())).length,
    status: status && {
      mode: status.mode,
      ps4: status.ps4,
      idleIn: status.idleIn,
      ageSec: ageSec(status.at, now),
      ...(online && status.problem ? { problem: status.problem } : {}),
    },
    command: command && { mode: command.mode, seq: command.seq, ageSec: ageSec(command.at, now) },
  };
}
