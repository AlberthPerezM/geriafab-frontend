// Tipos de la función de música: resultados de YouTube y comandos de voz.

export type MusicResult = {
  videoId: string;
  title: string;
  channel: string;
  thumbnail: string;
  duration?: string | null;
};

export type YouTubeSearchResponse = {
  items: Array<{
    id: { videoId: string };
    snippet: {
      title: string;
      channelTitle: string;
      thumbnails: {
        default?: { url: string };
        medium?: { url: string };
      };
    };
  }>;
};

export type MusicCommand =
  | { type: MusicPlaybackIntent }
  | { type: 'first' }
  | { type: 'play'; index: number }
  | { type: 'open' }
  | { type: 'recommend' }
  | { type: 'acceptRecommendation' }
  | { type: 'declineRecommendation' }
  | { type: 'search'; query: string };

export const musicPlaybackIntents = ['pause', 'resume', 'next', 'volumeUp', 'volumeDown', 'mute', 'stop', 'close'] as const;
export type MusicPlaybackIntent = typeof musicPlaybackIntents[number];
