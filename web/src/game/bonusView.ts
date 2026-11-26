// What the game says about bonuses — pure, so it can be tested without Firebase.

export interface BonusState {
  enabled: boolean;
  amountUah: number;
  level: number;
  claimedToday: boolean;
  monthLeftUah: number;
  member: boolean;
  recentVisit: boolean;
  visitDays: number;
}
export type ClaimStatus = "awarded" | "already" | "capped" | "notMember" | "noVisit" | "pending";

export type View =
  | { kind: "guest" }
  | { kind: "off" }
  | { kind: "ready"; amountUah: number; level: number }
  | { kind: "doneToday" }
  | { kind: "capped" }
  | { kind: "notMember" }
  | { kind: "noVisit"; visitDays: number };

export function viewOf(b: BonusState): View {
  if (!b.enabled) return { kind: "off" };
  if (b.claimedToday) return { kind: "doneToday" };
  if (b.monthLeftUah < b.amountUah) return { kind: "capped" };
  if (!b.member) return { kind: "notMember" };
  if (!b.recentVisit) return { kind: "noVisit", visitDays: b.visitDays };
  return { kind: "ready", amountUah: b.amountUah, level: b.level };
}

