export interface TokenSnapshot {
  token: number;
  time: number; // epoch ms
}

export interface UserSession {
  step: "awaiting_room" | "awaiting_token" | "tracking";
  room?: string;
  myToken?: number;
  startToken?: number;
  startTime?: number;
  tokenHistory?: TokenSnapshot[];
  notified?: boolean;
  chatId?: number;
  lastEtaUpdate?: number;
}

export class SessionStore {
  private sessions = new Map<number, UserSession>();

  get(userId: number): UserSession | undefined {
    return this.sessions.get(userId);
  }

  set(userId: number, session: UserSession): void {
    this.sessions.set(userId, session);
  }

  clear(userId: number): void {
    this.sessions.delete(userId);
  }

  getAllTracking(): { userId: number; session: UserSession }[] {
    const result: { userId: number; session: UserSession }[] = [];
    for (const [userId, session] of this.sessions.entries()) {
      if (session.step === "tracking") {
        result.push({ userId, session });
      }
    }
    return result;
  }
}
