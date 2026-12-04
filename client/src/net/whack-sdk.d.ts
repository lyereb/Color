declare module 'whack-game-sdk' {
  interface RoundPlayer { id: string; name?: string }

  export interface RoundContext {
    container: HTMLElement;
    roundId: string;
    signal: AbortSignal;
    payload: {
      localSlot?: number;
      players?: (RoundPlayer | null)[];
      resultRules?: { rule_code: string }[];
    };
  }

  export interface RoundPlayContext extends RoundContext {
    send(type: string, payload: unknown): void;
    finish(data: { scores: { type: string; score: number }[] }): boolean;
  }

  export interface GameMessage { type: string; roundId?: string; senderId?: string; payload: unknown }

  export const RESULT_RULE_CODES: { SCORE: 'SCORE' };

  export function createGameSdkFromConfig(options: {
    root: HTMLElement;
    orientation: 'landscape';
    requireCommunityRoom: true;
    game: {
      prepare(context: RoundContext): void;
      start(context: RoundPlayContext): Promise<void>;
      stop(): void;
    };
    onMessage(message: GameMessage): void;
    onError(error: Error, operation: string): void;
  }): Promise<{ start(): void; reconnect(): boolean }>;
}
