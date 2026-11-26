// Bonuses for «Глазур»: a signed-in club member gets the daily bonus for reaching the rule's level.
// Loaded lazily so the game itself starts without waiting for Firebase.
import { onAuthStateChanged, type User } from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { errorMessage } from "../account/errors";
import { auth } from "../account/firebase";
import { functions } from "../lib/firebaseApp";
import { viewOf, type BonusState, type ClaimStatus, type View } from "./bonusView";

export type { ClaimStatus, View };

const startFn = httpsCallable<{ peek?: boolean }, { ticket: string | null; bonus: BonusState }>(functions, "gameStart");
const claimFn = httpsCallable<{ ticket: string; level: number }, { status: ClaimStatus; amountUah: number; balanceUah?: number }>(functions, "gameClaim");

export class Bonus {
  user: User | null = null;
  state: BonusState | null = null;
  private ticket: string | null = null;
  private claimed = false;

  constructor(private readonly onChange: (v: View) => void) {}

  init(): void {
    onAuthStateChanged(auth, (u) => {
      this.user = u?.phoneNumber ? u : null;
      if (!this.user) {
        this.state = null;
        this.onChange({ kind: "guest" });
        return;
      }
      void this.refresh();
    });
  }

  private async refresh(): Promise<void> {
    try {
      const { data } = await startFn({ peek: true });
      this.state = data.bonus;
      this.onChange(viewOf(data.bonus));
    } catch {
      this.onChange({ kind: "off" }); // the game works without bonuses
    }
  }

  /** «Грати»: ask for a ticket for this round (doesn't block the game). */
  async roundStarted(): Promise<void> {
    this.ticket = null;
    this.claimed = false;
    if (!this.user) return;
    try {
      const { data } = await startFn({});
      this.ticket = data.ticket;
      this.state = data.bonus;
    } catch {
      this.ticket = null;
    }
  }

  /** Is the level just cleared the one that earns the bonus in this round? */
  earnsAt(level: number): boolean {
    return Boolean(this.ticket && !this.claimed && this.state && level >= this.state.level);
  }

  async claim(level: number): Promise<{ status: ClaimStatus | "error"; amountUah: number; message?: string }> {
    const ticket = this.ticket!;
    this.claimed = true;
    const amountUah = this.state?.amountUah ?? 0;
    try {
      const { data } = await claimFn({ ticket, level });
      void this.refresh();
      return data;
    } catch (err) {
      return { status: "error", amountUah, message: errorMessage(err) };
    }
  }
}
