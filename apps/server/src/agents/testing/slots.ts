import type { CredentialPause, SlotPort, WakeReason } from "../../supervisor/slots.ts";

export type SlotEvent = ["request", WakeReason] | ["release"] | ["takeover_ended"];

/** A SlotPort that records every call and grants every wake (unless `answer` says otherwise). */
export class RecordingSlots implements SlotPort {
  readonly events: SlotEvent[] = [];
  /** What every wake request answers (default: granted). */
  answer: "granted" | "queued" | "dropped" = "granted";
  requestWake(_agentId: string, reason: WakeReason): "granted" | "queued" | "dropped" {
    this.events.push(["request", reason]);
    return this.answer;
  }
  release() {
    this.events.push(["release"]);
  }
  closing() {
    return false;
  }
  isQueued() {
    return false;
  }
  isPulling() {
    return false;
  }
  pause(_credentialId: string, _until: Date, _exact: boolean) {}
  pauseOf(_agentId?: string): CredentialPause | undefined {
    return undefined;
  }
  takeoverEnded(_agentId: string) {
    this.events.push(["takeover_ended"]);
  }
}
